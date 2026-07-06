#!/usr/bin/env node
// Deterministic dependency scan for a non-workspace multi-package repo (each package.json
// standalone). No network, no external deps — pure node:fs. Emits JSON on stdout; the skill
// renders that JSON into the fixed report template.
//
// Usage: node scan-dependencies.mjs [repo-root]   (defaults to cwd)

import { readdirSync, statSync, existsSync, realpathSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.argv[2] ?? process.cwd());
// Mirrors this repo's root .gitignore — `clones/` matters most: the server runtime clones real
// GitHub repos on disk there (agent-runner's own review target checkouts), which would otherwise
// look like a giant nested duplicate package and pollute every scan below.
const SKIP_DIRS = new Set(["node_modules", ".git", ".claude", ".next", "dist", "build", "clones"]);
const SOURCE_SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "coverage",
  ".turbo",
  "clones",
  "out",
  "playwright-report",
  "test-results",
]);
const SOURCE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

function humanSize(bytes) {
  if (bytes === 0) return "0B";
  const units = ["B", "K", "M", "G", "T"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)}${units[i]}`;
}

// Mirrors `du -shL`: follows symlinks (pnpm's isolated node_modules uses them), dedups by
// realpath so a symlink cycle or repeated hardlink target isn't walked twice.
function dirSizeBytes(dir, visited) {
  let real;
  try {
    real = realpathSync(dir);
  } catch {
    return 0;
  }
  if (visited.has(real)) return 0;
  visited.add(real);

  let total = 0;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue; // broken symlink, permission error, etc.
    }
    total += st.isDirectory() ? dirSizeBytes(full, visited) : st.size;
  }
  return total;
}

function detectLockfile(dir) {
  if (existsSync(path.join(dir, "pnpm-lock.yaml"))) return "pnpm-lock.yaml";
  if (existsSync(path.join(dir, "package-lock.json"))) return "package-lock.json";
  if (existsSync(path.join(dir, "yarn.lock"))) return "yarn.lock";
  return "none";
}

function discoverPackages(root) {
  return readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIP_DIRS.has(e.name))
    .map((e) => path.join(root, e.name))
    .filter((dir) => existsSync(path.join(dir, "package.json")))
    .sort();
}

function listFilesRecursive(dir, base = dir) {
  if (!existsSync(dir)) return [];
  let out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(listFilesRecursive(full, base));
    else out.push(path.relative(base, full));
  }
  return out;
}

// Do-not-touch invariant (CLAUDE.md): */vendor/shared/** must be the same contract, copied.
function compareVendorShared(root, dirsRelToPkg) {
  const candidates = dirsRelToPkg
    .map((pkgDir) => path.join(root, pkgDir, "src/vendor/shared"))
    .filter((p) => existsSync(p));
  if (candidates.length < 2) return { checked: false, reason: "fewer than 2 vendor/shared copies found" };

  const [a, b, ...rest] = candidates; // compare pairwise against the first; flag any pair that diverges
  const results = [];
  for (const other of [b, ...rest]) {
    const filesA = new Set(listFilesRecursive(a));
    const filesB = new Set(listFilesRecursive(other));
    const onlyInA = [...filesA].filter((f) => !filesB.has(f));
    const onlyInB = [...filesB].filter((f) => !filesA.has(f));
    const diffContent = [];
    for (const f of filesA) {
      if (filesB.has(f)) {
        const ca = readFileSync(path.join(a, f), "utf8");
        const cb = readFileSync(path.join(other, f), "utf8");
        if (ca !== cb) diffContent.push(f);
      }
    }
    results.push({
      pair: [path.relative(root, a), path.relative(root, other)],
      onlyInA,
      onlyInB,
      diffContent,
    });
  }
  return { checked: true, results };
}

// --- source-file collection (used by both internal-import analysis and unused-dependency check) ---

function collectSourceFiles(dir) {
  if (!existsSync(dir)) return [];
  let out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SOURCE_SKIP_DIRS.has(entry.name)) continue;
      out = out.concat(collectSourceFiles(full));
    } else if (SOURCE_EXTS.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

// Matches `from '...'` / `import '...'` (side-effect) / `require('...')` / dynamic `import('...')`.
// Regex-based, not a real module resolver — a deliberate best-effort heuristic, not a full AST
// parse (see SKILL.md: findings from this section are leads to confirm, not hard facts).
const IMPORT_SPECIFIER_RE =
  /(?:\bfrom|\bimport)\s+['"]([^'"]+)['"]|\brequire\(\s*['"]([^'"]+)['"]\s*\)|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;

function extractSpecifiers(content) {
  const specs = [];
  for (const m of content.matchAll(IMPORT_SPECIFIER_RE)) {
    specs.push(m[1] ?? m[2] ?? m[3]);
  }
  return specs;
}

// Reads tsconfig.json's compilerOptions.paths and classifies each alias as pointing either
// inside this same package (local — e.g. `@/*`, or a node_modules resolution shim) or into a
// *different* top-level package directory (cross-package — the internal-dependency mechanism
// this repo actually uses instead of workspace:* packages).
function parseTsconfigPaths(pkgDir, root, allPackageDirsAbs) {
  const tsconfigPath = path.join(pkgDir, "tsconfig.json");
  if (!existsSync(tsconfigPath)) return [];
  let json;
  try {
    // tsconfig.json in this repo has no comments/trailing commas; a plain JSON.parse is enough.
    json = JSON.parse(readFileSync(tsconfigPath, "utf8"));
  } catch {
    return [];
  }
  const paths = json.compilerOptions?.paths;
  if (!paths) return [];

  const aliases = [];
  for (const [alias, targets] of Object.entries(paths)) {
    const target = targets[0];
    if (!target) continue;
    const resolvedTarget = path.resolve(pkgDir, target.replace(/\*$/, ""));
    const targetPackageAbs = allPackageDirsAbs.find(
      (p) => p !== pkgDir && (resolvedTarget === p || resolvedTarget.startsWith(p + path.sep))
    );
    aliases.push({
      alias: alias.replace(/\*$/, ""),
      isWildcard: alias.endsWith("*"),
      kind: targetPackageAbs ? "cross-package" : "local",
      targetPackageDir: targetPackageAbs ? path.relative(root, targetPackageAbs) : null,
    });
  }
  return aliases;
}

// For each package: which cross-package aliases are actually used cleanly (bare, through the
// declared entry point), which are used via a wildcard subpath (bypassing that entry point),
// and which files import another package's source directly by relative path (bypassing the
// alias mechanism entirely — the most severe case, since nothing declares that dependency).
function analyzeInternalUsage(pkg, pkgDirAbs, aliases, sourceFiles, root, allPackageDirsAbs) {
  const crossAliases = aliases.filter((a) => a.kind === "cross-package");
  const clean = new Map(); // alias -> { targetPackageDir, files: Set }
  const subpathBypass = [];
  const rawRelativeCrossPackage = [];

  for (const file of sourceFiles) {
    let content;
    try {
      content = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const relFile = path.relative(root, file);
    for (const spec of extractSpecifiers(content)) {
      if (spec.startsWith(".")) {
        const resolved = path.resolve(path.dirname(file), spec);
        const targetPackageAbs = allPackageDirsAbs.find(
          (p) => p !== pkgDirAbs && (resolved === p || resolved.startsWith(p + path.sep))
        );
        if (targetPackageAbs && !resolved.includes(`${path.sep}node_modules${path.sep}`)) {
          rawRelativeCrossPackage.push({
            file: relFile,
            specifier: spec,
            targetPackageDir: path.relative(root, targetPackageAbs),
          });
        }
        continue;
      }
      for (const a of crossAliases) {
        if (spec === a.alias) {
          const key = a.alias;
          if (!clean.has(key)) clean.set(key, { targetPackageDir: a.targetPackageDir, files: new Set() });
          clean.get(key).files.add(relFile);
        } else if (a.isWildcard && spec.startsWith(a.alias + "/")) {
          subpathBypass.push({ file: relFile, specifier: spec, alias: a.alias, targetPackageDir: a.targetPackageDir });
        }
      }
    }
  }

  return {
    clean: [...clean.entries()].map(([alias, v]) => ({
      alias,
      targetPackageDir: v.targetPackageDir,
      files: [...v.files],
    })),
    subpathBypass,
    rawRelativeCrossPackage,
  };
}

// Best-effort "is this direct dependency imported anywhere in this package's own files"
// check — deliberately scoped to `dependencies` only (not `devDependencies`, which are
// routinely used only via a CLI bin with a different name than the package, e.g.
// dependency-cruiser's `depcruise`, and would false-positive constantly). Even within
// `dependencies`, a zero-import result can still be a false positive (bin-only usage,
// dynamic `require(variable)`, config-file-only use) — report it as a lead to confirm,
// never as a settled fact.
function findPossiblyUnused(pkg, pkgDirAbs, sourceFiles, scriptsText) {
  const results = [];
  const fileContents = sourceFiles.map((f) => {
    try {
      return readFileSync(f, "utf8");
    } catch {
      return "";
    }
  });
  for (const name of Object.keys(pkg.dependencies)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const importRe = new RegExp(`['"]${escaped}(?:/[^'"]*)?['"]`);
    const usedInSource = fileContents.some((c) => importRe.test(c));
    const usedInScripts = scriptsText.includes(name);
    if (!usedInSource && !usedInScripts) {
      results.push({ name, note: "no import found under this package's source, and not referenced in package.json scripts" });
    }
  }
  return results;
}

function scanPackage(dir) {
  const pkgJson = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  const deps = pkgJson.dependencies ?? {};
  const devDeps = pkgJson.devDependencies ?? {};
  const nodeModulesDir = path.join(dir, "node_modules");
  const installed = existsSync(nodeModulesDir);

  const depSizes = [];
  if (installed) {
    for (const name of Object.keys({ ...deps, ...devDeps })) {
      const depDir = path.join(nodeModulesDir, ...name.split("/")); // handles @scope/name
      if (existsSync(depDir)) {
        depSizes.push({ name, bytes: dirSizeBytes(depDir, new Set()) });
      }
    }
    depSizes.sort((x, y) => y.bytes - x.bytes);
  }

  const nodeModulesBytes = installed ? dirSizeBytes(nodeModulesDir, new Set()) : null;

  return {
    name: pkgJson.name ?? path.basename(dir),
    dir: path.relative(ROOT, dir),
    version: pkgJson.version ?? "0.0.0",
    lockfile: detectLockfile(dir),
    installed,
    directDepsCount: Object.keys(deps).length,
    devDepsCount: Object.keys(devDeps).length,
    dependencies: deps,
    devDependencies: devDeps,
    scripts: pkgJson.scripts ?? {},
    nodeModulesBytes,
    nodeModulesHuman: nodeModulesBytes != null ? humanSize(nodeModulesBytes) : "not installed",
    topDeps: depSizes.slice(0, 10).map((d) => ({ name: d.name, bytes: d.bytes, human: humanSize(d.bytes) })),
  };
}

const packageDirs = discoverPackages(ROOT);
const packages = packageDirs.map(scanPackage);

for (const pkg of packages) {
  const pkgDirAbs = path.join(ROOT, pkg.dir);
  const sourceFiles = collectSourceFiles(pkgDirAbs);
  const aliases = parseTsconfigPaths(pkgDirAbs, ROOT, packageDirs);
  pkg.internalAliases = aliases.filter((a) => a.kind === "cross-package");
  pkg.internalUsage = analyzeInternalUsage(pkg, pkgDirAbs, aliases, sourceFiles, ROOT, packageDirs);
  pkg.possiblyUnusedDependencies = findPossiblyUnused(
    pkg,
    pkgDirAbs,
    sourceFiles,
    Object.values(pkg.scripts).join(" ")
  );
}

// Cross-package version drift: same dep name, different version ranges in different packages.
const versionMap = new Map();
for (const pkg of packages) {
  for (const [name, range] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (!versionMap.has(name)) versionMap.set(name, new Map());
    versionMap.get(name).set(pkg.dir, range);
  }
}
const duplicatedVersions = [...versionMap.entries()]
  .filter(([, byPkg]) => new Set(byPkg.values()).size > 1)
  .map(([name, byPkg]) => ({ name, versions: Object.fromEntries(byPkg) }))
  .sort((a, b) => a.name.localeCompare(b.name));

const report = {
  schema: 2,
  generatedAt: new Date().toISOString(),
  root: ROOT,
  packages,
  duplicatedVersions,
  vendorShared: compareVendorShared(
    ROOT,
    packages.map((p) => p.dir)
  ),
};

console.log(JSON.stringify(report, null, 2));
