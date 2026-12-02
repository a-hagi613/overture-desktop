import type { ChangeEventHandler } from "react";

import { cn } from "../components/ui/cn.ts";

/** A masked passphrase field for the recovery screen. */
export interface PassphraseInputProps {
  /** The id of the hint that explains the field, when it has one. */
  ariaDescribedBy?: string | undefined;
  /** The browser autofill hint, such as `new-password`. */
  autoComplete?: string | undefined;
  /** Extra classes, appended to the shared field classes. */
  className?: string | undefined;
  /** The id the field's label points at. */
  id: string;
  /** Whether the field's value breaks its rule. */
  invalid?: boolean | undefined;
  /** The field name a form would submit. */
  name?: string | undefined;
  /** Receives every edit. */
  onChange: ChangeEventHandler<HTMLInputElement>;
  /** The typed passphrase. */
  value: string;
}

/**
 * The desktop's masked passphrase field. Overture's copied `Input` primitive has no `password` type and the
 * desktop must not show a recovery passphrase on screen, so this one field repeats `Input`'s exact design-system
 * classes and adds only `type="password"`. The copied primitive itself stays byte-identical to Overture.
 * @param props The field's value, identity and change handler.
 * @param props.ariaDescribedBy The id of the hint that explains the field, when it has one.
 * @param props.autoComplete The browser autofill hint, such as `new-password`.
 * @param props.className Extra classes, appended to the shared field classes.
 * @param props.id The id the field's label points at.
 * @param props.invalid Whether the field's value breaks its rule.
 * @param props.name The field name a form would submit.
 * @param props.onChange Receives every edit.
 * @param props.value The typed passphrase.
 * @returns The masked field.
 */
export function PassphraseInput({
  ariaDescribedBy,
  autoComplete,
  className,
  id,
  invalid = false,
  name,
  onChange,
  value,
}: PassphraseInputProps) {
  return (
    <input
      aria-describedby={ariaDescribedBy}
      aria-invalid={invalid || undefined}
      autoComplete={autoComplete}
      className={cn(
        "h-12 w-full rounded-md border bg-card px-3.5 text-sm font-medium text-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-45",
        invalid ? "border-need ring-1 ring-need" : "border-input",
        className,
      )}
      id={id}
      name={name}
      onChange={onChange}
      type="password"
      value={value}
    />
  );
}
