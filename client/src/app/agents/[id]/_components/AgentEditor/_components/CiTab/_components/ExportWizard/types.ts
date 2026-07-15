/** Wizard step index → the 4 steps (Target → Preview → Configure → Install). */
export interface WizardState {
  step: number;
  repo: string;
  base: string;
  action: "open_pr" | "files";
  triggers: string[];
  postAs: "github_review" | "pr_comment" | "none";
}
