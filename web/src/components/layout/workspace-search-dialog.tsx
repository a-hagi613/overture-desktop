import { Command } from "cmdk";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";

import { copy } from "../../lib/copy.ts";
import { useAllApplications } from "../../lib/review-queries.ts";
import {
  allDestinations,
  matchCards,
  matchDestinations,
} from "../../lib/workspace-search.ts";
import { CommandDialog } from "../ui/command-dialog.tsx";

const ITEM_CLASS =
  "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-foreground outline-none aria-selected:bg-muted data-[selected=true]:bg-muted";

const GROUP_HEADING_CLASS =
  "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-eyebrow [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-muted-foreground";

/**
 * The search dialog: Ctrl+K or Cmd+K opens it from anywhere in the app. With nothing typed it jumps to a page; with
 * text it finds the pages and the cards whose company or title matches.
 * @param props The open state and its setter.
 * @param props.onOpenChange Called when the dialog opens or closes.
 * @param props.open Whether the dialog is open.
 * @returns The dialog.
 */
export function WorkspaceSearchDialog({
  onOpenChange,
  open,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  const navigate = useNavigate();
  const applications = useAllApplications();
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };

    globalThis.addEventListener("keydown", onKeyDown);

    return () => {
      globalThis.removeEventListener("keydown", onKeyDown);
    };
  }, [onOpenChange, open]);

  const go = (to: string) => {
    onOpenChange(false);
    setQuery("");
    void navigate(to);
  };

  const trimmed = query.trim();
  const pages = trimmed === "" ? allDestinations() : matchDestinations(trimmed);
  const cards = matchCards(trimmed, applications.data ?? []);

  return (
    <CommandDialog
      description={copy.shell.searchEmpty}
      onOpenChange={(next) => {
        onOpenChange(next);

        if (!next) {
          setQuery("");
        }
      }}
      onValueChange={setQuery}
      open={open}
      placeholder={copy.shell.searchPlaceholder}
      title={copy.shell.searchLabel}
      value={query}
    >
      {pages.length === 0 ? null : (
        <Command.Group
          className={GROUP_HEADING_CLASS}
          heading={
            trimmed === "" ? copy.shell.searchQuickJump : copy.shell.searchPages
          }
        >
          {pages.map((destination) => (
            <Command.Item
              className={ITEM_CLASS}
              key={destination.to}
              onSelect={() => {
                go(destination.to);
              }}
              value={destination.label}
            >
              <span className="font-medium">{destination.label}</span>
            </Command.Item>
          ))}
        </Command.Group>
      )}
      {cards.length === 0 ? null : (
        <Command.Group
          className={GROUP_HEADING_CLASS}
          heading={copy.shell.searchCards}
        >
          {cards.map((card) => (
            <Command.Item
              className={ITEM_CLASS}
              key={card.id}
              onSelect={() => {
                go(`/applications/${card.id}`);
              }}
              value={`${card.company} ${card.title}`}
            >
              <span className="min-w-0 flex-1 truncate font-medium">
                {card.company}
              </span>
              <span className="truncate text-muted-foreground">
                {card.title}
              </span>
            </Command.Item>
          ))}
        </Command.Group>
      )}
    </CommandDialog>
  );
}
