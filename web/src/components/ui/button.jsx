import React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import { cn } from "../../lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md border px-3 h-8 text-sm font-medium disabled:opacity-60 disabled:cursor-default",
  {
    variants: {
      variant: {
        default: "bg-primary border-primary text-white hover:bg-primary/90",
        outline: "bg-white hover:bg-muted text-foreground",
        ghost: "border-transparent hover:bg-muted text-secondary",
      },
    },
    defaultVariants: { variant: "outline" },
  },
);

export function Button({ className, variant, asChild, ...props }) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant }), className)} {...props} />;
}
