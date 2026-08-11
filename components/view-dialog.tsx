"use client";

import { PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { DataClient } from "@/lib/instant/data-client";
import {
  FILTER_OPERATORS,
  type FilterOperator,
  type FilterSpec,
} from "@/lib/schema/filters";
import type { EntitySpec, FieldSpec, SchemaSpec } from "@/lib/schema/spec";
import { createView, updateView } from "@/lib/views/client";
import {
  VIEW_LIMIT_MAX,
  type ViewCreateInput,
  type ViewSpec,
} from "@/lib/views/spec";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Field } from "./ui/field";

type FilterRow = { field: string; operator: FilterOperator; value: string };

const selectClass =
  "h-9 w-full rounded-lg border border-grayscale-5 bg-grayscale-1 px-2 text-sm outline-none focus:border-accent-8 focus:ring-2 focus:ring-accent-4 dark:bg-grayscale-2";

function scalarFromInput(field: FieldSpec | undefined, raw: string): unknown {
  if (!field) return raw;
  if (field.type === "number") return Number(raw);
  if (field.type === "boolean") return raw === "true";
  if (field.type === "date") {
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? raw : date.toISOString();
  }
  return raw;
}

function valueFromInput(field: FieldSpec | undefined, row: FilterRow): unknown {
  if (row.operator === "in") {
    return row.value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => scalarFromInput(field, part));
  }
  return scalarFromInput(field, row.value);
}

function valueToInput(value: unknown): string {
  if (Array.isArray(value)) return value.join(", ");
  if (value === null || value === undefined) return "";
  return String(value);
}

/** Unindexed attributes only support equality in Instant. */
function operatorsFor(field: FieldSpec | undefined): readonly FilterOperator[] {
  if (!field) return FILTER_OPERATORS;
  return field.indexed ? FILTER_OPERATORS : (["eq"] as const);
}

