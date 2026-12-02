/**
 * The round initials avatar. Initials come from CSS (`data-initials`), so an icon-only link with an `aria-label`
 * keeps its accessible name (Overture's rule for the same component).
 * @param props Identity and size.
 * @param props.email Used for the initial when the name is blank.
 * @param props.name The display name; up to two initials are drawn from it.
 * @param props.size The avatar size.
 * @returns A decorative avatar.
 */
export function UserAvatar({
  email = "",
  name = "",
  size = "md",
}: {
  email?: string;
  name?: string;
  size?: "md" | "sm";
}) {
  const sizeClass = size === "sm" ? "h-7 w-7 text-xs" : "h-8 w-8 text-xs";

  return (
    <span
      aria-hidden="true"
      className={`${sizeClass} inline-flex shrink-0 items-center justify-center rounded-full bg-foreground font-semibold uppercase text-primary-ink after:content-[attr(data-initials)]`}
      data-initials={initialsFor(name, email)}
    />
  );
}

function initialsFor(name: string, email: string): string {
  const parts = name
    .trim()
    .split(/\s+/u)
    .filter((part) => part.length > 0);

  if (parts.length >= 2) {
    return `${parts[0]?.charAt(0) ?? ""}${parts[1]?.charAt(0) ?? ""}`.toUpperCase();
  }

  if (parts.length === 1 && parts[0] !== undefined) {
    return parts[0].slice(0, 2).toUpperCase();
  }

  const trimmedEmail = email.trim();

  return trimmedEmail.length > 0 ? trimmedEmail.charAt(0).toUpperCase() : "O";
}
