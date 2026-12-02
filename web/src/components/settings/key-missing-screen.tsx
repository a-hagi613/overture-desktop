import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { Input } from "../ui/input.tsx";

/**
 * Reads a file as base64 text.
 * @param file The file the user chose.
 * @returns The base64 body.
 */
async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";

  for (const byte of bytes) {
    text += String.fromCodePoint(byte);
  }

  return globalThis.btoa(text);
}

/**
 * The screen for a missing or unreadable key: import a recovery file, or start fresh (`docs/SPEC.md` §14.1).
 * PENDING CONTRACT: the import route is not in `/shared` yet (see onboarding-api.ts).
 * @param props Called when the user chooses to start fresh.
 * @param props.onStartFresh Called when the user chooses to start fresh.
 * @returns Two choices and the import form.
 */
export function KeyMissingScreen({
  onStartFresh,
}: {
  onStartFresh: () => void;
}) {
  const [passphrase, setPassphrase] = useState("");
  const [file, setFile] = useState<File | null>(null);

  const importFile = useMutation({
    mutationFn: async () => {
      if (file === null) {
        throw new Error("No recovery file chosen");
      }

      return engineClient().request(
        "POST",
        "/api/v1/recovery/import",
        z.object({ ok: z.literal(true) }),
        {
          body: { file: await fileToBase64(file), passphrase },
        },
      );
    },
  });

  return (
    <div className="space-y-6">
      <Card ariaLabelledBy="key-missing-title" className="space-y-4 p-6">
        <h1
          className="font-serif text-[36px] leading-tight"
          id="key-missing-title"
        >
          {copy.recovery.keyMissingTitle}
        </h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {copy.recovery.keyMissingBody}
        </p>
      </Card>
      <Card ariaLabelledBy="import-title" className="space-y-4 p-6">
        <h2 className="font-sans text-lg font-semibold" id="import-title">
          {copy.recovery.importHeading}
        </h2>
        <input
          accept=".overture-recovery,application/octet-stream"
          aria-label={copy.recovery.importFile}
          className="block w-full text-sm"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          type="file"
        />
        <Input
          ariaLabel={copy.recovery.importPassphrase}
          onChange={setPassphrase}
          placeholder={copy.recovery.importPassphrase}
          type="password"
          value={passphrase}
        />
        <div className="flex flex-wrap gap-3">
          <Button
            disabled={
              file === null || passphrase.length === 0 || importFile.isPending
            }
            onClick={() => importFile.mutate()}
          >
            {importFile.isPending
              ? copy.recovery.importing
              : copy.recovery.import}
          </Button>
          <Button onClick={onStartFresh} variant="secondary">
            {copy.recovery.startFresh}
          </Button>
        </div>
        {importFile.isError ? (
          <p className="text-sm text-need" role="alert">
            {copy.recovery.importFailed}
          </p>
        ) : null}
        {importFile.isSuccess ? (
          <output className="text-sm text-muted-foreground">
            {copy.recovery.recovered}
          </output>
        ) : null}
      </Card>
    </div>
  );
}
