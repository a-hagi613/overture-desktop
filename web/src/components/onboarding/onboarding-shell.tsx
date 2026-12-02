import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { copy } from "../../lib/copy.ts";
import { ONBOARDING_STEPS } from "../../lib/onboarding-flow.ts";
import type { OnboardingStep } from "../../lib/onboarding-flow.ts";
import { cn } from "../ui/cn.ts";

/**
 * The frame around every onboarding step: an optional Back control, a five-step indicator, then the step's heading
 * and content.
 * @param props The current step, its heading, body and where Back goes.
 * @param props.step The current step.
 * @param props.title The step's heading.
 * @param props.lede The step's first line.
 * @param props.backTo The previous step, or null when there is none.
 * @param props.children The step's content.
 * @returns The step frame.
 */
export function OnboardingShell({
  step,
  title,
  lede,
  backTo = null,
  children,
}: {
  step: OnboardingStep;
  title: string;
  lede: string;
  backTo?: string | null;
  children: ReactNode;
}) {
  const current = ONBOARDING_STEPS.indexOf(step);

  return (
    <div className="space-y-8">
      {backTo === null ? null : (
        <Link
          className="inline-flex w-fit items-center gap-2 text-sm font-semibold text-muted-foreground transition hover:text-foreground"
          to={backTo}
        >
          <ArrowLeft aria-hidden size={16} />
          {copy.shell.back}
        </Link>
      )}
      <nav aria-label={copy.nav.onboardingProgress}>
        <ol className="flex flex-wrap gap-2 text-xs font-semibold uppercase text-muted-foreground">
          {ONBOARDING_STEPS.map((item, index) => (
            <li
              aria-current={item === step ? "step" : undefined}
              className={cn(
                "rounded-full border border-border px-3 py-1",
                index === current &&
                  "border-signal/35 bg-signal-soft text-signal-text",
                index < current && "text-foreground",
              )}
              key={item}
            >
              {`${String(index + 1)}. ${copy.steps[item].label}`}
            </li>
          ))}
        </ol>
      </nav>
      <header className="space-y-3">
        {/* Keyed by step: each new step mounts a fresh heading, and that heading takes focus so the change is announced. */}
        <h1
          className="font-serif text-page-title text-foreground focus:outline-none"
          key={step}
          ref={(node) => {
            node?.focus();
          }}
          tabIndex={-1}
        >
          {title}
        </h1>
        <p className="max-w-prose text-base leading-relaxed text-muted-foreground">
          {lede}
        </p>
      </header>
      {children}
    </div>
  );
}
