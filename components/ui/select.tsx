import { Select as BaseSelect } from "@base-ui/react/select";
import { CheckIcon } from "@phosphor-icons/react";
import { ChevronDownIcon } from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import { cn } from "@/helpers/classname-helper";

function Trigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof BaseSelect.Trigger>) {
  return (
    <BaseSelect.Trigger
      className={cn(
        "flex h-9 min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg border border-grayscale-5 bg-white px-3 text-left text-sm outline-none transition-[background-color,border-color] duration-150 hover:border-grayscale-7 focus-visible:ring-2 focus-visible:ring-accent-8 [&>span:first-child]:truncate",
        className,
      )}
      {...props}
    >
      {children}
      <BaseSelect.Icon className="shrink-0 text-grayscale-9">
        <PikaIcon icon={ChevronDownIcon} size={14} />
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
        "z-50 min-w-[var(--anchor-width)] origin-[var(--transform-origin)] max-h-[var(--available-height)] overflow-y-auto rounded-xl border border-grayscale-4 bg-white p-1 shadow-lg outline-none transition-[opacity,transform] duration-150 data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0",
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
        "flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-sm outline-none data-[highlighted]:bg-grayscale-2",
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

/** A trigger that looks like plain text until hovered, to match inlineControl. */
export const inlineTrigger =
  "h-8 rounded-md border-transparent bg-transparent px-2 hover:border-transparent hover:bg-grayscale-2";

/** A select over plain strings, each shown as it is. */
export function StringSelect<Value extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: Value;
  options: readonly Value[];
  onChange: (value: Value) => void;
  className?: string;
}) {
  return (
    <BaseSelect.Root
      value={value}
      onValueChange={(next) => next !== null && onChange(next as Value)}
    >
      <Trigger aria-label={label} className={className}>
        <BaseSelect.Value />
      </Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={6} className="z-50">
          <Popup>
            {options.map((option) => (
              <Item key={option} value={option}>
                <BaseSelect.ItemText>{option}</BaseSelect.ItemText>
              </Item>
            ))}
          </Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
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
