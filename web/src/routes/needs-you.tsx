import { useQuery } from "@tanstack/react-query";

import { NeedsYouItem } from "../components/needs-you/needs-you-item.tsx";
import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { listApplications } from "../lib/p7-api.ts";
import { reviewCopy } from "../lib/review-copy.ts";
import { applicationKeys } from "../lib/review-queries.ts";

/**
 * The applications that need the user (`docs/SPEC.md` §6). Each reason offers resume, reject or close; reasons that
 * ask a question also take the typed answer.
 * @returns The Needs you screen.
 */
export function NeedsYouRoute() {
  const list = useQuery({
    queryKey: applicationKeys.list("needs_you"),
    queryFn: async () => listApplications("needs_you"),
  });

  if (list.isPending) {
    return <LoadingNote label={reviewCopy.common.loading} />;
  }

  if (list.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {reviewCopy.review.loadFailed}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="font-serif text-[44px] leading-tight">
        {reviewCopy.needsYou.heading}
      </h1>
      {list.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {reviewCopy.needsYou.empty}
        </p>
      ) : (
        <ul className="space-y-3">
          {list.data.map((application) => (
            <NeedsYouItem application={application} key={application.id} />
          ))}
        </ul>
      )}
    </div>
  );
}
