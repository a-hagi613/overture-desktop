import { cn } from "./cn.ts";

export interface InputProps {
  onBlur?: () => void;
  ariaDescribedBy?: string;
  ariaLabel?: string;
  autoComplete?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
  invalid?: boolean;
  inputMode?: "numeric" | "text";
  name?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  type?: "email" | "number" | "password" | "tel" | "text" | "url";
  value: string;
}

/**
 * A text field in the Ember style: a 46% ink outline, so the edge is visible at WCAG 1.4.11 (`DESIGN.md` §2).
 * @param props The field's value and labels.
 * @param props.ariaDescribedBy The id of the help text.
 * @param props.ariaLabel An accessible name, when no visible label is used.
 * @param props.autoComplete The browser's autofill hint.
 * @param props.className Extra classes.
 * @param props.disabled Whether the field is disabled.
 * @param props.id The field's id.
 * @param props.invalid Whether the value is invalid.
 * @param props.inputMode The keyboard hint.
 * @param props.name The field's name.
 * @param props.onChange Called with the new value.
 * @param props.placeholder The placeholder text.
 * @param props.required Whether the field is required.
 * @param props.type The input type.
 * @param props.value The current value.
 * @returns A native input.
 * @param props.onBlur Called when the field loses focus.
 */
export function Input({
  ariaDescribedBy,
  ariaLabel,
  autoComplete,
  className,
  disabled,
  id,
  invalid = false,
  inputMode,
  name,
  onBlur,
  onChange,
  placeholder,
  required,
  type = "text",
  value,
}: InputProps) {
  return (
    <input
      aria-describedby={ariaDescribedBy}
      aria-invalid={invalid || undefined}
      aria-label={ariaLabel}
      autoComplete={autoComplete}
      className={cn(
        "h-12 w-full rounded-md border bg-card px-3.5 text-sm font-medium text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground disabled:cursor-not-allowed disabled:opacity-45",
        invalid ? "border-need ring-1 ring-need" : "border-input",
        className,
      )}
      disabled={disabled}
      id={id}
      inputMode={inputMode}
      name={name}
      onBlur={onBlur}
      onChange={(event) => onChange?.(event.target.value)}
      placeholder={placeholder}
      required={required}
      type={type}
      value={value}
    />
  );
}
