import { lazy, Suspense } from "react";

const SidebarNavUserMenu = lazy(async () => {
  const module = await import("./sidebar-nav-user-menu.tsx");

  return { default: module.SidebarNavUserMenu };
});

/**
 * The account menu at the foot of the sidebar. The Radix menu loads after first paint; until then a slot of the same
 * height holds the place.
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
  return (
    <Suspense
      fallback={<span aria-hidden="true" className="block h-10 w-full" />}
    >
      <SidebarNavUserMenu compact={compact} onNavigate={onNavigate} />
    </Suspense>
  );
}
