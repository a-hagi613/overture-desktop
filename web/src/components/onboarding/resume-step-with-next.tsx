import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { useStoredResume } from "../../lib/onboarding-api.ts";
import { Button } from "../ui/button.tsx";
import { ResumeStep } from "./resume-step.tsx";

/**
 * The resume step with its own Continue button, since the upload is what unlocks it. A resume already on file keeps
 * it unlocked when the person comes back to the step.
 * @param props Called when the user continues.
 * @param props.onNext Called when the user continues.
 * @returns The resume step and its button.
 */
export function ResumeStepWithNext({ onNext }: { onNext: () => void }) {
  const [read, setRead] = useState(false);
  const stored = useStoredResume();
  const ready = read || (stored.data !== undefined && stored.data !== null);

  return (
    <div className="space-y-6">
      <ResumeStep
        onReviewed={() => {
          setRead(true);
        }}
      />
      <div className="flex justify-end">
        <Button
          disabled={!ready}
          onClick={onNext}
          size="lg"
          testId="resume-continue"
        >
          {copy.resume.continue}
        </Button>
      </div>
    </div>
  );
}
