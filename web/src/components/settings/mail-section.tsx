import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  MailAccountTestResultSchema,
  MailAccountUpdateSchema,
  MailAccountViewSchema,
} from "@overture/shared";
import type { MailAccountUpdate } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { MailFields } from "./mail-fields.tsx";
import type { MailFieldsValue } from "./mail-fields.tsx";

/** The one line under the buttons: what the engine said, and whether it was good news. */
interface MailResult {
  ok: boolean;
  text: string;
}

/** The form starts empty every time: the saved app password is never sent back to the screen. */
const EMPTY_FORM: MailFieldsValue = { appPassword: "", host: "", user: "" };

/**
 * Settings → Verification mail (`docs/SPEC.md` §12): connect the mailbox the engine reads verification codes
 * from, check that it answers, and disconnect it again. The app password goes one way: it is written to the
 * engine, sealed there, and never returned, so the field is empty after a save. Disconnecting drops a sealed
 * credential, so it asks first.
 *
 * @returns The mailbox card.
 */
export function MailSection() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<MailFieldsValue>(EMPTY_FORM);
  const [result, setResult] = useState<MailResult | null>(null);
  const [confirming, setConfirming] = useState(false);

  const account = useQuery({
    queryKey: ["mail-account"],
    queryFn: async () =>
      engineClient().request(
        "GET",
        "/api/v1/mail-account",
        MailAccountViewSchema,
      ),
  });

  const save = useMutation({
    mutationFn: async (input: MailAccountUpdate) =>
      engineClient().request(
        "PUT",
        "/api/v1/mail-account",
        MailAccountViewSchema,
        { body: MailAccountUpdateSchema.parse(input) },
      ),
    onSuccess: async () => {
      setForm(EMPTY_FORM);
      setResult({ ok: true, text: copy.settings.mailSaved });
      await queryClient.invalidateQueries({ queryKey: ["mail-account"] });
    },
  });

  const test = useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        "/api/v1/mail-account/test",
        MailAccountTestResultSchema,
      ),
    onSuccess: (answer) => {
      setResult({ ok: answer.ok, text: answer.reason });
    },
  });

  const disconnect = useMutation({
    mutationFn: async () =>
      engineClient().request(
        "DELETE",
        "/api/v1/mail-account",
        MailAccountViewSchema,
      ),
    onSuccess: async () => {
      setResult(null);
      await queryClient.invalidateQueries({ queryKey: ["mail-account"] });
    },
  });

  if (account.isPending) {
    return (
      <p className="text-sm text-muted-foreground">{copy.loading.settings}</p>
    );
  }

  if (account.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {copy.settings.mailLoadFailed}
      </p>
    );
  }

  const view = account.data;

  const canSave =
    form.host.trim() !== "" &&
    form.user.trim() !== "" &&
    form.appPassword.trim() !== "";

  return (
    <Card ariaLabelledBy="mail-title" className="space-y-4 p-6">
      <h2 className="font-sans text-panel-title font-semibold" id="mail-title">
        {copy.settings.mailHeading}
      </h2>
      <p className="text-sm text-muted-foreground">{copy.settings.mailBody}</p>

      <p className="text-sm" data-testid="mail-status">
        {view.configured && view.host !== null && view.user !== null
          ? copy.settings.mailConnected(view.host, view.user)
          : copy.settings.mailNotConnected}
      </p>

      <MailFields onChange={setForm} value={form} />

      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={!canSave || save.isPending}
          onClick={() =>
            save.mutate({
              appPassword: form.appPassword,
              host: form.host.trim(),
              user: form.user.trim(),
            })
          }
          testId="mail-save"
        >
          {save.isPending ? copy.settings.mailSaving : copy.settings.mailSave}
        </Button>

        <Button
          disabled={!view.configured || test.isPending}
          onClick={() => test.mutate()}
          testId="mail-test"
          variant="outline"
        >
          {test.isPending ? copy.settings.mailTesting : copy.settings.mailTest}
        </Button>

        {view.configured && confirming ? (
          <>
            <Button
              disabled={disconnect.isPending}
              onClick={() => {
                setConfirming(false);
                disconnect.mutate();
              }}
              testId="mail-delete-confirm"
              variant="destructive"
            >
              {copy.settings.mailDeleteConfirm}
            </Button>
            <Button
              onClick={() => setConfirming(false)}
              testId="mail-delete-cancel"
              variant="ghost"
            >
              {copy.settings.mailDeleteCancel}
            </Button>
          </>
        ) : (
          <Button
            disabled={!view.configured || disconnect.isPending}
            onClick={() => setConfirming(true)}
            testId="mail-delete"
            variant="ghost"
          >
            {copy.settings.mailDelete}
          </Button>
        )}
      </div>

      <output
        aria-live="polite"
        className={
          result?.ok === false
            ? "block text-sm text-need"
            : "block text-sm text-muted-foreground"
        }
        data-testid="mail-result"
      >
        {result?.text ?? ""}
      </output>

      {save.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.settings.mailSaveFailed}
        </p>
      ) : null}

      {test.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.settings.mailTestFailed}
        </p>
      ) : null}

      <p className="text-xs text-muted-foreground">
        {copy.settings.mailPasswordStored}
      </p>
    </Card>
  );
}
