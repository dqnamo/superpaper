import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react";
import {
  BotIcon,
  CodeIcon,
  DeleteDustbin01Icon,
  KeyLeftIcon,
  PencilEditIcon,
  PlusIcon,
  UserIcon,
} from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import { useCallback, useEffect, useState } from "react";
import { cn } from "@/helpers/classname-helper";
import {
  describeChange,
  fetchHistory,
  rowLabel,
  UndoConflict,
  undoChange,
} from "@/lib/history/client";
import {
  actorLabel,
  type ChangeSummary,
  HISTORY_RETENTION_DAYS,
} from "@/lib/history/spec";
import { Button } from "./ui/button";
import { AlertDialog } from "./ui/dialog";
import { ErrorNote, Page } from "./ui/page";
import { pill } from "./ui/pill";
import { Badge, Spinner } from "./ui/status";

type Filter = "all" | "deleted";

function ChangeIcon({ change }: { change: ChangeSummary }) {
  const { counts } = change;
  const [icon, tone] =
    change.kind === "undo"
      ? [undefined, "bg-accent-3 text-accent-11"]
      : change.kind === "schema"
        ? [CodeIcon, "bg-grayscale-2 text-grayscale-11"]
        : counts.deleted
          ? [DeleteDustbin01Icon, "bg-red-3 text-red-11"]
          : counts.created
            ? [PlusIcon, "bg-green-3 text-green-11"]
            : [PencilEditIcon, "bg-grayscale-2 text-grayscale-11"];
  return (
    <div
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full",
        tone,
      )}
    >
      {icon ? (
        <PikaIcon icon={icon} size={15} />
      ) : (
        <ArrowCounterClockwiseIcon size={15} />
      )}
    </div>
  );
}

function ActorIcon({ change }: { change: ChangeSummary }) {
  const icon =
    change.by.type === "user"
      ? UserIcon
      : change.by.type === "api_key"
        ? KeyLeftIcon
        : BotIcon;
  return <PikaIcon icon={icon} size={12} className="shrink-0" />;
}

