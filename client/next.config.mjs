import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_API_BASE: process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:3001",
  },
  webpack(config) {
    // src/vendor/shared/** re-exports its own siblings with a `.js` specifier
    // (moduleResolution: "Bundler" / NodeNext convention — the actual files are
    // .ts). tsc resolves this fine, but webpack's default resolver does not map
    // .js -> .ts/.tsx, so it silently never broke ONLY because every prior
    // client import of @devdigest/shared was `import type` (fully erased before
    // webpack ever saw it) — the first real runtime import exercises this.
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default withNextIntl(nextConfig);
