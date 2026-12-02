import type { ApplicationDetail } from "@overture/shared";

import { trackerCopy } from "../lib/tracker-copy.ts";
import type { BoardTab } from "../lib/board-tabs.ts";
import { BoardAnswers } from "./board-answers.tsx";
import { BoardCover } from "./board-cover.tsx";
import { BoardProof } from "./board-proof.tsx";
import { BoardTimeline } from "./board-timeline.tsx";
import { Tabs } from "./ui/tabs.tsx";
import { TabsList } from "./ui/tabs-list.tsx";
import { TabsPanel } from "./ui/tabs-content.tsx";
import { TabsTrigger } from "./ui/tabs-trigger.tsx";

const TAB_LABELS: Record<BoardTab, string> = {
  answers: trackerCopy.tabs.answers,
  cover: trackerCopy.tabs.cover,
  proof: trackerCopy.tabs.proof,
  timeline: trackerCopy.tabs.timeline,
};

/**
 * The sheet's tab strip and panels (Overture `board-sheet.tsx` tabs, `0f52307d`), showing only the tabs given.
 * @param props The detail, the tabs that have data, the active tab and the change callback.
 * @returns The tabs.
 */
export function BoardSheetTabs(props: {
  detail: ApplicationDetail;
  onChange: (tab: BoardTab) => void;
  tab: BoardTab;
  tabs: readonly BoardTab[];
}) {
  const { detail, onChange, tab, tabs } = props;

  return (
    <Tabs
      onValueChange={(value) => {
        const next = tabs.find((name) => name === value);

        if (next !== undefined) {
          onChange(next);
        }
      }}
      value={tab}
    >
      <div
        className="scrollbar-none -mx-1 overflow-x-auto px-1"
        data-scroll-region
      >
        <TabsList
          ariaLabel={trackerCopy.sectionsLabel}
          className="flex w-max min-w-full"
        >
          {tabs.map((name) => (
            <TabsTrigger
              className="grow shrink-0 basis-auto whitespace-nowrap px-2.5"
              key={name}
              value={name}
            >
              {TAB_LABELS[name]}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {tabs.map((name) => (
        <TabsPanel key={name} value={name}>
          {name === "timeline" ? <BoardTimeline detail={detail} /> : null}
          {name === "answers" ? <BoardAnswers detail={detail} /> : null}
          {name === "cover" ? <BoardCover detail={detail} /> : null}
          {name === "proof" ? <BoardProof detail={detail} /> : null}
        </TabsPanel>
      ))}
    </Tabs>
  );
}
