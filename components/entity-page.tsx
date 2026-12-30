import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  DatabaseIcon,
  DeleteDustbin01Icon,
  PencilEditIcon,
  PlusIcon,
  SearchIcon,
} from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useLocation } from "react-router";
import type { DataClient } from "@/lib/data/client";
import { newId as id } from "@/lib/data/ids";
import { combineClauses } from "@/lib/schema/filters";
import type {
  EntitySpec,
  FieldSpec,
  LinkSpec,
  SchemaSpec,
} from "@/lib/schema/spec";
import { Button, ButtonLink, IconButton } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { AlertDialog, Dialog } from "./ui/dialog";
import { Field } from "./ui/field";
import { ErrorNote } from "./ui/page";
import { Select, StringSelect } from "./ui/select";
import { Spinner, StatusBadge } from "./ui/status";
import { Table } from "./ui/table";

type RecordValue = { id: string; [key: string]: unknown };

function recordTarget(recordId: string): string {
  return `record-${recordId}`;
}

/** The record named by the URL's #record-… fragment, if any. */
function useHighlightedRecordId(): string | undefined {
  const rawHash = useLocation().hash.slice(1);
  let hash = rawHash;
  try {
    hash = decodeURIComponent(rawHash);
  } catch {
    // Leave malformed, manually entered fragments untouched.
  }
  return hash.startsWith("record-") ? hash.slice(7) : undefined;
}

const TITLES = ["title", "name", "label", "subject"];
const BOOKKEEPING = ["createdAt", "updatedAt"];

/** The field that says what a record is, such as its title or name. */
function titleField(entity: EntitySpec): FieldSpec | undefined {
  const strings = entity.fields.filter((field) => field.type === "string");
  return (
    strings.find((field) => TITLES.includes(field.name)) ??
    strings.find((field) => !field.optional && field.name !== "status") ??
    strings[0]
  );
}

/**
 * The fields in reading order, as a schema lists them alphabetically: the
 * title, the status, the rest, then dates.
 */
function orderFields(entity: EntitySpec): FieldSpec[] {
  const title = titleField(entity);
  const rank = (field: FieldSpec) =>
    field === title
      ? 0
      : field.name === "status"
        ? 1
        : BOOKKEEPING.includes(field.name)
          ? 4
          : field.type === "date"
            ? 3
            : 2;
  return [...entity.fields].sort((a, b) => rank(a) - rank(b));
}

/** Short enough for a table cell; the full date is in the cell's title. */
function shortDate(value: unknown): string {
  const date = new Date(value as string | number | Date);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(
    undefined,
    date.getFullYear() === new Date().getFullYear()
      ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
      : { dateStyle: "medium" },
  ).format(date);
}

/** A field's value in the table: the title stands out. */
function FieldValue({
  value,
  field,
  title,
}: {
  value: unknown;
  field: FieldSpec;
  title: boolean;
}) {
  const text = displayValue(value, field);
  if (text === "—") return <span className="text-grayscale-8">—</span>;
  if (field.name === "status" && field.type === "string")
    return <StatusBadge value={text} />;
  if (field.type === "json")
    return <span className="font-mono text-xs">{text}</span>;
  if (field.type === "date") return shortDate(value);
  if (title) return <span className="text-grayscale-12">{text}</span>;
  return text;
}

