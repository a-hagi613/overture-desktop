import { cva } from "class-variance-authority";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-semibold transition duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        primary:
          "border border-foreground bg-foreground text-primary-ink hover:border-btn-hover hover:bg-btn-hover",
        secondary:
          "border border-input bg-card text-foreground hover:border-foreground/30 hover:bg-muted",
        outline:
          "border border-input bg-transparent text-foreground hover:bg-muted",
        ghost:
          "border border-transparent bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
        destructive:
          "border border-need bg-need text-primary-ink hover:border-need/85 hover:bg-need/85",
      },
      size: {
        xs: "min-h-8 px-3 text-xs max-md:min-h-11",
        sm: "min-h-9 px-3.5 text-xs max-md:min-h-11",
        default: "min-h-11 px-5 text-sm",
        lg: "min-h-12 px-6 text-base",
        icon: "h-10 w-10 p-0 max-md:h-11 max-md:w-11",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);
