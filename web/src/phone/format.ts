/**
 * Formats a stored timestamp for a person to read on the phone.
 * @param iso The timestamp as an ISO string.
 * @returns A short local date and time.
 */
export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
