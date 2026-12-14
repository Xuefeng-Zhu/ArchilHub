import React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../../lib/utils";

export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;

export function SelectTrigger({ children, className, ...props }) {
  return <SelectPrimitive.Trigger className={cn("flex h-8 min-w-0 items-center gap-2 rounded-md border bg-white px-3 font-medium hover:bg-muted [&>span]:truncate", className)} {...props}>
    {children}
    <SelectPrimitive.Icon asChild><ChevronDown className="text-secondary" /></SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>;
}

export function SelectContent({ children }) {
  return <SelectPrimitive.Portal>
    <SelectPrimitive.Content position="popper" sideOffset={4} collisionPadding={8}
      className="z-50 max-h-[var(--radix-select-content-available-height)] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border bg-white">
      <SelectPrimitive.Viewport className="p-1">{children}</SelectPrimitive.Viewport>
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>;
}

export function SelectItem({ children, ...props }) {
  return <SelectPrimitive.Item className="relative flex cursor-pointer items-center rounded-sm py-1.5 pr-8 pl-2 outline-none data-[highlighted]:bg-muted" {...props}>
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    <SelectPrimitive.ItemIndicator className="absolute right-2"><Check /></SelectPrimitive.ItemIndicator>
  </SelectPrimitive.Item>;
}
