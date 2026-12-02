import { useCallback, useEffect, useRef, useState } from "react";

import { formatUsd, planSummaryText } from "@overture/shared/plans";
import type { PaidPlanKind } from "@overture/shared/plans";

import {
  useBilling,
  useOpenPortal,
  useStartCheckout,
} from "../../lib/billing.ts";
import { copy } from "../../lib/copy.ts";
import { useMarkPlanChosen } from "../../lib/onboarding-api.ts";
import { Button } from "../ui/button.tsx";
import { PlanCard } from "./plan-card.tsx";
import { Card } from "../ui/card.tsx";
import { LoadingNote } from "./loading-note.tsx";

const PLAN_POLL_MS = 3000;

const PLAN_NAMES: Record<PaidPlanKind, string> = {
  month: copy.plan.monthName,
  week: copy.plan.weekName,
};

const PLAN_DETAILS: Record<PaidPlanKind, string> = {
  month: copy.plan.monthDetail,
  week: copy.plan.weekDetail,
};

/**
 * Step 5: the plan. The trial is included; a paid plan opens Stripe Checkout in the system browser and the step
 * advances when Stripe's webhook changes `/v1/billing` (`docs/SPEC.md` §7.0, §11.2).
 * @param props Called once the person continues.
 * @param props.onChosen Called once the plan step is recorded.
 * @returns The plan choice.
 */
export function PlanStep({ onChosen }: { onChosen: () => void }) {
  const [waiting, setWaiting] = useState<PaidPlanKind | null>(null);
  const advanced = useRef(false);

  const billing = useBilling({
    refetchInterval: waiting === null ? false : PLAN_POLL_MS,
  });

  const checkout = useStartCheckout();
  const portal = useOpenPortal();
  const markChosen = useMarkPlanChosen();

  const finish = useCallback((): void => {
    markChosen.mutate(undefined, { onSuccess: onChosen });
  }, [markChosen, onChosen]);

  const paidPlan = billing.data?.plan ?? null;

  useEffect(() => {
    if (!advanced.current && waiting !== null && paidPlan === waiting) {
      advanced.current = true;
      finish();
    }
  }, [finish, paidPlan, waiting]);

  if (billing.isError) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-need" role="alert">
          {copy.plan.unavailable}
        </p>
        <Button onClick={finish} size="lg" testId="plan-continue">
          {copy.plan.continue}
        </Button>
      </div>
    );
  }

  if (billing.isPending) {
    return <LoadingNote label={copy.loading.plan} />;
  }

  const state = billing.data;

  const choose = (plan: PaidPlanKind): void => {
    checkout.mutate(plan, {
      onSuccess: () => {
        setWaiting(plan);
      },
    });
  };

  return (
    <div className="space-y-6">
      <Card className="space-y-3 p-6">
        <h2 className="font-sans text-panel-title font-semibold">
          {copy.plan.heading}
        </h2>
        <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
          {copy.plan.intro}
        </p>
        <p className="text-sm font-medium text-foreground">
          {copy.plan.current(planSummaryText(state.plan))}
        </p>
        {state.currentPeriodEnd === null ? null : (
          <p className="text-sm text-muted-foreground">
            {state.cancelAtPeriodEnd
              ? "This plan ends when the paid period does."
              : "Renews automatically through Stripe."}
          </p>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <PlanCard
          detail={copy.plan.trialDetail}
          name={copy.plan.trialName}
          price={copy.plan.trialPrice}
          selected={state.plan === "trial"}
        />
        {state.plans.map((option) => (
          <PlanCard
            action={
              state.plan === "owner" ||
              state.plan === option.kind ||
              !option.available ? null : (
                <Button
                  disabled={checkout.isPending || waiting !== null}
                  onClick={() => {
                    choose(option.kind);
                  }}
                  size="sm"
                  testId={`plan-${option.kind}`}
                  variant="secondary"
                >
                  {copy.plan.choose(
                    PLAN_NAMES[option.kind],
                    formatUsd(option.priceUsd),
                  )}
                </Button>
              )
            }
            detail={PLAN_DETAILS[option.kind]}
            key={option.kind}
            name={PLAN_NAMES[option.kind]}
            price={formatUsd(option.priceUsd)}
            selected={state.plan === option.kind}
          />
        ))}
      </div>

      {state.enabled ? null : (
        <p className="text-sm text-muted-foreground">{copy.plan.unavailable}</p>
      )}
      {waiting === null ? null : (
        <output className="block text-sm text-muted-foreground">
          {checkout.isSuccess ? copy.plan.waiting : copy.plan.opening}
        </output>
      )}
      {checkout.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.plan.failed}
        </p>
      ) : null}
      {markChosen.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.plan.saveFailed}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-3">
        {state.hasCustomer && state.enabled ? (
          <Button
            disabled={portal.isPending}
            onClick={() => {
              portal.mutate();
            }}
            size="sm"
            testId="plan-portal"
            variant="secondary"
          >
            {copy.plan.portal}
          </Button>
        ) : null}
        <Button
          disabled={markChosen.isPending}
          onClick={finish}
          size="lg"
          testId="plan-continue"
        >
          {markChosen.isPending ? copy.plan.saving : copy.plan.continue}
        </Button>
      </div>
    </div>
  );
}