function displayValue(value: unknown, field: FieldSpec): string {
  if (value === undefined || value === null || value === "") return "—";
  if (field.type === "date") {
    const date = new Date(value as string | number | Date);
    return Number.isNaN(date.getTime())
      ? String(value)
      : new Intl.DateTimeFormat(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(date);
  }
  if (field.type === "boolean") return value ? "Yes" : "No";
  if (field.type === "json") return JSON.stringify(value);
  return String(value);
}

export function EntityPage({
  entity,
  schema,
  dataClient,
  onUndoDelete,
}: {
  /** Brings back a record deleted here; shows an Undo toast when set. */
  onUndoDelete?: (recordId: string) => Promise<unknown>;
  entity: EntitySpec;
  schema: SchemaSpec;
  dataClient: DataClient;
}) {
  const [mutationError, setMutationError] = useState("");
  const [deleted, setDeleted] = useState<{ id: string; at: number }>();
  const [restoring, setRestoring] = useState(false);
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState<{
    field: string;
    direction: "asc" | "desc";
  }>();
  const [filterField, setFilterField] = useState(
    orderFields(entity).find((field) => field.indexed)?.name ?? "",
  );
  const [filterValue, setFilterValue] = useState("");
  const [editing, setEditing] = useState<RecordValue | null | undefined>();
  const [deleting, setDeleting] = useState<RecordValue>();
  const highlightedRecordId = useHighlightedRecordId();
  const centeredRecordId = useRef<string | null>(null);
  const relations = useMemo(
    () => relationInfo(schema, entity.name),
    [entity.name, schema],
  );
  const pageSize = 50;
  const fields = useMemo(() => orderFields(entity), [entity]);
  const title = titleField(entity);
  const filterable = fields.filter((field) => field.indexed);
  // Relations come before the dates, which matter least.
  const dates = fields.filter((field) => field.type === "date");
  const content = fields.filter((field) => field.type !== "date");
  const query = useMemo(() => {
    const relationQueries = Object.fromEntries(
      relations.map((relation) => [relation.label, {}]),
    );
    if (highlightedRecordId) {
      return {
        [entity.name]: {
          $: { limit: 1, offset: 0, where: { id: highlightedRecordId } },
          ...relationQueries,
        },
      };
    }
    const options: Record<string, unknown> = { limit: pageSize, offset };
    if (sort) options.order = { [sort.field]: sort.direction };
    const clauses: Record<string, unknown>[] = [];
    if (filterField && filterValue) {
      const field = entity.fields.find((item) => item.name === filterField);
      let value: unknown = filterValue;
      if (field?.type === "number") value = Number(filterValue);
      if (field?.type === "boolean") value = filterValue === "true";
      if (field?.type === "date") {
        // The whole of that day, where the person is.
        const start = new Date(`${filterValue}T00:00`);
        const end = new Date(start);
        end.setDate(end.getDate() + 1);
        value = { $gte: start.toISOString(), $lt: end.toISOString() };
      }
      clauses.push({
        [filterField]:
          field?.type === "string" ? { $ilike: `%${filterValue}%` } : value,
      });
    }
    const where = combineClauses(clauses);
    if (where) options.where = where;
    return {
      [entity.name]: {
        ...relationQueries,
        $: options,
      },
    };
  }, [
    entity,
    filterField,
    filterValue,
    highlightedRecordId,
    offset,
    relations,
    sort,
  ]);
  const result = dataClient.useQuery(query);
  const records =
    ((result.data as Record<string, RecordValue[]> | undefined)?.[
      entity.name
    ] as RecordValue[] | undefined) ?? [];
  const error = mutationError || result.error?.message;

  useEffect(() => {
    if (
      !highlightedRecordId ||
      centeredRecordId.current === highlightedRecordId ||
      !records.some((record) => record.id === highlightedRecordId)
    )
      return;
    document
      .getElementById(recordTarget(highlightedRecordId))
      ?.scrollIntoView({ behavior: "auto", block: "center" });
    centeredRecordId.current = highlightedRecordId;
  }, [highlightedRecordId, records]);

  const filterType = entity.fields.find(
    (field) => field.name === filterField,
  )?.type;

  /** A click anywhere on a row edits it, unless it was on a link or button. */
  function clickRow(event: React.MouseEvent, record: RecordValue) {
    if ((event.target as Element).closest("a, button")) return;
    if (window.getSelection()?.toString()) return;
    setEditing(record);
  }

  async function remove() {
    if (!deleting) return;
    try {
      setMutationError("");
      await dataClient.transact(
        dataClient.tx[entity.name][deleting.id].delete(),
      );
      setDeleting(undefined);
      if (onUndoDelete) setDeleted({ id: deleting.id, at: Date.now() });
    } catch (caught) {
      setMutationError(
        caught instanceof Error ? caught.message : "Could not delete record.",
      );
    }
  }

  async function undoDelete() {
    if (!deleted || !onUndoDelete) return;
    setRestoring(true);
    try {
      await onUndoDelete(deleted.id);
      setDeleted(undefined);
    } catch (caught) {
      setMutationError(
        caught instanceof Error ? caught.message : "Could not undo the delete.",
      );
      setDeleted(undefined);
    } finally {
      setRestoring(false);
    }
  }

  // The toast goes after a few seconds; History keeps the undo for 30 days.
  useEffect(() => {
    if (!deleted || restoring) return;
    const timer = setTimeout(() => setDeleted(undefined), 6000);
    return () => clearTimeout(timer);
  }, [deleted, restoring]);

  const fieldHead = (field: FieldSpec) => {
    const sorted = sort?.field === field.name ? sort.direction : undefined;
    return (
      <Table.Head
        key={field.name}
        aria-sort={sorted && (sorted === "asc" ? "ascending" : "descending")}
      >
        {field.indexed ? (
          <button
            type="button"
            className="group/sort inline-flex cursor-pointer items-center gap-1 rounded-sm outline-none transition-colors duration-150 hover:text-grayscale-12 focus-visible:ring-2 focus-visible:ring-accent-8"
            onClick={() =>
              setSort({
                field: field.name,
                direction: sorted === "asc" ? "desc" : "asc",
              })
            }
          >
            {field.name}
            <PikaIcon
              icon={sorted === "desc" ? ArrowDownIcon : ArrowUpIcon}
              size={11}
              className={
                sorted
                  ? "text-accent-11"
                  : "opacity-0 group-hover/sort:opacity-100 group-focus-visible/sort:opacity-100"
              }
            />
          </button>
        ) : (
          field.name
        )}
      </Table.Head>
    );
  };
  const fieldCell = (record: RecordValue) => (field: FieldSpec) => (
    <Table.Cell
      key={field.name}
      title={displayValue(record[field.name], field)}
    >
      <FieldValue
        value={record[field.name]}
        field={field}
        title={field === title}
      />
    </Table.Cell>
  );

  const allHref = `/entities/${encodeURIComponent(entity.name)}`;
  const paged = offset > 0 || records.length === pageSize;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-3 border-b px-5 py-3 md:h-16 md:flex-nowrap md:px-6 md:py-0">
        <h1 className="min-w-0 flex-1 truncate text-base font-medium capitalize tracking-[-0.01em]">
          {entity.name}
        </h1>
        {highlightedRecordId ? (
          <>
            <span className="text-sm text-grayscale-10">
              Viewing linked record
            </span>
            <ButtonLink href={allHref}>Show all</ButtonLink>
          </>
        ) : (
          <>
            {(filterValue || sort) && (
              <Button
                variant="quiet"
                onClick={() => {
                  setFilterValue("");
                  setSort(undefined);
                  setOffset(0);
                }}
              >
                Clear
              </Button>
            )}
            {filterable.length > 0 && (
              <div className="flex h-8 items-center rounded-full bg-grayscale-2 transition-shadow duration-150 focus-within:ring-2 focus-within:ring-accent-8 max-md:order-last max-md:w-full">
                <PikaIcon
                  icon={SearchIcon}
                  size={14}
                  className="ml-3 shrink-0 text-grayscale-9"
                />
                <input
                  aria-label="Filter records"
                  type={
                    filterType === "date" || filterType === "number"
                      ? filterType
                      : "text"
                  }
                  value={filterValue}
                  onChange={(event) => {
                    setFilterValue(event.target.value);
                    setOffset(0);
                  }}
                  placeholder="Filter…"
                  className="h-full min-w-0 flex-1 bg-transparent px-2 text-sm outline-none placeholder:text-grayscale-9 md:w-36"
                />
                <StringSelect
                  label="Filter by"
                  value={filterField}
                  options={filterable.map((field) => field.name)}
                  onChange={(field) => {
                    setFilterField(field);
                    setFilterValue("");
                    setOffset(0);
                  }}
                  className="h-full rounded-full border-transparent bg-transparent pr-3 pl-2 font-mono text-xs text-grayscale-10 hover:border-transparent hover:text-grayscale-12"
                />
              </div>
            )}
          </>
        )}
        <Button onClick={() => setEditing(null)}>
          <PikaIcon icon={PlusIcon} size={14} />
          New record
        </Button>
      </div>
      {error && <ErrorNote className="mx-5 mt-5 md:mx-6">{error}</ErrorNote>}
      <div className="min-h-0 flex-1 overflow-auto">
        {records.length === 0 && result.isLoading ? (
          <div className="grid h-72 place-items-center">
            <Spinner />
          </div>
        ) : records.length === 0 ? (
          <div className="grid min-h-72 place-items-center p-6 text-center md:h-4/5">
            <div className="flex flex-col items-center">
              <PikaIcon
                icon={DatabaseIcon}
                size={20}
                className="text-grayscale-9"
              />
              <h2 className="mt-3 text-sm font-medium">
                {highlightedRecordId
                  ? "Linked record not found"
                  : `No ${entity.name} yet`}
              </h2>
              <p className="mt-1 text-sm text-grayscale-10">
                {highlightedRecordId
                  ? "It may have been deleted or the relationship may have changed."
                  : filterValue
                    ? "Nothing matches the filter."
                    : "Create the first record here, or ask an agent to."}
              </p>
              {highlightedRecordId ? (
                <ButtonLink className="mt-4" href={allHref}>
                  Show all
                </ButtonLink>
              ) : (
                <Button className="mt-4" onClick={() => setEditing(null)}>
                  <PikaIcon icon={PlusIcon} size={14} />
                  New record
                </Button>
              )}
            </div>
          </div>
        ) : (
          <Table.Root>
            <Table.Header>
              <tr>
                <Table.Head className="w-24">id</Table.Head>
                {content.map(fieldHead)}
                {relations.map((relation) => (
                  <Table.Head key={`${relation.link.name}:${relation.label}`}>
                    {relation.label}
                  </Table.Head>
                ))}
                {dates.map(fieldHead)}
                <Table.Head className="w-20">
                  <span className="sr-only">Actions</span>
                </Table.Head>
              </tr>
            </Table.Header>
            <Table.Body>
              {records.map((record) => (
                <tr
                  id={recordTarget(record.id)}
                  key={record.id}
                  data-highlighted={
                    record.id === highlightedRecordId ? "true" : undefined
                  }
                  onClick={(event) => clickRow(event, record)}
                  className="group cursor-pointer scroll-mt-12 transition-colors duration-150 hover:bg-grayscale-2 data-[highlighted=true]:bg-accent-2 data-[highlighted=true]:shadow-[inset_3px_0_0_var(--accent-9)]"
                >
                  <Table.Cell
                    title={record.id}
                    className="font-mono text-[11px] text-grayscale-9"
                  >
                    {record.id.slice(0, 8)}
                  </Table.Cell>
                  {content.map(fieldCell(record))}
                  {relations.map((relation) => {
                    const targetEntity = schema.entities.find(
                      (item) => item.name === relation.target,
                    );
                    const linkedRecords = relationRecords(
                      record[relation.label],
                    );
                    return (
                      <Table.Cell
                        key={`${relation.link.name}:${relation.label}`}
                        title={displayRelation(
                          record[relation.label],
                          targetEntity,
                        )}
                      >
                        {linkedRecords.length === 0 ? (
                          <span className="text-grayscale-8">—</span>
                        ) : (
                          <div className="flex gap-1 overflow-hidden">
                            {linkedRecords.map((linkedRecord) => (
                              <Link
                                key={linkedRecord.id}
                                to={`/entities/${encodeURIComponent(relation.target)}#${recordTarget(linkedRecord.id)}`}
                                className="max-w-48 shrink-0 truncate rounded-md bg-grayscale-3 px-1.5 py-px text-xs leading-[18px] text-grayscale-11 outline-none transition-colors duration-150 hover:bg-accent-3 hover:text-accent-11 focus-visible:bg-accent-3 focus-visible:text-accent-11"
                              >
                                {targetEntity
                                  ? targetLabel(linkedRecord, targetEntity)
                                  : linkedRecord.id.slice(0, 8)}
                              </Link>
                            ))}
                          </div>
                        )}
                      </Table.Cell>
                    );
                  })}
                  {dates.map(fieldCell(record))}
                  <Table.Cell className="right-0 px-2 group-focus-within:bg-grayscale-2 group-hover:bg-grayscale-2 [@media(hover:hover)]:sticky">
                    <div className="flex justify-end opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                      <IconButton
                        aria-label={`Edit ${record.id}`}
                        onClick={() => setEditing(record)}
                      >
                        <PikaIcon icon={PencilEditIcon} size={14} />
                      </IconButton>
                      <IconButton
                        aria-label={`Delete ${record.id}`}
                        className="hover:bg-red-3 hover:text-red-11"
                        onClick={() => setDeleting(record)}
                      >
                        <PikaIcon icon={DeleteDustbin01Icon} size={14} />
                      </IconButton>
                    </div>
                  </Table.Cell>
                </tr>
              ))}
            </Table.Body>
          </Table.Root>
        )}
      </div>
      {!highlightedRecordId && (records.length > 0 || offset > 0) && (
        <div className="flex h-11 shrink-0 items-center justify-between border-t px-5 font-mono text-[11px] text-grayscale-9 md:px-6">
          <span>
            {paged
              ? records.length > 0
                ? `${offset + 1}–${offset + records.length}`
                : "No more records"
              : `${records.length} ${records.length === 1 ? "record" : "records"}`}
          </span>
          {paged && (
            <div className="flex gap-0.5">
              <IconButton
                disabled={offset === 0}
                aria-label="Previous page"
                onClick={() => setOffset(Math.max(0, offset - pageSize))}
              >
                <PikaIcon icon={ArrowLeftIcon} size={14} />
              </IconButton>
              <IconButton
                disabled={records.length < pageSize}
                aria-label="Next page"
                onClick={() => setOffset(offset + pageSize)}
              >
                <PikaIcon icon={ArrowRightIcon} size={14} />
              </IconButton>
            </div>
          )}
        </div>
      )}
      {editing !== undefined && (
        <RecordDialog
          open
          entity={entity}
          schema={schema}
          record={editing}
          dataClient={dataClient}
          onClose={() => setEditing(undefined)}
          onSaved={() => setEditing(undefined)}
        />
      )}
      <AlertDialog.Root
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Backdrop />
          <AlertDialog.Popup>
            <div className="p-5">
              <AlertDialog.Title>Delete this record?</AlertDialog.Title>
              <AlertDialog.Description className="mt-2">
                This removes the record and its relationships. You can undo it
                from History for 30 days.
              </AlertDialog.Description>
            </div>
            <AlertDialog.Actions>
              <AlertDialog.Close render={<Button variant="quiet" />}>
                Cancel
              </AlertDialog.Close>
              <Button variant="danger" onClick={remove}>
                Delete record
              </Button>
            </AlertDialog.Actions>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
      {deleted && (
        <div
          key={deleted.at}
          role="status"
          className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-grayscale-4 bg-white py-1.5 pl-4 pr-1.5 text-sm shadow-lg animate-[toast-in_180ms_ease-out] motion-reduce:animate-none"
        >
          <span>Record deleted</span>
          <Button
            className="h-7 px-3"
            onClick={undoDelete}
            disabled={restoring}
          >
            <ArrowCounterClockwiseIcon size={13} />
            {restoring ? "Restoring…" : "Undo"}
          </Button>
        </div>
      )}
    </div>
  );
}

