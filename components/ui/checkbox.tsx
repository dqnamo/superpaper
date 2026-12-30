import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { CheckIcon } from "@phosphor-icons/react";
import { cn } from "@/helpers/classname-helper";

export function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof BaseCheckbox.Root>) {
  return (
    <BaseCheckbox.Root
      className={cn(
        "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[5px] border border-grayscale-6 bg-white outline-none transition-colors duration-150 hover:border-grayscale-8 focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-1 data-[checked]:border-accent-9 data-[checked]:bg-accent-9",
        className,
      )}
      {...props}
    >
      <BaseCheckbox.Indicator className="text-white">
        <CheckIcon size={11} weight="bold" />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
}
