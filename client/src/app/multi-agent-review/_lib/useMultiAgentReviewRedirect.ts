/* useMultiAgentReviewRedirect — the smart landing behavior for the nav item
   itself (`/multi-agent-review`, distinct from `/multi-agent-review/new`):
   redirect to the workspace's most recent multi-agent run if one exists, or
   to the fresh Configure-run form otherwise. Bug fix: previously every visit
   to this route rendered the Configure form directly, so there was no way
   to get back to a run's results from the nav — this hook is the fix. */
"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useLatestMultiAgentRun } from "@/lib/hooks/reviews";
import { routes } from "@/lib/routes";

export function useMultiAgentReviewRedirect() {
  const router = useRouter();
  const { data, isError } = useLatestMultiAgentRun();

  React.useEffect(() => {
    if (isError) {
      router.replace(routes.multiAgentReviewNew());
      return;
    }
    if (data === undefined) return; // still loading
    router.replace(data.id ? routes.multiAgentRun(data.id) : routes.multiAgentReviewNew());
  }, [data, isError, router]);
}
