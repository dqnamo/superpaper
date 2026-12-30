import { SpinnerGapIcon } from "@phosphor-icons/react/dist/ssr";
import { cn } from "@/helpers/classname-helper";

export function Badge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full bg-grayscale-3 px-2 py-px text-xs font-medium text-grayscale-11",
        className,
      )}
      {...props}
    />
  );
}

const TONES = {
  blue: "bg-accent-3 text-accent-11",
  green: "bg-green-3 text-green-11",
  red: "bg-red-3 text-red-11",
} as const;

/** Colours for common statuses. Anything not listed is grey. */
const STATUS_TONES: Record<string, keyof typeof TONES> = Object.fromEntries(
  Object.entries({
    blue: "in progress, doing, active, drafting, editing, reading, running, interviewing, screening, in review, negotiating, proposal, contacted, follow up",
    green:
      "done, complete, completed, published, read, replicated, offer, hired, fixed, shipped, won, committed, confirmed",
    red: "blocked, rejected, lost, critical, passed, failed, cancelled, canceled",
  }).flatMap(([tone, names]) =>
    names.split(", ").map((name) => [name, tone as keyof typeof TONES]),
  ),
);

/** A status, coloured by what it says: "In progress" and "in_progress" alike. */
export function StatusBadge({ value }: { value: string }) {
  const tone =
    STATUS_TONES[
      value
        .toLowerCase()
        .replace(/[\s_-]+/g, " ")
        .trim()
    ];
  return (
    <Badge
      className={cn("max-w-full shrink align-middle", tone && TONES[tone])}
    >
      <span className="truncate">{value}</span>
    </Badge>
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
