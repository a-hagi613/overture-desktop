import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { QuestionBankSchema } from "@overture/shared";
import type { QuestionBank } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { Input } from "../ui/input.tsx";

/**
 * The question bank editor: the answers the user has remembered for questions a job asks (`docs/SPEC.md` §8).
 * @param props The starting bank.
 * @param props.initial The bank the engine holds.
 * @returns The editor card.
 */
export function BankEditor({ initial }: { initial: QuestionBank }) {
  const queryClient = useQueryClient();
  const [entries, setEntries] = useState(initial.entries);

  const save = useMutation({
    mutationFn: async (next: QuestionBank) =>
      engineClient().request(
        "PUT",
        "/api/v1/question-bank",
        QuestionBankSchema,
        { body: next },
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["question-bank"] });
    },
  });

  return (
    <Card ariaLabelledBy="bank-title" className="space-y-4 p-6">
      <h2 className="font-sans text-panel-title font-semibold" id="bank-title">
        {copy.settings.bankHeading}
      </h2>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {copy.settings.bankEmpty}
        </p>
      ) : (
        <ul className="space-y-3">
          {entries.map((entry, index) => (
            <li className="grid gap-2 sm:grid-cols-[1fr_1fr]" key={entry.key}>
              <p className="self-center text-sm font-medium">
                {entry.scope === null
                  ? entry.label
                  : `${entry.label} (${entry.scope})`}
              </p>
              <Input
                ariaLabel={copy.settings.answerFor(entry.label)}
                onChange={(value) =>
                  setEntries(
                    entries.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, value } : item,
                    ),
                  )
                }
                value={entry.value}
              />
            </li>
          ))}
        </ul>
      )}
      {save.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.settings.bankFailed}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button
          disabled={entries.length === 0 || save.isPending}
          onClick={() => save.mutate({ entries })}
          testId="bank-save"
        >
          {save.isPending ? copy.settings.saving : copy.settings.bankSave}
        </Button>
      </div>
    </Card>
  );
}
