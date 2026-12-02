import { ChevronRight } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Link } from "react-router";

/** The row style of Overture's profile hub: a 56px tap target with an icon and a chevron. */
const ROW_CLASS =
  "flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-md px-3 text-left text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2";

/**
 * One tappable row of the hub.
 * @param props The row's icon, label and destination.
 * @param props.icon The row's icon.
 * @param props.label The row's visible label.
 * @param props.to The destination route.
 * @returns A link row with a chevron.
 */
export function HubRow({
  icon: Icon,
  label,
  to,
}: {
  icon: LucideIcon;
  label: string;
  to: string;
}) {
  return (
    <Link className={ROW_CLASS} to={to}>
      <Icon
        aria-hidden="true"
        className="shrink-0 text-muted-foreground"
        size={20}
      />
      <span className="min-w-0 flex-1">{label}</span>
      <ChevronRight
        aria-hidden="true"
        className="shrink-0 text-muted-foreground"
        size={18}
      />
    </Link>
  );
}
