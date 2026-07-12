import { EvalDashboardView } from "./_components/EvalDashboardView";

/* Route: /eval — the workspace-level Eval Dashboard (SPEC-03 AC-36, US-15).
   Thin route entry; the view + its styles + i18n are colocated under
   _components. Not repo-scoped — agents/skills are workspace-level entities. */
export default function EvalDashboardPage() {
  return <EvalDashboardView />;
}
