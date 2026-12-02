import { cn } from "./ui/cn.ts";

/**
 * The company monogram (Overture `company-avatar.tsx`, `0f52307d`). The desktop engine holds no logo, so the
 * monogram is what every card shows.
 * @param props The company name and size.
 * @param props.className Extra classes.
 * @param props.company The company name; its first letter is the monogram.
 * @param props.size `lg` for the sheet header, `sm` for cards and rows.
 * @returns The monogram tile.
 */
export function CompanyAvatar({
  className,
  company,
  size = "sm",
}: {
  className?: string;
  company: string;
  size?: "sm" | "lg";
}) {
  const monogram = company.trim().slice(0, 1).toUpperCase();

  const dimensions =
    size === "lg"
      ? "h-12 w-12 rounded-xl text-card-title"
      : "h-9 w-9 rounded-lg text-base";

  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center border border-border bg-muted font-serif italic text-foreground",
        dimensions,
        className,
      )}
    >
      {monogram}
    </span>
  );
}
