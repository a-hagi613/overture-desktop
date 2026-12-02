import { useQuery } from "@tanstack/react-query";

import { QuestionBankSchema } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { BankEditor } from "./bank-editor.tsx";

/**
 * The question bank, loaded from the engine.
 * @returns The editor, or a note while it loads or fails.
 */
export function QuestionBankSection() {
  const bank = useQuery({
    queryKey: ["question-bank"],
    queryFn: async () =>
      engineClient().request(
        "GET",
        "/api/v1/question-bank",
        QuestionBankSchema,
      ),
  });

  if (bank.isPending) {
    return <LoadingNote label={copy.loading.bank} />;
  }

  if (bank.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {copy.settings.bankLoadFailed}
      </p>
    );
  }

  return <BankEditor initial={bank.data} key={bank.dataUpdatedAt} />;
}
