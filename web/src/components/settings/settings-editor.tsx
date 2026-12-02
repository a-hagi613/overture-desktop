import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { SettingsSchema } from "@overture/shared";
import type { PlanKind, Settings } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import {
  clampDailyLimit,
  maxDailyLimitFor,
  settingsFromForm,
} from "../../lib/settings-form.ts";
import type { SettingsForm } from "../../lib/settings-form.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { Input } from "../ui/input.tsx";
import { Switch } from "../ui/switch.tsx";
import { ToggleRow } from "./toggle-row.tsx";

/**
 * The Settings controls for limits, guesses and keep-awake, saved as one object.
 * @param props The starting values, the plan and what happens after a save.
 * @param props.initial The starting values.
 * @param props.plan The account's plan, which caps the daily limit.
 * @returns The settings card.
 */
export function SettingsEditor({
  initial,
  plan,
}: {
  initial: SettingsForm;
  plan: PlanKind;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SettingsForm>(initial);

  const save = useMutation({
    mutationFn: async (next: Settings) =>
      engineClient().request("PUT", "/api/v1/settings", SettingsSchema, {
        body: next,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });

  return (
    <Card ariaLabelledBy="limits-title" className="space-y-6 p-6">
      <h2
        className="font-sans text-panel-title font-semibold"
        id="limits-title"
      >
        {copy.settings.limitsHeading}
      </h2>

      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-semibold">{copy.settings.dailyLimit}</p>
          <p className="text-sm text-muted-foreground">
            {copy.settings.dailyLimitHelp}
          </p>
        </div>
        <Switch
          ariaLabel={copy.settings.dailyLimitToggle}
          checked={form.dailyLimitEnabled}
          onCheckedChange={(dailyLimitEnabled) =>
            setForm({ ...form, dailyLimitEnabled })
          }
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm font-semibold" htmlFor="daily-limit-number">
          {copy.settings.perDay}
        </label>
        <Input
          className="h-11 w-24"
          disabled={!form.dailyLimitEnabled}
          id="daily-limit-number"
          inputMode="numeric"
          onChange={(value) => setForm({ ...form, dailyLimit: Number(value) })}
          type="number"
          value={String(form.dailyLimit)}
        />
        <span className="text-xs text-muted-foreground">
          {copy.settings.planAllows(maxDailyLimitFor(plan))}
        </span>
      </div>

      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm font-semibold" htmlFor="score-limit-number">
            {copy.settings.scoreLimit}
          </label>
          <Input
            className="h-11 w-24"
            id="score-limit-number"
            inputMode="numeric"
            onChange={(value) =>
              setForm({ ...form, scoreDailyLimit: Number(value) })
            }
            type="number"
            value={String(form.scoreDailyLimit)}
          />
        </div>
        <p className="text-sm text-muted-foreground">
          {copy.settings.scoreLimitHelp}
        </p>
      </div>

      <fieldset className="space-y-4">
        <legend className="font-semibold">{copy.settings.guessHeading}</legend>
        <p className="text-sm text-muted-foreground">
          {copy.settings.guessBody}
        </p>
        <ToggleRow
          checked={form.guessHowDidYouHear}
          label={copy.settings.guessHowDidYouHear}
          onChange={(guessHowDidYouHear) =>
            setForm({ ...form, guessHowDidYouHear })
          }
        />
        <ToggleRow
          checked={form.guessPreferredName}
          label={copy.settings.guessPreferredName}
          onChange={(guessPreferredName) =>
            setForm({ ...form, guessPreferredName })
          }
        />
        <ToggleRow
          checked={form.guessAge18Plus}
          label={copy.settings.guessAge18Plus}
          onChange={(guessAge18Plus) => setForm({ ...form, guessAge18Plus })}
        />
      </fieldset>

      <ToggleRow
        checked={form.keepAwake}
        label={copy.settings.keepAwake}
        onChange={(keepAwake) => setForm({ ...form, keepAwake })}
      />

      {save.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.settings.saveFailed}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              settingsFromForm({
                ...form,
                dailyLimit: clampDailyLimit(plan, form.dailyLimit),
              }),
            )
          }
          testId="settings-save"
        >
          {save.isPending ? copy.settings.saving : copy.settings.save}
        </Button>
      </div>
    </Card>
  );
}
