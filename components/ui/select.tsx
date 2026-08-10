"use client";

import { Select as BaseSelect } from "@base-ui/react/select";
import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react";
import { cn } from "@/helpers/classname-helper";

function Trigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof BaseSelect.Trigger>) {
  return (
    <BaseSelect.Trigger
      className={cn(
        "flex h-8 min-w-32 cursor-pointer items-center justify-between gap-2 rounded-lg border border-grayscale-5 bg-grayscale-1 px-2.5 text-sm outline-none transition-[border-color,box-shadow] duration-150 hover:border-grayscale-7 focus-visible:ring-2 focus-visible:ring-accent-8 dark:bg-grayscale-2",
        className,
      )}
      {...props}
    >
      {children}
      <BaseSelect.Icon className="text-grayscale-9">
        <CaretDownIcon size={14} />
      </BaseSelect.Icon>
    </BaseSelect.Trigger>
  );
}

function Popup({
  className,
  ...props
}: React.ComponentProps<typeof BaseSelect.Popup>) {
  return (
    <BaseSelect.Popup
      className={cn(
        "z-50 min-w-[var(--anchor-width)] origin-[var(--transform-origin)] rounded-lg border border-grayscale-4 bg-grayscale-1 p-1 shadow-xl outline-none transition-[opacity,transform] duration-150 data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0 dark:bg-grayscale-2",
        className,
      )}
      {...props}
    />
  );
}

function Item({
  className,
  children,
  ...props
}: React.ComponentProps<typeof BaseSelect.Item>) {
  return (
    <BaseSelect.Item
      className={cn(
        "flex cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-grayscale-3",
        className,
      )}
      {...props}
    >
      {children}
      <BaseSelect.ItemIndicator className="text-accent-10">
        <CheckIcon size={14} weight="bold" />
      </BaseSelect.ItemIndicator>
    </BaseSelect.Item>
  );
}

export const Select = {
  Root: BaseSelect.Root,
  Value: BaseSelect.Value,
  Trigger,
  Portal: BaseSelect.Portal,
  Positioner: BaseSelect.Positioner,
  Popup,
  Item,
  ItemText: BaseSelect.ItemText,
};
