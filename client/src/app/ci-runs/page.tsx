import { CiRunsView } from "./_components/CiRunsView";

/* Route: /ci-runs — the workspace-level CI Runs page (SPEC-04 AC-28/30,
   US-12). Thin route entry; the view + its styles are colocated under
   _components, mirroring app/eval/page.tsx. Not repo-scoped — CI runs are
   ingested across every repo an agent is installed on. */
export default function CiRunsPage() {
  return <CiRunsView />;
}
