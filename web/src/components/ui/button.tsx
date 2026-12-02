import type { VariantProps } from "class-variance-authority";
import type { MouseEventHandler, ReactNode } from "react";

import { buttonVariants } from "./button-variants.ts";
import { cn } from "./cn.ts";

export interface ButtonProps extends VariantProps<typeof buttonVariants> {
  ariaBusy?: boolean;
  ariaControls?: string;
  ariaExpanded?: boolean;
  ariaLabel?: string;
  ariaPressed?: boolean;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  submit?: boolean;
  testId?: string;
}

/**
 * The one button of the desktop app, in the Ember variants of `DESIGN.md`.
 * @param props The button's options.
 * @param props.ariaBusy Whether the button is waiting.
 * @param props.ariaControls The id of the region this button shows or hides.
 * @param props.ariaExpanded Whether the region is open.
 * @param props.ariaLabel An accessible name, when the text is not enough.
 * @param props.ariaPressed Whether a toggle button is pressed.
 * @param props.children The button's label.
 * @param props.className Extra classes.
 * @param props.disabled Whether the button is disabled.
 * @param props.onClick The click handler.
 * @param props.size The Ember size.
 * @param props.submit Whether the button submits its form.
 * @param props.testId A test hook.
 * @param props.variant The Ember variant.
 * @returns A native button.
 */
export function Button({
  ariaBusy,
  ariaControls,
  ariaExpanded,
  ariaLabel,
  ariaPressed,
  children,
  className,
  disabled,
  onClick,
  size,
  submit = false,
  testId,
  variant,
}: ButtonProps) {
  return (
    <button
      aria-busy={ariaBusy || undefined}
      aria-controls={ariaControls}
      aria-expanded={ariaExpanded}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      className={cn(buttonVariants({ size, variant }), className)}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      type={submit ? "submit" : "button"}
    >
      {children}
    </button>
  );
}
