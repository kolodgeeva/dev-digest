import { MultiAgentResultsView } from "./_components/MultiAgentResultsView";

/* Route: /multi-agent-review/:runId — the multi-agent results page (SPEC-04):
   Columns / Tabs+detail toggle, live per-agent status, the shared "Where
   agents disagree" block, and the reused Run Trace drawer. Thin route entry;
   the view, its subcomponents, and data hook are colocated under
   _components/_lib. */
export default function MultiAgentRunPage() {
  return <MultiAgentResultsView />;
}
