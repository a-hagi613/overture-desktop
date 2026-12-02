/**
 * One label and value on the Health screen.
 * @param props The label and the value to show.
 * @param props.label The metric's name.
 * @param props.value The metric's current value.
 * @returns A definition-list row.
 */
export function MetricRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
