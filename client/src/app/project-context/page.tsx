import { ProjectContextView } from "./_components/ProjectContextView";

/* Route: /project-context — lists the active repo's discovered markdown
   documents (under its configured specs/docs/insights roots) that can be
   attached to an agent or a skill. Read-only + preview; attaching happens
   in the Agent Editor's Context tab and the Skill Editor. Thin route entry;
   the view + its rows + preview modal are colocated under _components. */
export default function ProjectContextPage() {
  return <ProjectContextView />;
}
