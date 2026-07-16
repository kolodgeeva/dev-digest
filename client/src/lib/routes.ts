/* Single source of truth for in-app URLs. Keeps route strings out of components
   so the file-system route structure and the links that point at it can't drift
   apart. Builders return the PATH only — callers append any query string
   themselves (e.g. `${routes.pulls(repoId)}?${sp}`). */

export const routes = {
  home: () => "/",
  onboarding: () => "/onboarding",
  pulls: (repoId: string) => `/repos/${repoId}/pulls`,
  pull: (repoId: string, number: number | string) => `/repos/${repoId}/pulls/${number}`,
  agents: () => "/agents",
  agent: (id: string, tab?: string) => (tab ? `/agents/${id}?tab=${tab}` : `/agents/${id}`),
  skills: () => "/skills",
  skill: (id: string, tab?: string) => (tab ? `/skills/${id}?tab=${tab}` : `/skills/${id}`),
  conventions: () => "/conventions",
  eval: () => "/eval",
  evalDetail: (agentId: string) => `/eval/${agentId}`,
  settings: (section: string) => `/settings/${section}`,
  /** Smart landing page: redirects to the last multi-agent run, or `new` if none yet. */
  multiAgentReview: () => "/multi-agent-review",
  /** Always-fresh Configure-run form — explicit "start a new run" intent. */
  multiAgentReviewNew: () => "/multi-agent-review/new",
  multiAgentRun: (id: string) => `/multi-agent-review/${id}`,
} as const;
