import { Switch } from "../ui/switch.tsx";

/**
 * One labelled on/off setting.
 * @param props The label, its state and how to change it.
 * @param props.checked Whether the setting is on.
 * @param props.label The setting's name.
 * @param props.onChange Called with the new state.
 * @returns A row with the label and a switch.
 */
export function ToggleRow({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm">{label}</span>
      <Switch ariaLabel={label} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