function dayLabel(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function recordNames(change: ChangeSummary) {
  const names = (change.rows ?? [])
    .map(rowLabel)
    .filter((name): name is string => Boolean(name));
  const total =
    change.counts.created + change.counts.updated + change.counts.deleted;
  if (names.length === 0) return "";
  const shown = names.slice(0, 3).map((name) => `“${name}”`);
  const more = total - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ");
}

function ChangeItem({
  change,
  busy,
  onUndo,
}: {
  change: ChangeSummary;
  busy: boolean;
  onUndo: () => void;
}) {
  const undone = change.undoneBy !== null;
  const names = recordNames(change);
  return (
    <li className="flex items-start gap-3 py-3.5">
      <ChangeIcon change={change} />
      <div className={cn("min-w-0 flex-1", undone && "opacity-55")}>
        <p className="text-sm font-medium text-grayscale-12">
          {describeChange(change)}
        </p>
        {names && (
          <p className="mt-0.5 truncate text-sm text-grayscale-11">{names}</p>
        )}
        <p className="mt-1 flex items-center gap-1.5 text-xs text-grayscale-9">
          <ActorIcon change={change} />
          <span className="truncate">{actorLabel(change.by)}</span>
          {change.via === "mcp" && <span>· via MCP</span>}
          <span>· {timeLabel(change.at)}</span>
          <span>· #{change.change}</span>
        </p>
      </div>
      <div className="shrink-0 self-center">
        {undone ? (
          <Badge>Undone</Badge>
        ) : change.kind === "schema" ? null : (
          <Button className="h-7 px-3 text-xs" disabled={busy} onClick={onUndo}>
            {busy ? (
              <Spinner className="size-3.5" />
            ) : (
              <ArrowCounterClockwiseIcon size={13} />
            )}
            {change.kind === "undo" ? "Redo" : "Undo"}
          </Button>
        )}
      </div>
    </li>
  );
}

/**
 * Every change to the workspace from the last 30 days, by the person, their
 * agents and apps, newest first, each with an Undo button. "Deleted" is
 * the trash: only changes that deleted records.
 */
export function HistoryPage({ token }: { token: string }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [changes, setChanges] = useState<ChangeSummary[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number>();
  const [conflict, setConflict] = useState<{
    change: number;
    message: string;
  }>();

  const load = useCallback(
    async (before?: number | null) => {
      setLoading(true);
      try {
        const page = await fetchHistory(token, {
          before,
          deleted: filter === "deleted",
        });
        setChanges((current) =>
          before ? [...current, ...page.changes] : page.changes,
        );
        setNext(page.next);
        setError("");
      } catch (caught) {
        setError(
          caught instanceof Error ? caught.message : "Could not load history.",
        );
      } finally {
        setLoading(false);
      }
    },
    [token, filter],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function undo(change: number, force = false) {
    setBusy(change);
    setError("");
    try {
      await undoChange(token, change, force);
      setConflict(undefined);
      await load();
    } catch (caught) {
      if (caught instanceof UndoConflict) {
        setConflict({ change, message: caught.message });
      } else {
        setError(caught instanceof Error ? caught.message : "Undo failed.");
      }
    } finally {
      setBusy(undefined);
    }
  }

  const groups: { day: string; changes: ChangeSummary[] }[] = [];
  for (const change of changes) {
    const day = dayLabel(change.at);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.changes.push(change);
    else groups.push({ day, changes: [change] });
  }

  return (
    <Page
      title="History"
      intro={`Every change from the last ${HISTORY_RETENTION_DAYS} days, by you, your agents and apps. Undo any of them.`}
    >
      <div role="tablist" aria-label="Show" className="mt-6 -ml-3 flex gap-0.5">
        {(
          [
            ["all", "All changes"],
            ["deleted", "Deleted"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={filter === value}
            onClick={() => setFilter(value)}
            className={cn(
              filter === value ? pill.light : pill.quiet,
              "h-8 px-3",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <ErrorNote className="mt-4">{error}</ErrorNote>}

      {loading && changes.length === 0 ? (
        <div className="grid min-h-48 place-items-center">
          <Spinner className="size-5" />
        </div>
      ) : changes.length === 0 ? (
        <div className="mt-6 border-t py-16 text-center">
          <p className="text-sm font-medium">
            {filter === "deleted" ? "Nothing deleted" : "No changes yet"}
          </p>
          <p className="mt-1 text-sm text-grayscale-10">
            {filter === "deleted"
              ? `Deleted records show up here for ${HISTORY_RETENTION_DAYS} days.`
              : "Changes you, your agents and apps make will show up here."}
          </p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.day} className="mt-8">
            <h2 className="border-b pb-2 font-mono text-[11px] text-grayscale-9">
              {group.day}
            </h2>
            <ul className="divide-y">
              {group.changes.map((change) => (
                <ChangeItem
                  key={change.change}
                  change={change}
                  busy={busy === change.change}
                  onUndo={() => undo(change.change)}
                />
              ))}
            </ul>
          </section>
        ))
      )}

      {next && (
        <div className="mt-4 flex justify-center">
          <Button disabled={loading} onClick={() => load(next)}>
            {loading ? <Spinner className="size-4" /> : null}
            Show older
          </Button>
        </div>
      )}

      <AlertDialog.Root
        open={Boolean(conflict)}
        onOpenChange={(open) => {
          if (!open) setConflict(undefined);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Backdrop />
          <AlertDialog.Popup>
            <div className="p-5">
              <AlertDialog.Title>Changed since</AlertDialog.Title>
              <AlertDialog.Description className="mt-2">
                Some of these records were edited after this change. Undoing it
                anyway puts them back as they were before it, and the later
                edits are lost. You can undo that too.
              </AlertDialog.Description>
            </div>
            <AlertDialog.Actions>
              <AlertDialog.Close render={<Button variant="quiet" />}>
                Cancel
              </AlertDialog.Close>
              <Button
                variant="danger"
                disabled={busy !== undefined}
                onClick={() => conflict && undo(conflict.change, true)}
              >
                Undo anyway
              </Button>
            </AlertDialog.Actions>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </Page>
  );
}
