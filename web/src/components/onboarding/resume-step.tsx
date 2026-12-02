import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { copy } from "../../lib/copy.ts";
import { EngineApiError } from "../../lib/engine-client.ts";
import { useStoredResume, useUploadResume } from "../../lib/onboarding-api.ts";
import type { ResumeReview } from "../../lib/onboarding-api.ts";
import { Card } from "../ui/card.tsx";
import { ResumeReviewCard } from "./resume-review.tsx";

/**
 * Reads a file as base64 without a data-URL prefix.
 * @param file The PDF the user chose.
 * @returns The base64 body.
 */
async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";

  for (const byte of bytes) {
    text += String.fromCodePoint(byte);
  }

  return globalThis.btoa(text);
}

/**
 * Step 2: one PDF. The reader shows the facts it found and the numbered resume lines cover letters cite.
 * @param props Called with the review once a resume has been read.
 * @param props.onReviewed Called with the review once a resume has been read.
 * @returns The upload card, and the review once it exists.
 */
export function ResumeStep({
  onReviewed,
}: {
  onReviewed: (review: ResumeReview) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<ResumeReview | null>(null);
  const upload = useUploadResume();
  const stored = useStoredResume();
  const fileInput = useRef<HTMLInputElement>(null);
  const shown = review ?? stored.data ?? null;

  const read = useMutation({
    mutationFn: async (file: File) => upload.mutateAsync(await toBase64(file)),
    onSuccess: (result) => {
      setReview(result);
      onReviewed(result);
    },
    onError: (failure) => {
      setError(
        failure instanceof EngineApiError &&
          failure.code === "resume_unreadable"
          ? copy.resume.scanned
          : copy.resume.readFailed,
      );

      // Clear the picker so choosing the same file again fires a fresh read instead of being a no-op.
      if (fileInput.current !== null) {
        fileInput.current.value = "";
      }
    },
  });

  function choose(file: File | undefined) {
    if (file === undefined) {
      return;
    }

    if (file.type === "application/pdf") {
      setError(null);
      read.mutate(file);

      return;
    }

    setError(copy.resume.notPdf);
  }

  return (
    <div className="space-y-6">
      <Card ariaLabelledBy="upload-title" className="space-y-4 p-6">
        <h2 className="font-serif text-card-title" id="upload-title">
          {copy.resume.uploadHeading}
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {copy.resume.uploadBody}
        </p>
        <label className="block">
          <span className="sr-only">{copy.resume.fileLabel}</span>
          <input
            accept="application/pdf"
            className="block w-full text-sm file:mr-4 file:min-h-11 file:rounded-md file:border file:border-input file:bg-card file:px-4 file:font-semibold"
            data-testid="resume-file"
            disabled={read.isPending}
            onChange={(event) => {
              choose(event.target.files?.[0]);
            }}
            ref={fileInput}
            type="file"
          />
        </label>
        {read.isPending ? (
          <output className="text-sm text-muted-foreground">
            {copy.resume.reading}
          </output>
        ) : null}
        {error === null ? null : (
          <p className="text-sm text-need" role="alert">
            {error}
          </p>
        )}
      </Card>
      {shown === null ? null : <ResumeReviewCard review={shown} />}
    </div>
  );
}
