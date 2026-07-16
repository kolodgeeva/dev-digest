import { ConfigureRunView } from "../_components/ConfigureRunView";

/* Route: /multi-agent-review/new — the always-fresh Configure-run form
   (SPEC-04): pick a PR + an arbitrary subset of agents, see per-agent/
   aggregate time+cost estimates, and start a multi-agent run. Explicit
   "start a new run" entry point — reached from the "Configure agents…" link
   on the PR-page picker and the "Run another" button on the results page.
   `/multi-agent-review` (the nav item) is a separate smart-redirect route
   that lands on the last run instead of always opening this form. */
export default function NewMultiAgentReviewPage() {
  return <ConfigureRunView />;
}
