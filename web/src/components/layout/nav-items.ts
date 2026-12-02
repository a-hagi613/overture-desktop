/** One destination in the app frame. P7 adds its screens to this list when it plugs its routes in. */
export interface NavItem {
  label: string;
  to: string;
}

/** The desktop app's sidebar: review and board screens come from P7; Settings and onboarding are P6. */
export const NAV_ITEMS: readonly NavItem[] = [
  { label: "Review", to: "/review" },
  { label: "Board", to: "/board" },
  { label: "Needs you", to: "/needs-you" },
  { label: "Health", to: "/health" },
  { label: "Settings", to: "/settings" },
  { label: "Onboarding", to: "/onboarding" },
];
