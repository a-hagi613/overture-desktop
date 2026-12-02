// desktop: the desktop-only verification mail screen (`docs/SPEC.md` §12, issue #182).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { dsBody, dsPageTitle } from "../components/ui/ds.ts";
import {
  deleteMailAccount,
  fetchMailAccount,
  saveMailAccount,
  testMailConnection,
} from "../lib/mail-api.ts";
import { mailCopy } from "./copy.ts";
import { MailSurface } from "./mail-surface.tsx";
import {
  EMPTY_MAIL_FORM,
  mailTestResult,
  mailUpdateFrom,
} from "./mail-state.ts";
import type { MailFormValue, MailResult } from "./mail-state.ts";

/**
 * The desktop's mailbox screen. The engine owns the sealed app password, the connection and the check; this page
 * only shows what it reports and never renders the password back.
 * @returns The mailbox route.
 */
export function MailPage() {
  const queryClient = useQueryClient();
  const [value, setValue] = useState<MailFormValue>(EMPTY_MAIL_FORM);
  const [result, setResult] = useState<MailResult | null>(null);
  const [confirming, setConfirming] = useState(false);

  const account = useQuery({
    queryFn: async () => await fetchMailAccount(),
    queryKey: ["mail-account"],
  });

  const save = useMutation({
    mutationFn: async () => await saveMailAccount(mailUpdateFrom(value)),
    onSuccess: async () => {
      setValue(EMPTY_MAIL_FORM);
      setResult({ ok: true, text: mailCopy.saved });
      await queryClient.invalidateQueries({ queryKey: ["mail-account"] });
    },
  });

  const test = useMutation({
    mutationFn: async () => await testMailConnection(),
    onSuccess: (answer) => {
      setResult(mailTestResult(answer));
    },
  });

  const remove = useMutation({
    mutationFn: async () => await deleteMailAccount(),
    onSuccess: async () => {
      setConfirming(false);
      setResult(null);
      await queryClient.invalidateQueries({ queryKey: ["mail-account"] });
    },
  });

  if (account.isPending) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-6">
        <header className="flex flex-col gap-1.5">
          <h1 className={dsPageTitle}>{mailCopy.title}</h1>
          <p className={dsBody}>{mailCopy.lead}</p>
        </header>
        <p className="text-sm text-muted-foreground">{mailCopy.loading}</p>
      </div>
    );
  }

  if (account.isError) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-6">
        <header className="flex flex-col gap-1.5">
          <h1 className={dsPageTitle}>{mailCopy.title}</h1>
          <p className={dsBody}>{mailCopy.lead}</p>
        </header>
        <Card
          ariaLabel={mailCopy.title}
          className="flex flex-wrap items-center justify-between gap-4 p-6"
        >
          <p className="text-sm font-semibold text-foreground" role="alert">
            {mailCopy.loadFailed}
          </p>
          <Button
            onClick={() => {
              void account.refetch();
            }}
            size="sm"
            variant="outline"
          >
            {mailCopy.retry}
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-6">
      <header className="flex flex-col gap-1.5">
        <h1 className={dsPageTitle}>{mailCopy.title}</h1>
        <p className={dsBody}>{mailCopy.lead}</p>
      </header>

      <MailSurface
        confirming={confirming}
        deletePending={remove.isPending}
        onCancelDelete={() => {
          setConfirming(false);
        }}
        onConfirmDelete={() => {
          remove.mutate();
        }}
        onFieldChange={(field, next) => {
          setValue((current) => ({ ...current, [field]: next }));
        }}
        onRequestDelete={() => {
          setConfirming(true);
        }}
        onSave={() => {
          save.mutate();
        }}
        onTest={() => {
          test.mutate();
        }}
        result={result}
        saveFailed={save.isError}
        savePending={save.isPending}
        testFailed={test.isError}
        testPending={test.isPending}
        value={value}
        view={account.data}
      />

      {remove.isError ? (
        <p className="text-sm text-need" role="alert">
          {mailCopy.deleteFailed}
        </p>
      ) : null}
    </div>
  );
}
