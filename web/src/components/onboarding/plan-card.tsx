import type { ReactNode } from "react";

/**
 * One plan tile in the onboarding plan step.
 * @param props The plan's name, price, detail, selected state and optional action.
 * @param props.action The choose button, when the plan is available.
 * @param props.detail What the plan includes.
 * @param props.name The plan's name.
 * @param props.price The formatted price.
 * @param props.selected Whether this is the plan in force.
 * @returns The plan tile.
 */
export function PlanCard(props: {
  action?: ReactNode;
  detail: string;
  name: string;
  price: string;
  selected: boolean;
}) {
  return (
    <div
      className={`flex flex-col rounded-xl border p-4 ${
        props.selected
          ? "border-signal bg-signal-soft/40"
          : "border-border bg-card"
      }`}
    >
      <p className="text-sm font-semibold text-foreground">{props.name}</p>
      <p className="mt-1 font-serif text-card-title text-foreground">
        {props.price}
      </p>
      <p className="mt-2 text-xs text-muted-foreground">{props.detail}</p>
      {props.action === undefined || props.action === null ? null : (
        <div className="mt-3">{props.action}</div>
      )}
    </div>
  );
}
