import { copy } from "../lib/copy.ts";

/**
 * A screen another package will fill in. It says so plainly rather than rendering an empty page.
 * @param props The screen's name.
 * @param props.name The screen's name.
 * @returns A short note in the frame.
 */
export function PlaceholderRoute({ name }: { name: string }) {
  return (
    <section aria-labelledby="placeholder-title" className="space-y-3">
      <h1
        className="font-serif text-[44px] leading-tight"
        id="placeholder-title"
      >
        {name}
      </h1>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {copy.placeholder.body}
      </p>
    </section>
  );
}
