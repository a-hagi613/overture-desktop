import {
  Content,
  Item,
  Label,
  Portal,
  Root,
  Separator,
  Trigger,
} from "@radix-ui/react-dropdown-menu";
import { ChevronsUpDown, LogOut, Moon, Settings, Sun } from "lucide-react";
import { Link } from "react-router";
import { toast } from "sonner";

import { copy } from "../../lib/copy.ts";
import { useMe, useSignOut } from "../../lib/desktop-sign-in.ts";
import { useTheme } from "../../lib/theme-context.ts";
import { TooltipHint } from "../ui/tooltip-hint.tsx";
import { UserAvatar } from "./user-avatar.tsx";

const ITEM_CLASS =
  "flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-sm font-medium text-foreground outline-none transition focus:bg-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50";

function resolveDisplayName(
  name: string | null | undefined,
  email: string,
): string {
  const trimmed = (name ?? "").trim();

  if (trimmed.length > 0) {
    return trimmed;
  }

  const localPart = email.split("@")[0]?.trim() ?? "";

  return localPart.length > 0 ? localPart : copy.nav.userFallback;
}

/**
 * The account at the foot of the sidebar: the name, the email, and a menu with Account and plan, the theme and
 * sign-out (Overture's account menu).
 * @param props Whether the rail shows only the avatar, and what to run after a navigation.
 * @param props.compact Whether only the avatar shows (the collapsed rail).
 * @param props.onNavigate Called after the account link is followed.
 * @returns The account menu.
 */
export function SidebarNavUser({
  compact = false,
  onNavigate,
}: {
  compact?: boolean;
  onNavigate?: (() => void) | undefined;
}) {
  const me = useMe();
  const signOut = useSignOut();
  const { theme, toggleTheme } = useTheme();

  const email = me.data?.user.email ?? "";
  const displayName = resolveDisplayName(me.data?.user.name, email);
  const isDark = theme === "dark";

  const trigger = compact ? (
    <TooltipHint label={displayName}>
      <Trigger asChild>
        <button
          aria-label={copy.nav.accountMenuLabel}
          className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-transparent transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground data-[state=open]:border-border data-[state=open]:bg-card"
          type="button"
        >
          <UserAvatar email={email} name={displayName} size="md" />
        </button>
      </Trigger>
    </TooltipHint>
  ) : (
    <Trigger asChild>
      <button
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border border-transparent px-2 py-1.5 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground data-[state=open]:border-border data-[state=open]:bg-card"
        type="button"
      >
        <UserAvatar email={email} name={displayName} size="md" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold text-foreground">
            {displayName}
          </span>
          {email === "" ? null : (
            <span className="truncate text-xs text-muted-foreground">
              {email}
            </span>
          )}
        </span>
        <span className="sr-only">{copy.nav.accountMenuLabel}</span>
        <ChevronsUpDown
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-muted-foreground"
        />
      </button>
    </Trigger>
  );

  return (
    <Root>
      {trigger}
      <Portal>
        <Content
          align="end"
          className="z-50 w-60 rounded-xl border border-input bg-card p-1.5 text-foreground shadow-lift outline-none"
          side={compact ? "right" : "top"}
          sideOffset={8}
        >
          <Label className="flex items-center gap-2.5 px-2.5 py-2 font-normal">
            <UserAvatar email={email} name={displayName} size="sm" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-semibold text-foreground">
                {displayName}
              </span>
              {email === "" ? null : (
                <span className="truncate text-xs text-muted-foreground">
                  {email}
                </span>
              )}
            </span>
          </Label>
          <Separator className="my-1 h-px bg-border" />
          <Item asChild className={ITEM_CLASS}>
            <Link onClick={onNavigate} to="/settings#settings-account">
              <Settings
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-muted-foreground"
              />
              <span>{copy.nav.accountSettings}</span>
            </Link>
          </Item>
          <Separator className="my-1 h-px bg-border" />
          <Item
            className={ITEM_CLASS}
            onSelect={(event) => {
              event.preventDefault();
              toggleTheme();
            }}
          >
            {isDark ? (
              <Sun
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-signal-text"
              />
            ) : (
              <Moon
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-muted-foreground"
              />
            )}
            <span className="flex-1">
              {isDark ? copy.shell.lightMode : copy.shell.darkMode}
            </span>
          </Item>
          <Separator className="my-1 h-px bg-border" />
          <Item
            className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-sm font-medium text-need outline-none transition focus:bg-need-soft focus:text-need data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
            disabled={signOut.isPending}
            onSelect={() => {
              signOut.mutate(undefined, {
                onError: () => {
                  toast.error(copy.settings.signOutFailed);
                },
              });
            }}
          >
            <LogOut aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span>
              {signOut.isPending ? copy.nav.signingOut : copy.nav.signOut}
            </span>
          </Item>
        </Content>
      </Portal>
    </Root>
  );
}
