import { reviewCopy } from "../lib/review-copy.ts";
import { Badge } from "./ui/badge.tsx";
import type { ReadySourceKind } from "../lib/ready-view.ts";

const sourceCopy = reviewCopy.ready.source;

const variantFor: Record<
  ReadySourceKind,
  "ok" | "secondary" | "signal" | "need"
> = {
  yours: "secondary",
  drafted: "signal",
  guessed: "secondary",
  saved: "secondary",
  empty: "need",
};

const labelFor: Record<ReadySourceKind, string> = {
  yours: sourceCopy.yours,
  drafted: sourceCopy.drafted,
  guessed: sourceCopy.guessed,
  saved: sourceCopy.saved,
  empty: sourceCopy.empty,
};

/**
 * The source tag on a prepared answer: whose words it is (Overture `ready-source-tag.tsx`, `0f52307d`).
 * @param props The source kind of the answer.
 * @param props.kind Where the answer came from.
 * @returns A badge naming the source.
 */
export function ReadySourceTag({ kind }: { kind: ReadySourceKind }) {
  return <Badge variant={variantFor[kind]}>{labelFor[kind]}</Badge>;
}