export function ViewDialog({
  open,
  schema,
  dataClient,
  existingViews,
  defaultEntity,
  view,
  onClose,
}: {
  open: boolean;
  schema: SchemaSpec;
  dataClient: DataClient;
  existingViews: ViewSpec[];
  defaultEntity?: string;
  /** Present when editing; absent when creating. */
  view?: ViewSpec;
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(view?.name ?? "");
  const [entityName, setEntityName] = useState(
    view?.entity ?? defaultEntity ?? schema.entities[0]?.name ?? "",
  );
  const [description, setDescription] = useState(view?.description ?? "");
  const [rows, setRows] = useState<FilterRow[]>(() =>
    (view?.filters ?? []).map((filter) => ({
      field: filter.field,
      operator: filter.operator,
      value: valueToInput(filter.value),
    })),
  );
  const [sortField, setSortField] = useState(view?.sort?.field ?? "");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">(
    view?.sort?.direction ?? "asc",
  );
  const [limit, setLimit] = useState(view?.limit ? String(view.limit) : "");
  const [columns, setColumns] = useState<string[]>(view?.columns ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const entity: EntitySpec | undefined = useMemo(
    () => schema.entities.find((candidate) => candidate.name === entityName),
    [entityName, schema.entities],
  );
  const fields = entity?.fields ?? [];
  const indexedFields = fields.filter((field) => field.indexed);

  function changeEntity(next: string) {
    setEntityName(next);
    // Fields belong to the old entity, so anything referencing them is stale.
    setRows([]);
    setSortField("");
    setColumns([]);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const filters: FilterSpec[] = rows
        .filter((row) => row.field)
        .map((row) => ({
          field: row.field,
          operator: row.operator,
          value: valueFromInput(
            fields.find((field) => field.name === row.field),
            row,
          ),
        }));
      const input: ViewCreateInput = {
        name: name.trim(),
        entity: entityName,
        description: description.trim() || undefined,
        filters,
        sort: sortField
          ? { field: sortField, direction: sortDirection }
          : undefined,
        limit: limit ? Number(limit) : undefined,
        columns: columns.length > 0 ? columns : undefined,
      };
      if (view) {
        await updateView(dataClient, schema, view, input);
        onClose();
      } else {
        const slug = await createView(dataClient, schema, existingViews, input);
        onClose();
        router.push(`/views/${encodeURIComponent(slug)}`);
      }
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save the view.",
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
              <Dialog.Title>{view ? "Edit view" : "New view"}</Dialog.Title>
              <Dialog.Description className="mt-1">
                A view is a named query over one entity. Filters and sorting are
                validated against the live schema.
              </Dialog.Description>
            </div>
            <div className="space-y-4 overflow-y-auto p-5">
              <Field.Root>
                <Field.Label>Name</Field.Label>
                <Field.Control
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Overdue tasks"
                  required
                />
              </Field.Root>

              <Field.Root>
                <Field.Label>Entity</Field.Label>
                <select
                  aria-label="Entity"
                  className={selectClass}
                  value={entityName}
                  onChange={(event) => changeEntity(event.target.value)}
                >
                  {schema.entities.map((candidate) => (
                    <option key={candidate.name} value={candidate.name}>
                      {candidate.name}
                    </option>
                  ))}
                </select>
              </Field.Root>

              <Field.Root>
                <Field.Label>Description</Field.Label>
                <Field.Control
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Optional"
                />
              </Field.Root>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium text-grayscale-11">
                    Filters
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      setRows((current) => [
                        ...current,
                        {
                          field: fields[0]?.name ?? "",
                          operator: "eq",
                          value: "",
                        },
                      ])
                    }
                  >
                    <PlusIcon size={14} />
                    Add filter
                  </Button>
                </div>
                {rows.length === 0 ? (
                  <p className="text-sm text-grayscale-10">
                    No filters. The view shows every record in {entityName}.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {rows.map((row, index) => {
                      const rowField = fields.find(
                        (field) => field.name === row.field,
                      );
                      const allowed = operatorsFor(rowField);
                      return (
                        <div
                          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional and reorderable only by add/remove
                          key={index}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <select
                            aria-label={`Filter ${index + 1} field`}
                            className={`${selectClass} w-auto flex-1`}
                            value={row.field}
                            onChange={(event) => {
                              const nextField = event.target.value;
                              const nextAllowed = operatorsFor(
                                fields.find(
                                  (field) => field.name === nextField,
                                ),
                              );
                              setRows((current) =>
                                current.map((item, position) =>
                                  position === index
                                    ? {
                                        ...item,
                                        field: nextField,
                                        operator: nextAllowed.includes(
                                          item.operator,
                                        )
                                          ? item.operator
                                          : "eq",
                                      }
                                    : item,
                                ),
                              );
                            }}
                          >
                            {fields.map((field) => (
                              <option key={field.name} value={field.name}>
                                {field.name}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label={`Filter ${index + 1} operator`}
                            className={`${selectClass} w-auto`}
                            value={row.operator}
                            onChange={(event) =>
                              setRows((current) =>
                                current.map((item, position) =>
                                  position === index
                                    ? {
                                        ...item,
                                        operator: event.target
                                          .value as FilterOperator,
                                      }
                                    : item,
                                ),
                              )
                            }
                          >
                            {allowed.map((operator) => (
                              <option key={operator} value={operator}>
                                {operator}
                              </option>
                            ))}
                          </select>
                          {rowField?.type === "boolean" ? (
                            <select
                              aria-label={`Filter ${index + 1} value`}
                              className={`${selectClass} w-auto flex-1`}
                              value={row.value || "true"}
                              onChange={(event) =>
                                setRows((current) =>
                                  current.map((item, position) =>
                                    position === index
                                      ? { ...item, value: event.target.value }
                                      : item,
                                  ),
                                )
                              }
                            >
                              <option value="true">true</option>
                              <option value="false">false</option>
                            </select>
                          ) : (
                            <input
                              aria-label={`Filter ${index + 1} value`}
                              className={`${selectClass} w-auto flex-1`}
                              type={
                                rowField?.type === "number" &&
                                row.operator !== "in"
                                  ? "number"
                                  : rowField?.type === "date" &&
                                      row.operator !== "in"
                                    ? "datetime-local"
                                    : "text"
                              }
                              value={row.value}
                              placeholder={
                                row.operator === "in"
                                  ? "Comma separated"
                                  : "Value"
                              }
                              onChange={(event) =>
                                setRows((current) =>
                                  current.map((item, position) =>
                                    position === index
                                      ? { ...item, value: event.target.value }
                                      : item,
                                  ),
                                )
                              }
                            />
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            aria-label={`Remove filter ${index + 1}`}
                            onClick={() =>
                              setRows((current) =>
                                current.filter(
                                  (_item, position) => position !== index,
                                ),
                              )
                            }
                          >
                            <TrashIcon size={14} />
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
                {rows.length > 0 && (
                  <p className="mt-2 text-xs text-grayscale-9">
                    Unindexed fields only support <code>eq</code>. Index a field
                    in the schema builder to compare or search it.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-3">
                <Field.Root className="min-w-40 flex-1">
                  <Field.Label>Sort by</Field.Label>
                  <select
                    aria-label="Sort field"
                    className={selectClass}
                    value={sortField}
                    onChange={(event) => setSortField(event.target.value)}
                  >
                    <option value="">Newest first</option>
                    {indexedFields.map((field) => (
                      <option key={field.name} value={field.name}>
                        {field.name}
                      </option>
                    ))}
                  </select>
                  <Field.Description>
                    Only indexed fields can be sorted.
                  </Field.Description>
                </Field.Root>
                <Field.Root className="min-w-32">
                  <Field.Label>Direction</Field.Label>
                  <select
                    aria-label="Sort direction"
                    className={selectClass}
                    disabled={!sortField}
                    value={sortDirection}
                    onChange={(event) =>
                      setSortDirection(event.target.value as "asc" | "desc")
                    }
                  >
                    <option value="asc">Ascending</option>
                    <option value="desc">Descending</option>
                  </select>
                </Field.Root>
                <Field.Root className="min-w-32">
                  <Field.Label>Page size</Field.Label>
                  <Field.Control
                    type="number"
                    min={1}
                    max={VIEW_LIMIT_MAX}
                    value={limit}
                    placeholder="50"
                    onChange={(event) => setLimit(event.target.value)}
                  />
                </Field.Root>
              </div>

              <Field.Root>
                <Field.Label>Columns</Field.Label>
                <select
                  aria-label="Columns"
                  multiple
                  className="min-h-24 rounded-lg border border-grayscale-5 bg-grayscale-1 p-2 text-sm outline-none focus:border-accent-8 focus:ring-2 focus:ring-accent-4 dark:bg-grayscale-2"
                  value={columns}
                  onChange={(event) =>
                    setColumns(
                      [...event.currentTarget.selectedOptions].map(
                        (option) => option.value,
                      ),
                    )
                  }
                >
                  {fields.map((field) => (
                    <option key={field.name} value={field.name}>
                      {field.name}
                    </option>
                  ))}
                </select>
                <Field.Description>
                  Select none to show every field. Use Command/Ctrl to select
                  more than one.
                </Field.Description>
              </Field.Root>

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
              <Button type="submit" disabled={busy || !entityName}>
                {busy ? "Saving…" : "Save view"}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
