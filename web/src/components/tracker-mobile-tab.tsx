import { SegmentedControlItem } from "./ui/segmented-control-item.tsx";

/**
 * One lane tab on a phone-width Tracker (Overture `tracker-mobile-tab.tsx`, `0f52307d`), without the drop target.
 * @param props The lane key and label.
 * @param props.label The tab text.
 * @param props.lane The lane the tab shows.
 * @returns The tab.
 */
export function TrackerMobileTab({
  label,
  lane,
}: {
  label: string;
  lane: string;
}) {
  return (
    <div className="min-w-0 flex-1">
      <SegmentedControlItem
        className="w-full whitespace-nowrap px-1.5 text-xs"
        value={lane}
      >
        {label}
      </SegmentedControlItem>
    </div>
  );
}
