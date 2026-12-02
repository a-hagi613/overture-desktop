import {
  Content,
  Description,
  Overlay,
  Portal,
  Root,
  Title,
} from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { Search } from "lucide-react";
import type { ReactNode } from "react";

/**
 * A command palette in a dialog: a search field over a list, as Overture draws it. Filtering is the caller's job.
 * @param props The dialog's labels, its open state and its search value.
 * @param props.children The groups and items.
 * @param props.description The hidden description for assistive tech.
 * @param props.onOpenChange Called when the dialog opens or closes.
 * @param props.onValueChange Called as the person types.
 * @param props.open Whether the dialog is open.
 * @param props.placeholder The field's placeholder.
 * @param props.title The hidden title for assistive tech.
 * @param props.value The field's current text.
 * @returns The dialog.
 */
export function CommandDialog({
  children,
  description,
  onOpenChange,
  onValueChange,
  open,
  placeholder,
  title,
  value,
}: {
  children: ReactNode;
  description: string;
  onOpenChange: (open: boolean) => void;
  onValueChange: (value: string) => void;
  open: boolean;
  placeholder: string;
  title: string;
  value: string;
}) {
  return (
    <Root onOpenChange={onOpenChange} open={open}>
      <Portal>
        <Overlay className="fixed inset-0 z-50 bg-scrim backdrop-blur-xs" />
        <Content className="fixed top-20 left-1/2 z-50 w-full max-w-xl -translate-x-1/2 px-4 outline-none">
          <Title className="sr-only">{title}</Title>
          <Description className="sr-only">{description}</Description>
          <Command
            className="overflow-hidden rounded-xl border border-input bg-card text-foreground shadow-lift"
            shouldFilter={false}
          >
            <div className="flex items-center gap-2.5 border-b border-border px-4">
              <Search
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-muted-foreground"
              />
              <Command.Input
                className="h-12 w-full bg-transparent text-sm font-medium text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-none"
                onValueChange={onValueChange}
                placeholder={placeholder}
                value={value}
              />
            </div>
            <Command.List className="max-h-96 overflow-y-auto p-2">
              {children}
            </Command.List>
            <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
              {value.trim() === "" ? null : description}
            </Command.Empty>
          </Command>
        </Content>
      </Portal>
    </Root>
  );
}
