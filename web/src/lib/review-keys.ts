/**
 * Keyboard and swipe mapping for the review card (`docs/SPEC.md` §9).
 *
 * A swipe never approves: approval is always a deliberate press of the Approve control or the A key (§2.1).
 */

export type ReviewAction = "approve" | "edit" | "reject" | "later";

/** How far a touch drag must travel, in CSS pixels, before it counts as a swipe. */
export const SWIPE_THRESHOLD_PX = 80;

/**
 * Maps a key press to a review action.
 * @param key The `KeyboardEvent.key` value.
 * @param state Whether focus is in a text field; typing must never trigger an action.
 * @returns The action, or null when the key does nothing here.
 */
export function actionForKey(
  key: string,
  state: { typing: boolean },
): ReviewAction | null {
  if (state.typing) {
    return null;
  }

  const normalized = key.length === 1 ? key.toLowerCase() : key;

  return KEY_ACTIONS.get(normalized) ?? null;
}

const KEY_ACTIONS = new Map<string, ReviewAction>([
  ["a", "approve"],
  ["e", "edit"],
  ["r", "reject"],
  ["ArrowRight", "later"],
]);

/**
 * Maps the horizontal distance of a touch drag to a review action.
 * @param deltaX Horizontal distance in CSS pixels; negative is a drag to the left.
 * @returns "reject" for a long drag left, "later" for a long drag right, otherwise null.
 */
export function actionForSwipe(deltaX: number): ReviewAction | null {
  if (deltaX <= -SWIPE_THRESHOLD_PX) {
    return "reject";
  }

  if (deltaX >= SWIPE_THRESHOLD_PX) {
    return "later";
  }

  return null;
}

/**
 * Whether a touch drag may count as a swipe. A drag that starts while editing, or on a control, is text selection or
 * form use, so it never rejects or postpones a card.
 * @param start What the drag started on.
 * @param start.editing Whether the card is in edit mode.
 * @param start.startedOnControl Whether the touch began on an input, button or other control.
 * @returns True only for a drag that started on the card body in view mode.
 */
export function swipeStartAllowed(start: {
  editing: boolean;
  startedOnControl: boolean;
}): boolean {
  return !start.editing && !start.startedOnControl;
}
