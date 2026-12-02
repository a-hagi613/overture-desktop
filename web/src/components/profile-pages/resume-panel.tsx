import { FileText, Info, Upload } from "lucide-react";
import { Link } from "react-router";

import { copy } from "../../lib/copy.ts";
import { useEngineProgress } from "../../lib/onboarding-api.ts";
import { Card } from "../ui/card.tsx";
import { buttonVariants } from "../ui/button-variants.ts";
import { dsBody, dsCardTitle } from "../ui/ds.ts";

/**
 * Overture's resume page: the "No resume on file" empty state with Upload PDF, and the preview panel. Upload goes to
 * the onboarding resume step, the one place this desktop reads a PDF.
 * @returns The resume card.
 */
export function ResumePanel() {
  const progress = useEngineProgress();
  const onFile = progress.data?.resumeUploaded === true;

  return (
    <Card ariaLabelledBy="resume-heading" className="min-w-0 p-5 md:p-6">
      <div className="min-w-0">
        <h2 className={dsCardTitle} id="resume-heading">
          {copy.settings.resumeTitle}
        </h2>
        <p className={`${dsBody} mt-1`}>{copy.settings.resumeSub}</p>
      </div>
      <div className="mt-5 grid grid-cols-1 items-start gap-5 sm:grid-cols-12">
        <div className="min-w-0 space-y-4 sm:col-span-5">
          {onFile ? (
            <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/30 p-4">
              <FileText
                aria-hidden="true"
                className="text-muted-foreground"
                size={20}
              />
              <p className="truncate font-mono text-sm font-semibold text-foreground">
                {copy.settings.resumeOnFile}
              </p>
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-lg border border-dashed border-border p-4">
              <FileText
                aria-hidden="true"
                className="text-muted-foreground"
                size={20}
              />
              <p className="text-sm font-medium text-foreground">
                {copy.settings.resumeNoFileLabel}
              </p>
            </div>
          )}
          <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
            <Info aria-hidden="true" className="mt-0.5 shrink-0" size={14} />
            <span>{copy.settings.resumeHelp}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Link
              className={buttonVariants({
                size: "default",
                variant: "primary",
              })}
              to="/onboarding/resume"
            >
              <Upload aria-hidden="true" size={15} />
              {copy.settings.resumeUploadPdf}
            </Link>
          </div>
        </div>
        <div className="min-w-0 sm:col-span-7">
          <div className="flex min-h-64 items-center justify-center rounded-lg border border-border bg-muted/30 p-6">
            <p className="text-center text-sm text-muted-foreground">
              {copy.settings.resumePreviewEmpty}
            </p>
          </div>
        </div>
      </div>
    </Card>
  );
}
