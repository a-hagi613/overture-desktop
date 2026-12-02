import { Root, Thumb } from "@radix-ui/react-switch";

/**
 * An on/off control with a visible track, so state is never colour alone.
 * @param props The switch's state and label.
 * @param props.ariaLabel The accessible name.
 * @param props.checked Whether the switch is on.
 * @param props.disabled Whether the switch is disabled.
 * @param props.id The switch's id.
 * @param props.onCheckedChange Called with the new state.
 * @returns A switch button.
 */
export function Switch({
  ariaLabel,
  checked,
  disabled,
  id,
  onCheckedChange,
}: {
  ariaLabel: string;
  checked: boolean;
  disabled?: boolean;
  id?: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <Root
      aria-label={ariaLabel}
      checked={checked}
      className="group inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-input bg-muted p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground disabled:cursor-not-allowed disabled:opacity-45 data-[state=checked]:border-foreground data-[state=checked]:bg-foreground"
      disabled={disabled}
      id={id}
      onCheckedChange={onCheckedChange}
    >
      <Thumb className="block h-5 w-5 rounded-full bg-card shadow-sh transition-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0" />
    </Root>
  );
}
