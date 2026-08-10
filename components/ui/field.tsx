"use client";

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
      className={cn("text-sm font-medium text-grayscale-11", className)}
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
        "min-h-8 w-full rounded-lg border border-grayscale-5 bg-grayscale-1 px-2.5 text-sm text-grayscale-12 outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-grayscale-9 hover:border-grayscale-7 focus:border-accent-8 focus:ring-2 focus:ring-accent-4 dark:bg-grayscale-2",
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

export const Field = {
  Root,
  Label,
  Control,
  Description,
  Error: BaseField.Error,
};
