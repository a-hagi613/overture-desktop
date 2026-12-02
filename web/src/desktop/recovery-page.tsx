import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { dsBody, dsPageTitle } from "../components/ui/ds.ts";
import { engineClient } from "../lib/engine.ts";
import { recoveryCopy } from "./copy.ts";
import { RecoveryExportCard } from "./recovery-export-card.tsx";
import { exportRecoveryFile } from "./recovery-export.ts";

/**
 * The desktop's Recovery screen (`docs/SPEC.md` §14.1): export the database key as one encrypted file.
 * @returns The recovery route.
 */
export function RecoveryPage() {
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");

  const save = useMutation({
    mutationFn: async () =>
      await exportRecoveryFile(engineClient(), passphrase),
  });

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-6">
      <header className="flex flex-col gap-1.5">
        <h1 className={dsPageTitle}>{recoveryCopy.title}</h1>
        <p className={dsBody}>{recoveryCopy.lede}</p>
      </header>
      <RecoveryExportCard
        confirmation={confirmation}
        failed={save.isError}
        onConfirmationChange={setConfirmation}
        onExport={() => {
          save.mutate();
        }}
        onPassphraseChange={setPassphrase}
        passphrase={passphrase}
        savedPath={save.data?.path ?? null}
        saving={save.isPending}
      />
    </div>
  );
}
