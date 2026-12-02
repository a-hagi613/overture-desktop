import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";

import { PageHeader } from "../../web/src/components/page-header.tsx";
import { Badge } from "../../web/src/components/ui/badge.tsx";
import { MetricStrip } from "../../web/src/components/ui/metric-strip.tsx";
import { PanelEmpty } from "../../web/src/components/ui/panel-empty.tsx";
import { PanelHeader } from "../../web/src/components/ui/panel-header.tsx";
import { SegmentedControl } from "../../web/src/components/ui/segmented-control.tsx";
import { SegmentedControlItem } from "../../web/src/components/ui/segmented-control-item.tsx";
import { TabsList } from "../../web/src/components/ui/tabs-list.tsx";
import { TabsPanel } from "../../web/src/components/ui/tabs-content.tsx";
import { TabsTrigger } from "../../web/src/components/ui/tabs-trigger.tsx";
import { Tabs } from "../../web/src/components/ui/tabs.tsx";

const actionLabel = "Start";
const countLabel = "3";
const readyLabel = "Ready";
const oneLabel = "One";
const twoLabel = "Two";
const firstPanel = "first";
const listLabel = "List";
const boardLabel = "Board";

/**
 * Server-rendered markup is enough for the attributes that matter: the accessible names, the pressed and
 * selected states, and the roles. Keyboard and focus behaviour is covered in the browser spec.
 */
describe("shared page primitives: markup and aria", () => {
  test("Badge renders its variant classes and an optional title", () => {
    const html = renderToStaticMarkup(
      <Badge title="Ready" variant="ok">
        {readyLabel}
      </Badge>,
    );

    expect(html).toContain("bg-ok-soft");
    expect(html).toContain('title="Ready"');
    expect(html).not.toContain("aria-hidden");
  });

  test("Badge with ariaHidden hides the decorative badge from assistive tech", () => {
    const html = renderToStaticMarkup(<Badge ariaHidden>{countLabel}</Badge>);

    expect(html).toContain('aria-hidden="true"');
  });

  test("MetricStrip is a labelled region with one cell per item", () => {
    const html = renderToStaticMarkup(
      <MetricStrip
        ariaLabel="Totals"
        items={[
          { id: "a", label: "Sent", value: "4" },
          { id: "b", label: "Waiting", value: "1", progress: 25 },
        ]}
      />,
    );

    expect(html).toContain('<section aria-label="Totals"');
    expect(html.match(/<p class="[^"]*font-sans text-kpi/gu)?.length).toBe(2);
    expect(html).toContain("width:25%");
  });

  test("PanelHeader names the panel through its heading id", () => {
    const html = renderToStaticMarkup(
      <PanelHeader title="Jobs" titleId="jobs-title" />,
    );

    expect(html).toContain(
      '<h2 class="font-sans text-panel-title font-semibold text-foreground" id="jobs-title">Jobs</h2>',
    );
  });

  test("PanelEmpty shows the title, the description and the action", () => {
    const html = renderToStaticMarkup(
      <PanelEmpty
        action={<button type="button">{actionLabel}</button>}
        description="Nothing yet"
        title="Empty"
      />,
    );

    expect(html).toContain("Empty");
    expect(html).toContain("Nothing yet");
    expect(html).toContain(actionLabel);
  });

  test("PageHeader renders one h1 and the back link when given", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <PageHeader
          backLink={{ href: "/health", label: "Health" }}
          titleNode="Health"
        />
      </MemoryRouter>,
    );

    expect(html.match(/<h1/gu)?.length).toBe(1);
    expect(html).toContain('href="/health"');
    expect(html).toContain("Health</a>");
  });

  test("Tabs mark the active trigger selected and the other unselected", () => {
    const html = renderToStaticMarkup(
      <Tabs onValueChange={() => undefined} value="one">
        <TabsList ariaLabel="Settings sections">
          <TabsTrigger value="one">{oneLabel}</TabsTrigger>
          <TabsTrigger value="two">{twoLabel}</TabsTrigger>
        </TabsList>
        <TabsPanel value="one">{firstPanel}</TabsPanel>
      </Tabs>,
    );

    expect(html).toContain('aria-label="Settings sections"');
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>One/u);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>Two/u);
  });

  test("SegmentedControl exposes pressed state and a roving tab stop", () => {
    const html = renderToStaticMarkup(
      <SegmentedControl
        ariaLabel="View"
        onValueChange={() => undefined}
        value="board"
      >
        <SegmentedControlItem value="list">{listLabel}</SegmentedControlItem>
        <SegmentedControlItem value="board">{boardLabel}</SegmentedControlItem>
      </SegmentedControl>,
    );

    expect(html).toContain('<fieldset aria-label="View"');
    expect(html).toMatch(/aria-pressed="true"[^>]*tabindex="0"[^>]*>Board/u);
    expect(html).toMatch(/aria-pressed="false"[^>]*tabindex="-1"[^>]*>List/u);
  });
});
