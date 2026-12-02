import {
  Content as DropdownContent,
  Item as DropdownItem,
  Label as DropdownLabel,
  Portal as DropdownPortal,
  Root as DropdownRoot,
  Trigger as DropdownTrigger,
} from "@radix-ui/react-dropdown-menu";
import type { LucideIcon } from "lucide-react";
import { Link } from "react-router";

import { TooltipHint } from "../ui/tooltip-hint.tsx";
import type { SidebarGroupItem } from "./sidebar-nav-group.tsx";

const RAIL_IDLE = "border-transparent text-foreground hover:bg-muted";
const RAIL_ACTIVE = "border-border bg-card text-foreground";

/**
 * A sidebar section on the collapsed rail: one icon that opens the section as a menu. Loaded on demand, so the Radix
 * menu stays out of the first paint.
 * @param props The section's header, items and badge.
 * @param props.activeGroup Whether one of the items is the current page.
 * @param props.badgeClass Badge classes for the rail icon.
 * @param props.badgeCount The total shown on the rail icon.
 * @param props.GroupIcon The section's icon.
 * @param props.items The section's rows, in order.
 * @param props.label The section heading.
 * @param props.menuLabel The accessible name of the menu.
 * @param props.onNavigate Called after a row is clicked.
 * @returns The rail icon and its menu.
 */
export function RailGroupMenu({
  activeGroup,
  badgeClass,
  badgeCount,
  GroupIcon,
  items,
  label,
  menuLabel,
  onNavigate,
}: {
  activeGroup: boolean;
  badgeClass: string;
  badgeCount: number;
  GroupIcon: LucideIcon;
  items: readonly SidebarGroupItem[];
  label: string;
  menuLabel: string;
  onNavigate?: (() => void) | undefined;
}) {
  return (
    <DropdownRoot>
      <TooltipHint label={label}>
        <DropdownTrigger asChild>
          <button
            aria-label={
              badgeCount > 0 ? `${label}, ${String(badgeCount)}` : label
            }
            className={`relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-md border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground ${
              activeGroup ? RAIL_ACTIVE : RAIL_IDLE
            }`}
            type="button"
          >
            {activeGroup ? (
              <span
                aria-hidden="true"
                className="absolute -left-px bottom-2 top-2 w-0.5 rounded-full bg-signal"
              />
            ) : null}
            <GroupIcon aria-hidden="true" size={20} />
            {badgeCount > 0 ? (
              <span
                aria-hidden="true"
                className={`absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-xs font-semibold leading-none tabular-nums ${badgeClass}`}
              >
                {badgeCount}
              </span>
            ) : null}
          </button>
        </DropdownTrigger>
      </TooltipHint>
      <DropdownPortal>
        <DropdownContent
          align="start"
          aria-label={menuLabel}
          className="z-50 w-56 rounded-xl border border-input bg-card p-1.5 text-foreground shadow-lift outline-none"
          side="right"
          sideOffset={10}
        >
          <DropdownLabel className="px-2.5 pb-1.5 pt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {label}
          </DropdownLabel>
          {items.map((item) => {
            const Icon = item.icon;
            const count = item.badgeCount ?? 0;

            return (
              <DropdownItem asChild key={item.key}>
                <Link
                  aria-current={item.isActive ? "page" : undefined}
                  className={`flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-sm font-medium outline-none transition focus:bg-muted ${
                    item.isActive
                      ? "bg-muted font-semibold text-signal-text"
                      : "text-foreground"
                  }`}
                  onClick={onNavigate}
                  to={item.to}
                >
                  <Icon
                    aria-hidden="true"
                    className="shrink-0 text-muted-foreground"
                    size={16}
                  />
                  <span>{item.label}</span>
                  {count > 0 ? (
                    <span
                      aria-hidden="true"
                      className={`ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${item.badgeClass ?? "bg-muted text-foreground"}`}
                    >
                      {count}
                    </span>
                  ) : null}
                </Link>
              </DropdownItem>
            );
          })}
        </DropdownContent>
      </DropdownPortal>
    </DropdownRoot>
  );
}
