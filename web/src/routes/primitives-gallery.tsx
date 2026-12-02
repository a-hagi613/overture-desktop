import { useState } from "react";

import { PageHeader } from "../components/page-header.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { MetricStrip } from "../components/ui/metric-strip.tsx";
import { PanelEmpty } from "../components/ui/panel-empty.tsx";
import { PanelHeader } from "../components/ui/panel-header.tsx";
import { PanelList } from "../components/ui/panel-list.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { SegmentedControlItem } from "../components/ui/segmented-control-item.tsx";
import { SlideOverDrawer } from "../components/ui/slide-over-drawer.tsx";
import { Tabs } from "../components/ui/tabs.tsx";
import { TabsList } from "../components/ui/tabs-list.tsx";
import { TabsPanel } from "../components/ui/tabs-content.tsx";
import { TabsTrigger } from "../components/ui/tabs-trigger.tsx";

const GALLERY_COPY = {
  needsyou: "Needs you",
  firstrow: "First row",
  secondrow: "Second row",
  opendrawer: "Open drawer",
  eyebrow: "Eyebrow",
  action: "Action",
  start: "Start",
  one: "One",
  two: "Two",
  tabonecontent: "Tab one content",
  tabtwocontent: "Tab two content",
  list: "List",
  board: "Board",
  drawerheader: "Drawer header",
  drawerbody: "Drawer body",
  drawerfocus: "Focusable item",
} as const;

const BADGE_VARIANTS = [
  "default",
  "secondary",
  "signal",
  "ok",
  "need",
  "outline",
] as const;

/**
 * Dev-only gallery of the shared page primitives (`/__primitives`). It is excluded from production builds: the
 * route in `app.tsx` is registered only when `import.meta.env.DEV` is true.
 * @returns The gallery page.
 */
export function PrimitivesGalleryRoute() {
  const [tab, setTab] = useState("one");
  const [segment, setSegment] = useState("list");
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-5 py-6 sm:px-8">
      <PageHeader
        actions={
          <Button
            onClick={() => {
              setDrawerOpen(true);
            }}
            size="sm"
            variant="secondary"
          >
            {GALLERY_COPY.opendrawer}
          </Button>
        }
        backLink={{ href: "/health", label: "Health" }}
        lead="Dev only"
        titleNode="Primitives"
      />

      <section aria-label="Badges" className="flex flex-wrap gap-2">
        {BADGE_VARIANTS.map((variant) => (
          <Badge key={variant} variant={variant}>
            {variant}
          </Badge>
        ))}
        <Badge size="eyebrow" variant="signal">
          {GALLERY_COPY.eyebrow}
        </Badge>
      </section>

      <MetricStrip
        ariaLabel="Metrics"
        items={[
          { id: "a", label: "Applied", value: "12", detail: "this week" },
          {
            id: "b",
            label: "Waiting",
            value: "3",
            unit: "jobs",
            badge: <Badge variant="need">{GALLERY_COPY.needsyou}</Badge>,
          },
          { id: "c", label: "Sent", value: "40%", progress: 40 },
        ]}
      />

      <section
        aria-label="Panel"
        className="rounded-xl border border-border bg-card shadow-sh"
      >
        <PanelHeader
          subtitle="Shared panel header"
          title="Panel"
          action={
            <Button size="sm" variant="outline">
              {GALLERY_COPY.action}
            </Button>
          }
        />
        <PanelList>
          <p className="py-3 text-sm">{GALLERY_COPY.firstrow}</p>
          <p className="py-3 text-sm">{GALLERY_COPY.secondrow}</p>
        </PanelList>
        <PanelEmpty
          action={
            <Button size="sm" variant="secondary">
              {GALLERY_COPY.start}
            </Button>
          }
          description="Nothing here yet."
          title="No items"
        />
      </section>

      <Tabs onValueChange={setTab} value={tab}>
        <TabsList ariaLabel="Gallery tabs">
          <TabsTrigger value="one">{GALLERY_COPY.one}</TabsTrigger>
          <TabsTrigger value="two">{GALLERY_COPY.two}</TabsTrigger>
        </TabsList>
        <TabsPanel value="one">
          <p className="text-sm">{GALLERY_COPY.tabonecontent}</p>
        </TabsPanel>
        <TabsPanel value="two">
          <p className="text-sm">{GALLERY_COPY.tabtwocontent}</p>
        </TabsPanel>
      </Tabs>

      <SegmentedControl
        ariaLabel="View"
        onValueChange={setSegment}
        value={segment}
      >
        <SegmentedControlItem value="list">
          {GALLERY_COPY.list}
        </SegmentedControlItem>
        <SegmentedControlItem value="board">
          {GALLERY_COPY.board}
        </SegmentedControlItem>
      </SegmentedControl>

      <SlideOverDrawer
        description="Gallery drawer"
        header={
          <p className="text-sm font-semibold">{GALLERY_COPY.drawerheader}</p>
        }
        onOpenChange={setDrawerOpen}
        open={drawerOpen}
        title="Drawer"
      >
        <p className="text-sm">{GALLERY_COPY.drawerbody}</p>
        <Button className="mt-3" size="sm" variant="outline">
          {GALLERY_COPY.drawerfocus}
        </Button>
      </SlideOverDrawer>
    </div>
  );
}
