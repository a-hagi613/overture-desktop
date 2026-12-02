import { useState } from "react";

import type { PlanKind } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { clampDailyLimit, maxDailyLimitFor } from "../../lib/settings-form.ts";
import type { SettingsForm } from "../../lib/settings-form.ts";
import { Card } from "../ui/card.tsx";
import { Input } from "../ui/input.tsx";
import { Switch } from "../ui/switch.tsx";
import { ToggleRow } from "./toggle-row.tsx";

/**
 * The form half of the card, given its starting values.
 * @param props The starting values, the plan, the save handler and its state.
 * @param props.initial The starting values.
 * @param props.plan The account's plan.
 * @param props.onSave Called with each change.
 * @param props.saving Whether a save is in flight.
 * @param props.failed Whether the last save failed.
 * @returns The card.
 */
export function SendingLimitsForm({
  failed,
  initial,
  onSave,
  plan,
  saving,
}: {
  failed: boolean;
  initial: SettingsForm;
  onSave: (patch: Partial<SettingsForm>) => void;
  plan: PlanKind;
  saving: boolean;
}) {
  const [dailyLimit, setDailyLimit] = useState(String(initial.dailyLimit));
  const [scores, setScores] = useState(String(initial.scoreDailyLimit));

  return (
    <Card
      ariaLabelledBy="sending-limits-title"
      className="space-y-5 p-5 md:p-6"
    >
      <div>
        <h2
          className="font-sans text-panel-title font-semibold"
          id="sending-limits-title"
        >
          {copy.settings.sendingLimitsHeading}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {copy.settings.sendingLimitsIntro}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase text-muted-foreground">
            {copy.settings.dailyLimit}
          </p>
          <Switch
            ariaLabel={copy.settings.dailyLimitToggle}
            checked={initial.dailyLimitEnabled}
            disabled={saving}
            onCheckedChange={(dailyLimitEnabled) => {
              onSave({ dailyLimitEnabled });
            }}
          />
        </div>
        <div className="space-y-2">
          <label
            className="text-xs font-semibold uppercase text-muted-foreground"
            htmlFor="daily-limit-number"
          >
            {copy.settings.perDay}
          </label>
          <Input
            className="h-11 w-full"
            disabled={!initial.dailyLimitEnabled}
            id="daily-limit-number"
            inputMode="numeric"
            onBlur={() => {
              const next = clampDailyLimit(plan, Number(dailyLimit));

              setDailyLimit(String(next));
              onSave({ dailyLimit: next });
            }}
            onChange={(value) => {
              setDailyLimit(value);
            }}
            type="number"
            value={dailyLimit}
          />
          <p className="text-xs text-muted-foreground">
            {copy.settings.planAllows(maxDailyLimitFor(plan))}
          </p>
        </div>
        <div className="space-y-2">
          <label
            className="text-xs font-semibold uppercase text-muted-foreground"
            htmlFor="score-limit-number"
          >
            {copy.settings.scoreLimit}
          </label>
          <Input
            className="h-11 w-full"
            id="score-limit-number"
            inputMode="numeric"
            onBlur={() => {
              onSave({ scoreDailyLimit: Number(scores) });
            }}
            onChange={(value) => {
              setScores(value);
            }}
            type="number"
            value={scores}
          />
          <p className="text-xs text-muted-foreground">
            {copy.settings.scoreLimitHelp}
          </p>
        </div>
      </div>
      <fieldset className="space-y-3 border-t border-border pt-5">
        <legend className="font-semibold">{copy.settings.guessHeading}</legend>
        <p className="text-sm text-muted-foreground">
          {copy.settings.guessBody}
        </p>
        <ToggleRow
          checked={initial.guessHowDidYouHear}
          label={copy.settings.guessHowDidYouHear}
          onChange={(guessHowDidYouHear) => {
            onSave({ guessHowDidYouHear });
          }}
        />
        <ToggleRow
          checked={initial.guessPreferredName}
          label={copy.settings.guessPreferredName}
          onChange={(guessPreferredName) => {
            onSave({ guessPreferredName });
          }}
        />
        <ToggleRow
          checked={initial.guessAge18Plus}
          label={copy.settings.guessAge18Plus}
          onChange={(guessAge18Plus) => {
            onSave({ guessAge18Plus });
          }}
        />
      </fieldset>
      {failed ? (
        <p className="text-sm text-need" role="alert">
          {copy.settings.saveFailed}
        </p>
      ) : null}
    </Card>
  );
}
