import { Field as BaseField } from "@base-ui/react/field";
import { cn } from "@/helpers/classname-helper";

function Root({
  className,
  ...props
}: React.ComponentProps<typeof BaseField.Root>) {
  return (
    <BaseField.Root
      className={cn("flex flex-col gap-1.5", className)}
      {...props}
    />
  );
}

function Label({
  className,
  ...props
}: React.ComponentProps<typeof BaseField.Label>) {
  return (
    <BaseField.Label
      className={cn("text-sm font-medium text-grayscale-12", className)}
      {...props}
    />
  );
}

function Control({
  className,
  ...props
}: React.ComponentProps<typeof BaseField.Control>) {
  return (
    <BaseField.Control
      className={cn(
        "min-h-9 w-full rounded-lg border border-grayscale-5 bg-white px-3 text-sm text-grayscale-12 outline-none transition-[background-color,border-color,box-shadow] duration-150 placeholder:text-grayscale-9 hover:border-grayscale-7 focus:border-accent-8 focus:ring-3 focus:ring-accent-3",
        className,
      )}
      {...props}
    />
  );
}

function Description({
  className,
  ...props
}: React.ComponentProps<typeof BaseField.Description>) {
  return (
    <BaseField.Description
      className={cn("text-xs text-grayscale-10", className)}
      {...props}
    />
  );
}

/**
 * An input that looks like plain text until it is hovered or focused, for
 * editing in a list or table.
 */
export const inlineControl =
  "min-h-8 rounded-md border-transparent bg-transparent px-2 hover:border-transparent hover:bg-grayscale-2 focus:border-accent-8 focus:bg-white";

export const Field = {
  Root,
  Label,
  Control,
  Description,
  Error: BaseField.Error,
};
