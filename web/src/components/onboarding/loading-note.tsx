/**
 * A quiet line that says what the app is waiting for.
 * @param props The waiting message.
 * @param props.label The waiting message.
 * @returns A status line for screen readers and sighted users.
 */
export function LoadingNote({ label }: { label: string }) {
  return <output className="text-sm text-muted-foreground">{label}</output>;
}
