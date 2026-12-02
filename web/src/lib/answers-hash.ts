/**
 * The answers hash the review card sends with Approve (`docs/SPEC.md` §6).
 *
 * The hash lives in `@overture/shared` so the card, the engine and the tests use one pure, synchronous
 * implementation. This module only re-exports it for the web app's existing import paths.
 */

export { hashAnswers } from "@overture/shared";

export type { AnswerHashInput as HashableAnswer } from "@overture/shared";