function relationInfo(
  schema: SchemaSpec,
  entityName: string,
): { link: LinkSpec; label: string; target: string; has: "one" | "many" }[] {
  return schema.links.flatMap((link) => {
    if (link.forward.entity === entityName)
      return [
        {
          link,
          label: link.forward.label,
          target: link.reverse.entity,
          has: link.forward.has,
        },
      ];
    if (link.reverse.entity === entityName)
      return [
        {
          link,
          label: link.reverse.label,
          target: link.forward.entity,
          has: link.reverse.has,
        },
      ];
    return [];
  });
}

function dateInput(value: unknown): string {
  if (!value) return "";
  const date = new Date(value as string | number | Date);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function targetLabel(record: RecordValue, entity: EntitySpec): string {
  const field = titleField(entity);
  const label = field && record[field.name];
  return label ? String(label) : record.id.slice(0, 8);
}

function relationRecords(value: unknown): RecordValue[] {
  if (Array.isArray(value)) return value as RecordValue[];
  return value && typeof value === "object" ? [value as RecordValue] : [];
}

function displayRelation(value: unknown, entity?: EntitySpec): string {
  const records = relationRecords(value);
  if (records.length === 0) return "—";
  return records
    .map((record) => {
      const linkedRecord = record as RecordValue;
      return entity
        ? targetLabel(linkedRecord, entity)
        : linkedRecord.id.slice(0, 8);
    })
    .join(", ");
}

function RecordDialog({
  open,
  entity,
  schema,
  record,
  dataClient,
  onClose,
  onSaved,
}: {
  open: boolean;
  entity: EntitySpec;
  schema: SchemaSpec;
  record: RecordValue | null;
  dataClient: DataClient;
  onClose: () => void;
  onSaved: () => void;
}) {
  const now = new Date();
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    Object.fromEntries(
      entity.fields.map((field) => {
        const existing = record?.[field.name];
        if (field.type === "date") {
          const automatic =
            !record &&
            (field.name === "createdAt" || field.name === "updatedAt")
              ? now
              : existing;
          return [field.name, dateInput(automatic)];
        }
        if (field.type === "boolean") return [field.name, existing ?? false];
        if (field.type === "json")
          return [
            field.name,
            existing ? JSON.stringify(existing, null, 2) : "",
          ];
        return [
          field.name,
          existing ?? (field.name === "status" ? "todo" : ""),
        ];
      }),
    ),
  );
  const relations = useMemo(
    () => relationInfo(schema, entity.name),
    [entity.name, schema],
  );
  const [selections, setSelections] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      relations.map((relation) => {
        const current = record?.[relation.label];
        const items = Array.isArray(current)
          ? current
          : current && typeof current === "object"
            ? [current]
            : [];
        return [relation.label, items.map((item) => (item as RecordValue).id)];
      }),
    ),
  );
  const initialSelections = useRef<Record<string, string[]>>(
    structuredClone(selections),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const targetQuery = useMemo(() => {
    const targets = [...new Set(relations.map((relation) => relation.target))];
    if (!targets.length) return null;
    return Object.fromEntries(
      targets.map((target) => [target, { $: { limit: 100 } }]),
    );
  }, [relations]);
  const targetResult = dataClient.useQuery(targetQuery);
  const targets =
    (targetResult.data as Record<string, RecordValue[]> | undefined) ?? {};

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = Object.fromEntries(
        entity.fields.flatMap((field) => {
          const value = values[field.name];
          if (field.optional && (value === "" || value == null)) return [];
          if (field.type === "json" && typeof value === "string" && value)
            return [[field.name, JSON.parse(value)]];
          if (field.type === "date")
            return [[field.name, new Date(String(value))]];
          if (field.type === "number") return [[field.name, Number(value)]];
          return [[field.name, value]];
        }),
      );
      if (record && "updatedAt" in data) data.updatedAt = new Date();
      const recordId = record?.id ?? id();
      const transactions = [dataClient.tx[entity.name][recordId].update(data)];
      for (const relation of relations) {
        const before = new Set(initialSelections.current[relation.label] ?? []);
        const after = new Set(selections[relation.label] ?? []);
        const added = [...after].filter((item) => !before.has(item));
        const removed = [...before].filter((item) => !after.has(item));
        if (added.length) {
          transactions.push(
            dataClient.tx[entity.name][recordId].link({
              [relation.label]: relation.has === "one" ? added[0] : added,
            }),
          );
        }
        if (removed.length) {
          transactions.push(
            dataClient.tx[entity.name][recordId].unlink({
              [relation.label]: relation.has === "one" ? removed[0] : removed,
            }),
          );
        }
      }
      await dataClient.transact(transactions);
      await onSaved();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save record.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup>
          <form onSubmit={save} className="flex min-h-0 flex-col">
            <div className="border-b px-5 py-4">
              <Dialog.Title>
                {record ? "Edit" : "New"}{" "}
                <span className="capitalize">
                  {entity.name.replace(/s$/, "")}
                </span>
              </Dialog.Title>
              <Dialog.Description className="sr-only">
                Fields and relationships come from the live schema.
              </Dialog.Description>
            </div>
            <div className="space-y-5 overflow-y-auto p-5">
              {orderFields(entity).map((field) => (
                <RecordField
                  key={field.name}
                  field={field}
                  value={values[field.name]}
                  onChange={(value) =>
                    setValues((current) => ({
                      ...current,
                      [field.name]: value,
                    }))
                  }
                />
              ))}
              {relations.map((relation) => {
                const targetEntity = schema.entities.find(
                  (item) => item.name === relation.target,
                );
                return (
                  <RelationField
                    key={`${relation.link.name}:${relation.label}`}
                    label={relation.label}
                    target={relation.target}
                    many={relation.has === "many"}
                    options={(targets[relation.target] ?? []).map((target) => ({
                      id: target.id,
                      label: targetEntity
                        ? targetLabel(target, targetEntity)
                        : target.id.slice(0, 8),
                    }))}
                    selected={selections[relation.label] ?? []}
                    onChange={(selected) =>
                      setSelections((current) => ({
                        ...current,
                        [relation.label]: selected,
                      }))
                    }
                  />
                );
              })}
              {error && <ErrorNote>{error}</ErrorNote>}
            </div>
            <Dialog.Actions>
              <Dialog.Close render={<Button variant="quiet" />}>
                Cancel
              </Dialog.Close>
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save record"}
              </Button>
            </Dialog.Actions>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Picks the records a relation links to: one from a menu, or many from a list. */
function RelationField({
  label,
  target,
  many,
  options,
  selected,
  onChange,
}: {
  label: string;
  target: string;
  many: boolean;
  options: { id: string; label: string }[];
  selected: string[];
  onChange: (selected: string[]) => void;
}) {
  const labelId = useId();
  const name = (value: string) =>
    options.find((option) => option.id === value)?.label ?? value.slice(0, 8);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span id={labelId} className="text-sm font-medium">
          {label}
        </span>
        <FieldNote>{many ? `many ${target}` : `one of ${target}`}</FieldNote>
      </div>
      {many ? (
        <fieldset
          aria-labelledby={labelId}
          className="max-h-40 overflow-y-auto rounded-lg border border-grayscale-5 p-1"
        >
          {options.length === 0 && (
            <p className="px-2 py-1.5 text-sm text-grayscale-9">
              No {target} yet
            </p>
          )}
          {options.map((option) => (
            // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders the control
            <label
              key={option.id}
              className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-grayscale-2"
            >
              <Checkbox
                checked={selected.includes(option.id)}
                onCheckedChange={(checked) =>
                  onChange(
                    checked
                      ? [...selected, option.id]
                      : selected.filter((item) => item !== option.id),
                  )
                }
              />
              <span className="min-w-0 truncate">{option.label}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <Select.Root
          value={selected[0] ?? null}
          onValueChange={(value) => onChange(value ? [value] : [])}
        >
          <Select.Trigger aria-labelledby={labelId}>
            <Select.Value>
              {(value: string | null) =>
                value ? (
                  name(value)
                ) : (
                  <span className="text-grayscale-9">None</span>
                )
              }
            </Select.Value>
          </Select.Trigger>
          <Select.Portal>
            <Select.Positioner sideOffset={6} className="z-50">
              <Select.Popup>
                <Select.Item value={null}>
                  <Select.ItemText>None</Select.ItemText>
                </Select.Item>
                {options.map((option) => (
                  <Select.Item key={option.id} value={option.id}>
                    <Select.ItemText>{option.label}</Select.ItemText>
                  </Select.Item>
                ))}
              </Select.Popup>
            </Select.Positioner>
          </Select.Portal>
        </Select.Root>
      )}
    </div>
  );
}

/** A field's type, beside its label. */
function FieldNote({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 font-mono text-[11px] text-grayscale-9">
      {children}
    </span>
  );
}

function RecordField({
  field,
  value,
  onChange,
}: {
  field: FieldSpec;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const note = [
    field.type,
    field.indexed && "indexed",
    field.unique && "unique",
  ]
    .filter(Boolean)
    .join(" · ");
  if (field.type === "boolean")
    return (
      <div className="flex items-center justify-between gap-3">
        {/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders the control */}
        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium">
          <Checkbox
            checked={Boolean(value)}
            onCheckedChange={(checked) => onChange(checked)}
          />
          {field.name}
        </label>
        <FieldNote>{note}</FieldNote>
      </div>
    );
  const multiline =
    field.type === "json" || field.name === "body" || field.name === "details";
  return (
    <Field.Root>
      <div className="flex items-baseline justify-between gap-3">
        <Field.Label>
          {field.name}
          {!field.optional && <span className="ml-0.5 text-red-11">*</span>}
        </Field.Label>
        <FieldNote>{note}</FieldNote>
      </div>
      <Field.Control
        render={
          multiline ? (
            <textarea rows={field.type === "json" ? 5 : 4} />
          ) : undefined
        }
        type={
          field.type === "number"
            ? "number"
            : field.type === "date"
              ? "datetime-local"
              : "text"
        }
        className={
          multiline
            ? `resize-y py-2 leading-6 ${field.type === "json" ? "font-mono text-xs" : ""}`
            : undefined
        }
        value={String(value ?? "")}
        onChange={(event) => onChange(event.target.value)}
        required={!field.optional}
      />
    </Field.Root>
  );
}
