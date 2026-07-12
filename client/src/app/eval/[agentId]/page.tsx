import { EvalDetailView } from "./_components/EvalDetailView";

/* Route: /eval/:agentId — agent eval detail (SPEC-03 AC-37, US-16). Thin route
   entry; the view (client component, `useParams` for :agentId) + its
   sub-components/styles/i18n are colocated under _components/_lib. */
export default function EvalDetailPage() {
  return <EvalDetailView />;
}
