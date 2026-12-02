import { Toaster as SonnerToaster } from "sonner";

/**
 * The toast tray, in the card style of `DESIGN.md`.
 * @returns The toaster.
 */
export function Toaster() {
  return (
    <SonnerToaster
      closeButton
      position="bottom-right"
      toastOptions={{
        classNames: {
          toast:
            "!rounded-lg !border !border-border !bg-card !text-foreground !shadow-lift !font-sans",
          title: "!text-sm !font-semibold !text-foreground",
          description: "!text-xs !text-muted-foreground",
        },
      }}
    />
  );
}
