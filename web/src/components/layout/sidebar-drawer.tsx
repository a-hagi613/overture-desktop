import {
  Content,
  Description,
  Overlay,
  Portal,
  Root,
  Title,
} from "@radix-ui/react-dialog";

import { copy } from "../../lib/copy.ts";
import type { NavCounts } from "../../lib/nav-model.ts";
import { SidebarContent } from "./sidebar-content.tsx";

/**
 * The mobile sheet: the full sidebar slides in over the page on narrow windows. Closing it is the same as collapsing
 * the sidebar on a wide window.
 * @param props The open state and the navigation counts.
 * @param props.counts The Ready and Needs you counts.
 * @param props.onOpenChange Called when the sheet opens or closes.
 * @param props.onOpenSearch Opens the search dialog (the sheet closes first).
 * @param props.open Whether the sheet is open.
 * @returns The sheet.
 */
export function SidebarDrawer({
  counts,
  onOpenChange,
  onOpenSearch,
  open,
}: {
  counts: NavCounts;
  onOpenChange: (open: boolean) => void;
  onOpenSearch: () => void;
  open: boolean;
}) {
  const closeDrawer = () => {
    onOpenChange(false);
  };

  return (
    <Root onOpenChange={onOpenChange} open={open}>
      <Portal>
        <Overlay className="fixed inset-0 z-40 bg-scrim backdrop-blur-xs" />
        <Content className="fixed inset-y-0 left-0 z-50 w-64 border-r border-border bg-sidebar shadow-lift outline-none">
          <Title className="sr-only">{copy.nav.sidebarDrawerTitle}</Title>
          <Description className="sr-only">
            {copy.nav.sidebarDrawerDescription}
          </Description>
          <SidebarContent
            counts={counts}
            onCollapse={closeDrawer}
            onNavigate={closeDrawer}
            onOpenSearch={() => {
              closeDrawer();
              onOpenSearch();
            }}
          />
        </Content>
      </Portal>
    </Root>
  );
}
