"use client";

import {
  ArrowCounterClockwiseIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowsDownUpIcon,
  MagnifyingGlassIcon,
  NotePencilIcon,
  PlusIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/helpers/classname-helper";
import type { DataClient } from "@/lib/data/client";
import { newId as id } from "@/lib/data/ids";
import { combineClauses } from "@/lib/schema/filters";
import type {
  EntitySpec,
  FieldSpec,
  LinkSpec,
  SchemaSpec,
} from "@/lib/schema/spec";
import type { QueryTemplate, ViewSpec } from "@/lib/views/spec";
import { Button, ButtonLink } from "./ui/button";
import { AlertDialog, Dialog } from "./ui/dialog";
import { Field } from "./ui/field";
import { Select } from "./ui/select";
import { Table } from "./ui/table";

type RecordValue = { id: string; [key: string]: unknown };

function recordTarget(recordId: string): string {
  return `record-${recordId}`;
}

function useHighlightedRecordId(): string | undefined {
  const [recordId, setRecordId] = useState<string>();

  useEffect(() => {
    function syncFromHash() {
      const rawHash = window.location.hash.slice(1);
      let hash = rawHash;
      try {
        hash = decodeURIComponent(rawHash);
      } catch {
        // Leave malformed, manually entered fragments untouched.
      }
      setRecordId(hash.startsWith("record-") ? hash.slice(7) : undefined);
    }

    syncFromHash();
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, []);

  return recordId;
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
  view,
  viewQuery,
  viewActions,
  onUndoDelete,
}: {
  /** Brings back a record deleted here; shows an Undo toast when set. */
  onUndoDelete?: (recordId: string) => Promise<unknown>;
  entity: EntitySpec;
  schema: SchemaSpec;
  dataClient: DataClient;
  /** When set, the entity is filtered and sorted by this saved view. */
  view?: ViewSpec;
  /** Resolved parameterized SuperQL for a saved view. */
  viewQuery?: QueryTemplate;
  viewActions?: ReactNode;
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
    entity.fields.find((field) => field.indexed)?.name ?? "",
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
  const viewDefinition = viewQuery?.[entity.name] as
    | Record<string, unknown>
    | undefined;
  const viewOptions = viewDefinition?.$ as Record<string, unknown> | undefined;
  const pageSize =
    typeof viewOptions?.limit === "number" ? viewOptions.limit : 50;
  const viewOffset =
    typeof viewOptions?.offset === "number" ? viewOptions.offset : 0;
  const visibleFields = useMemo(() => {
    const fields = viewOptions?.fields;
    if (!Array.isArray(fields) || fields.length === 0) return entity.fields;
    const chosen = new Set(fields);
    const picked = entity.fields.filter((field) => chosen.has(field.name));
    return picked.length > 0 ? picked : entity.fields;
  }, [entity.fields, viewOptions?.fields]);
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
    const options: Record<string, unknown> = {
      ...(viewOptions ?? {}),
      limit: pageSize,
      offset: viewOffset + offset,
    };
    if (sort) options.order = { [sort.field]: sort.direction };
    const clauses: Record<string, unknown>[] = [];
    if (viewOptions?.where) {
      clauses.push(viewOptions.where as Record<string, unknown>);
    }
    if (filterField && filterValue) {
      const field = entity.fields.find((item) => item.name === filterField);
      let value: unknown = filterValue;
      if (field?.type === "number") value = Number(filterValue);
      if (field?.type === "boolean") value = filterValue === "true";
      if (field?.type === "date") value = new Date(filterValue);
      clauses.push({
        [filterField]:
          field?.type === "string" ? { $ilike: `%${filterValue}%` } : value,
      });
    }
    const where = combineClauses(clauses);
    if (where) options.where = where;
    else delete options.where;
    const nestedViewQuery = Object.fromEntries(
      Object.entries(viewDefinition ?? {}).filter(([key]) => key !== "$"),
    );
    return {
      [entity.name]: {
        ...relationQueries,
        ...nestedViewQuery,
        $: options,
      },
    };
  }, [
    entity,
    filterField,
    filterValue,
    highlightedRecordId,
    offset,
    pageSize,
    relations,
    sort,
    viewDefinition,
    viewOffset,
    viewOptions,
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

  async function editRecord(record: RecordValue) {
    if (!Array.isArray(viewOptions?.fields)) {
      setEditing(record);
      return;
    }
    try {
      setMutationError("");
      const relationQueries = Object.fromEntries(
        relations.map((relation) => [relation.label, {}]),
      );
      const response = await dataClient.queryOnce({
        [entity.name]: {
          $: { where: { id: record.id }, limit: 1 },
          ...relationQueries,
        },
      } as never);
      const fullRecord = (response.data as Record<string, RecordValue[]>)[
        entity.name
      ]?.[0];
      setEditing(fullRecord ?? record);
    } catch (caught) {
      setMutationError(
        caught instanceof Error
          ? caught.message
          : "Could not load the complete record.",
      );
    }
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

  return (
    <div className="flex min-h-screen flex-col md:min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-grayscale-4 px-5 py-5 md:px-8">
        <div className="min-w-0">
          <p className="font-mono text-xs text-accent-10">
            {view ? `VIEW · ${entity.name.toUpperCase()}` : "ENTITY"}
          </p>
          <h1
            className={cn(
              "mt-1 truncate text-2xl font-semibold tracking-tight",
              !view && "capitalize",
            )}
          >
            {view ? view.name : entity.name}
          </h1>
          {view?.description && (
            <p className="mt-1 text-sm text-grayscale-10">{view.description}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {viewActions}
          <Button onClick={() => setEditing(null)}>
            <PlusIcon size={15} />
            New record
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-grayscale-4 bg-grayscale-2/60 px-5 py-3 md:px-8">
        {highlightedRecordId ? (
          <>
            <span className="flex-1 text-sm font-medium text-accent-11">
              Viewing linked record
            </span>
            <ButtonLink
              href={`/entities/${encodeURIComponent(entity.name)}`}
              variant="ghost"
            >
              Show all
            </ButtonLink>
          </>
        ) : (
          <>
            <Select.Root
              value={filterField}
              onValueChange={(value) => {
                setFilterField(value ?? "");
                setOffset(0);
              }}
            >
              <Select.Trigger className="min-w-36">
                <Select.Value placeholder="Filter field" />
              </Select.Trigger>
              <Select.Portal>
                <Select.Positioner sideOffset={6}>
                  <Select.Popup>
                    {entity.fields
                      .filter((field) => field.indexed)
                      .map((field) => (
                        <Select.Item key={field.name} value={field.name}>
                          <Select.ItemText>{field.name}</Select.ItemText>
                        </Select.Item>
                      ))}
                  </Select.Popup>
                </Select.Positioner>
              </Select.Portal>
            </Select.Root>
            <div className="relative min-w-48 flex-1 md:max-w-sm">
              <MagnifyingGlassIcon
                className="absolute left-2.5 top-2 text-grayscale-9"
                size={15}
              />
              <input
                aria-label="Filter records"
                value={filterValue}
                onChange={(event) => {
                  setFilterValue(event.target.value);
                  setOffset(0);
                }}
                placeholder="Filter records…"
                className="h-8 w-full rounded-lg border border-grayscale-5 bg-grayscale-1 pl-8 pr-3 text-sm outline-none transition-[border-color,box-shadow] duration-150 focus:border-accent-8 focus:ring-2 focus:ring-accent-4"
              />
            </div>
            {(filterValue || sort) && (
              <Button
                variant="ghost"
                onClick={() => {
                  setFilterValue("");
                  setSort(undefined);
                  setOffset(0);
                }}
              >
                Clear
              </Button>
            )}
          </>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="m-5 rounded-lg border border-red-7 bg-red-3 px-3 py-2 text-sm text-red-10 md:mx-8"
        >
          {error}
        </p>
      )}
      <div className="min-w-0 flex-1 overflow-auto">
        {records.length === 0 ? (
          <div className="grid h-72 place-items-center p-6 text-center">
            <div>
              <div className="mx-auto grid size-10 place-items-center rounded-xl bg-grayscale-3 text-grayscale-9">
                <NotePencilIcon size={20} />
              </div>
              <h2 className="mt-3 text-sm font-semibold">
                {highlightedRecordId
                  ? "Linked record not found"
                  : view
                    ? "No records match this view"
                    : `No ${entity.name} yet`}
              </h2>
              <p className="mt-1 text-sm text-grayscale-10">
                {highlightedRecordId
                  ? "It may have been deleted or the relationship may have changed."
                  : view
                    ? "Adjust the view's filters, or add a record that matches them."
                    : "Create the first record, or adjust the filter."}
              </p>
              {highlightedRecordId ? (
                <ButtonLink
                  className="mt-4"
                  href={`/entities/${encodeURIComponent(entity.name)}`}
                >
                  Show all
                </ButtonLink>
              ) : (
                <Button
                  className="mt-4"
                  variant="secondary"
                  onClick={() => setEditing(null)}
                >
                  <PlusIcon size={14} />
                  New record
                </Button>
              )}
            </div>
          </div>
        ) : (
          <Table.Root>
            <Table.Header>
              <Table.Row>
                {visibleFields.map((field) => (
                  <Table.Head key={field.name}>
                    <button
                      type="button"
                      disabled={!field.indexed}
                      className="inline-flex items-center gap-1.5 disabled:cursor-default"
                      onClick={() =>
                        field.indexed &&
                        setSort((current) => ({
                          field: field.name,
                          direction:
                            current?.field === field.name &&
                            current.direction === "asc"
                              ? "desc"
                              : "asc",
                        }))
                      }
                    >
                      {field.name}
                      {field.indexed && <ArrowsDownUpIcon size={12} />}
                    </button>
                  </Table.Head>
                ))}
                {relations.map((relation) => (
                  <Table.Head
                    key={`${relation.link.name}:${relation.label}`}
                    className="capitalize"
                  >
                    {relation.label}
                  </Table.Head>
                ))}
                <Table.Head className="w-20">Actions</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {records.map((record) => (
                <Table.Row
                  id={recordTarget(record.id)}
                  key={record.id}
                  data-highlighted={
                    record.id === highlightedRecordId ? "true" : undefined
                  }
                  className="scroll-mt-12 hover:bg-grayscale-2 data-[highlighted=true]:bg-accent-3 data-[highlighted=true]:shadow-[inset_3px_0_0_var(--accent-9)]"
                >
                  {visibleFields.map((field) => (
                    <Table.Cell
                      key={field.name}
                      title={displayValue(record[field.name], field)}
                    >
                      {displayValue(record[field.name], field)}
                    </Table.Cell>
                  ))}
                  {relations.map((relation) => {
                    const targetEntity = schema.entities.find(
                      (item) => item.name === relation.target,
                    );
                    const linkedRecords = relationRecords(
                      record[relation.label],
                    );
                    const value = displayRelation(
                      record[relation.label],
                      targetEntity,
                    );
                    return (
                      <Table.Cell
                        key={`${relation.link.name}:${relation.label}`}
                        title={value}
                      >
                        {linkedRecords.length === 0
                          ? "—"
                          : linkedRecords.map((linkedRecord, index) => (
                              <span key={linkedRecord.id}>
                                {index > 0 && ", "}
                                <Link
                                  href={`/entities/${encodeURIComponent(relation.target)}#${recordTarget(linkedRecord.id)}`}
                                  className="rounded-sm font-medium text-accent-11 underline decoration-accent-6 underline-offset-2 outline-none hover:text-accent-12 hover:decoration-accent-9 focus-visible:ring-2 focus-visible:ring-accent-8"
                                >
                                  {targetEntity
                                    ? targetLabel(linkedRecord, targetEntity)
                                    : linkedRecord.id.slice(0, 8)}
                                </Link>
                              </span>
                            ))}
                      </Table.Cell>
                    );
                  })}
                  <Table.Cell>
                    <div className="flex gap-1">
                      <Button
                        variant="ghost"
                        aria-label={`Edit ${record.id}`}
                        onClick={() => void editRecord(record)}
                      >
                        <NotePencilIcon size={14} />
                      </Button>
                      <Button
                        variant="ghost"
                        aria-label={`Delete ${record.id}`}
                        onClick={() => setDeleting(record)}
                      >
                        <TrashIcon size={14} />
                      </Button>
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        )}
      </div>
      <div className="flex items-center justify-between border-t border-grayscale-4 px-5 py-3 text-xs text-grayscale-9 md:px-8">
        <span>
          {highlightedRecordId
            ? "Linked record"
            : `${viewOffset + offset + 1}–${viewOffset + offset + records.length}`}
        </span>
        {!highlightedRecordId && (
          <div className="flex gap-1">
            <Button
              variant="ghost"
              disabled={offset === 0}
              aria-label="Previous page"
              onClick={() => setOffset(Math.max(0, offset - pageSize))}
            >
              <ArrowLeftIcon size={15} />
            </Button>
            <Button
              variant="ghost"
              disabled={records.length < pageSize}
              aria-label="Next page"
              onClick={() => setOffset(offset + pageSize)}
            >
              <ArrowRightIcon size={15} />
            </Button>
          </div>
        )}
      </div>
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
            <div className="flex justify-end gap-2 border-t border-grayscale-4 p-4">
              <AlertDialog.Close render={<Button variant="secondary" />}>
                Cancel
              </AlertDialog.Close>
              <Button variant="danger" onClick={remove}>
                Delete record
              </Button>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
      {deleted && (
        <div
          key={deleted.at}
          role="status"
          className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-grayscale-11 bg-grayscale-12 py-2 pl-4 pr-2 text-sm text-grayscale-1 shadow-xl animate-[toast-in_180ms_ease-out] motion-reduce:animate-none dark:border-grayscale-6 dark:bg-grayscale-3 dark:text-grayscale-12"
        >
          <span>Record deleted</span>
          <button
            type="button"
            onClick={undoDelete}
            disabled={restoring}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 font-medium text-accent-7 outline-none transition-colors duration-150 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-accent-8 disabled:opacity-60 dark:text-accent-11 dark:hover:bg-grayscale-5"
          >
            <ArrowCounterClockwiseIcon size={14} weight="bold" />
            {restoring ? "Restoring…" : "Undo"}
          </button>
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
  const stringField = entity.fields.find(
    (field) => field.type === "string" && record[field.name],
  );
  return stringField ? String(record[stringField.name]) : record.id.slice(0, 8);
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
            <div className="border-b border-grayscale-4 p-5">
              <Dialog.Title>
                {record ? "Edit" : "New"}{" "}
                <span className="capitalize">
                  {entity.name.replace(/s$/, "")}
                </span>
              </Dialog.Title>
              <Dialog.Description className="mt-1">
                Fields and relationships come from the live schema.
              </Dialog.Description>
            </div>
            <div className="space-y-4 overflow-y-auto p-5">
              {entity.fields.map((field) => (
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
                const selected = selections[relation.label] ?? [];
                return (
                  <Field.Root key={relation.link.name}>
                    <Field.Label className="capitalize">
                      {relation.label}
                    </Field.Label>
                    <select
                      multiple={relation.has === "many"}
                      value={
                        relation.has === "many" ? selected : (selected[0] ?? "")
                      }
                      onChange={(event) => {
                        // Read the options now: React clears currentTarget
                        // before a state updater runs.
                        const chosen = [
                          ...event.currentTarget.selectedOptions,
                        ].map((option) => option.value);
                        setSelections((current) => ({
                          ...current,
                          [relation.label]: chosen,
                        }));
                      }}
                      className="min-h-24 rounded-lg border border-grayscale-5 bg-grayscale-1 p-2 text-sm outline-none focus:border-accent-8 focus:ring-2 focus:ring-accent-4 dark:bg-grayscale-2"
                    >
                      <option value="">No relation</option>
                      {(targets[relation.target] ?? []).map((target) => (
                        <option key={target.id} value={target.id}>
                          {targetEntity
                            ? targetLabel(target, targetEntity)
                            : target.id.slice(0, 8)}
                        </option>
                      ))}
                    </select>
                    <Field.Description>
                      {relation.has === "many"
                        ? "Use Command/Ctrl to select more than one."
                        : `Choose one ${relation.target.replace(/s$/, "")}.`}
                    </Field.Description>
                  </Field.Root>
                );
              })}
              {error && (
                <p
                  role="alert"
                  className="rounded-lg bg-red-3 px-3 py-2 text-sm text-red-10"
                >
                  {error}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-grayscale-4 p-4">
              <Dialog.Close render={<Button variant="secondary" />}>
                Cancel
              </Dialog.Close>
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save record"}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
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
  if (field.type === "boolean")
    return (
      <label className="flex items-center gap-2 text-sm font-medium text-grayscale-11">
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(event) => onChange(event.target.checked)}
        />
        {field.name}
      </label>
    );
  const multiline =
    field.type === "json" || field.name === "body" || field.name === "details";
  return (
    <Field.Root>
      <Field.Label className="capitalize">
        {field.name}
        {!field.optional && <span className="ml-1 text-red-10">*</span>}
      </Field.Label>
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
        className={multiline ? "h-auto resize-y py-2 font-mono" : undefined}
        value={String(value ?? "")}
        onChange={(event) => onChange(event.target.value)}
        required={!field.optional}
      />
      <Field.Description>
        {field.type}
        {field.indexed ? " · indexed" : ""}
        {field.unique ? " · unique" : ""}
      </Field.Description>
    </Field.Root>
  );
}
