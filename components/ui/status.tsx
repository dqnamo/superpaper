import { SpinnerGapIcon } from "@phosphor-icons/react/dist/ssr";
import { cn } from "@/helpers/classname-helper";

export function Badge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border border-grayscale-5 bg-grayscale-2 px-2 py-0.5 text-xs font-medium text-grayscale-11",
        className,
      )}
      {...props}
    />
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <SpinnerGapIcon
      aria-label="Loading"
      className={cn("animate-spin text-grayscale-9", className)}
      size={18}
    />
  );
}
