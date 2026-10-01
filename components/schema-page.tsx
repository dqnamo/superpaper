"use client";

import { PlusIcon, TrashIcon, WarningIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { apiRequest } from "@/lib/api-client";
import type {
  FieldSpec,
  LinkSideSpec,
  RenameSpec,
  SchemaPlan,
  SchemaSpec,
} from "@/lib/schema/spec";
import { FIELD_TYPES } from "@/lib/schema/spec";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Field } from "./ui/field";
import { Select } from "./ui/select";
import { Badge } from "./ui/status";

const blankField = (): FieldSpec => ({
  name: "field",
  type: "string",
  optional: true,
  indexed: false,
  unique: false,
});

export function SchemaPage({
  schema,
  refreshToken,
  onSchemaChange,
}: {
  schema: SchemaSpec;
  refreshToken: string;
  onSchemaChange: (schema: SchemaSpec) => void;
}) {
  const [draft, setDraft] = useState<SchemaSpec>(() => structuredClone(schema));
  const [plan, setPlan] = useState<SchemaPlan>();
  const [renames, setRenames] = useState<RenameSpec[]>([]);
  const [confirmDestructive, setConfirmDestructive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = useMemo(
    () =>
      JSON.stringify(draft) !== JSON.stringify(schema) || renames.length > 0,
    [draft, renames.length, schema],
  );

  function updateEntity(
    index: number,
    updater: (entity: SchemaSpec["entities"][number]) => void,
  ) {
    setDraft((current) => {
      const next = structuredClone(current);
      updater(next.entities[index]);
      return next;
    });
  }

  async function preview() {
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ plan: SchemaPlan }>(
        refreshToken,
        "/api/schema/plan",
        {
          method: "POST",
          body: JSON.stringify({ schema: draft, renames }),
        },
      );
      setConfirmDestructive(false);
      setPlan(result.plan);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not plan changes.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!plan) return;
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ schema: SchemaSpec }>(
        refreshToken,
        "/api/schema/apply",
        { method: "POST", body: JSON.stringify({ planId: plan.id }) },
      );
      onSchemaChange(result.schema);
      setDraft(structuredClone(result.schema));
      setRenames([]);
      setPlan(undefined);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not apply changes.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl p-5 md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs text-accent-10">SCHEMA</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            Shape your database
          </h1>
          <p className="mt-1 max-w-xl text-sm leading-6 text-grayscale-10">
            Entities become pages in the sidebar. Preview every Superlayer
            migration before it changes your data.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            disabled={!dirty || busy}
            onClick={() => {
              setDraft(structuredClone(schema));
              setRenames([]);
            }}
          >
            Reset
          </Button>
          <Button disabled={!dirty || busy} onClick={preview}>
            {busy ? "Planning…" : "Preview changes"}
          </Button>
        </div>
      </div>
      {error && (
        <p
          role="alert"
          className="mt-5 rounded-lg border border-red-7 bg-red-3 px-3 py-2 text-sm text-red-10"
        >
          {error}
        </p>
      )}
      <div className="mt-8 space-y-4">
        {draft.entities.map((entity, entityIndex) => (
          <section
            // biome-ignore lint/suspicious/noArrayIndexKey: Draft entities have no persisted IDs before the migration is applied.
            key={`${entity.name}-${entityIndex}`}
            className="overflow-hidden rounded-xl border border-grayscale-4 bg-grayscale-2"
          >
            <div className="flex items-center gap-3 border-b border-grayscale-4 px-4 py-3">
              <Field.Control
                aria-label="Entity name"
                className="max-w-52 font-mono font-medium"
                value={entity.name}
                onChange={(event) =>
                  updateEntity(entityIndex, (item) => {
                    item.name = event.target.value;
                  })
                }
              />
              <Badge>{entity.fields.length} fields</Badge>
              <Button
                className="ml-auto"
                variant="ghost"
                aria-label={`Delete ${entity.name}`}
                onClick={() =>
                  setDraft((current) => ({
                    ...current,
                    entities: current.entities.filter(
                      (_, index) => index !== entityIndex,
                    ),
                    links: current.links.filter(
                      (link) =>
                        link.forward.entity !== entity.name &&
                        link.reverse.entity !== entity.name,
                    ),
                  }))
                }
              >
                <TrashIcon size={15} />
              </Button>
            </div>
            <div className="divide-y divide-grayscale-4">
              {entity.fields.map((field, fieldIndex) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: Draft fields have no persisted IDs before the migration is applied.
                  key={`${field.name}-${fieldIndex}`}
                  className="grid items-center gap-3 px-4 py-3 md:grid-cols-[minmax(140px,1fr)_140px_repeat(3,80px)_32px]"
                >
                  <Field.Control
                    aria-label="Field name"
                    className="font-mono"
                    value={field.name}
                    onChange={(event) =>
                      updateEntity(entityIndex, (item) => {
                        item.fields[fieldIndex].name = event.target.value;
                      })
                    }
                  />
                  <Select.Root
                    value={field.type}
                    onValueChange={(value) =>
                      updateEntity(entityIndex, (item) => {
                        item.fields[fieldIndex].type =
                          value as FieldSpec["type"];
                      })
                    }
                  >
                    <Select.Trigger>
                      <Select.Value />
                    </Select.Trigger>
                    <Select.Portal>
                      <Select.Positioner sideOffset={6}>
                        <Select.Popup>
                          {FIELD_TYPES.map((type) => (
                            <Select.Item key={type} value={type}>
                              <Select.ItemText>{type}</Select.ItemText>
                            </Select.Item>
                          ))}
                        </Select.Popup>
                      </Select.Positioner>
                    </Select.Portal>
                  </Select.Root>
                  {(["optional", "indexed", "unique"] as const).map((flag) => (
                    <label
                      key={flag}
                      className="flex items-center gap-2 text-xs text-grayscale-10"
                    >
                      <input
                        type="checkbox"
                        checked={field[flag]}
                        onChange={(event) =>
                          updateEntity(entityIndex, (item) => {
                            item.fields[fieldIndex][flag] =
                              event.target.checked;
                            if (flag === "unique" && event.target.checked)
                              item.fields[fieldIndex].indexed = true;
                          })
                        }
                      />
                      {flag}
                    </label>
                  ))}
                  <Button
                    variant="ghost"
                    aria-label={`Delete ${field.name}`}
                    onClick={() =>
                      updateEntity(entityIndex, (item) => {
                        item.fields.splice(fieldIndex, 1);
                      })
                    }
                  >
                    <TrashIcon size={14} />
                  </Button>
                </div>
              ))}
            </div>
            <div className="p-3">
              <Button
                variant="ghost"
                onClick={() =>
                  updateEntity(entityIndex, (item) =>
                    item.fields.push(blankField()),
                  )
                }
              >
                <PlusIcon size={14} />
                Add field
              </Button>
            </div>
          </section>
        ))}
        <Button
          variant="secondary"
          onClick={() =>
            setDraft((current) => ({
              ...current,
              entities: [
                ...current.entities,
                {
                  name: `entity${current.entities.length + 1}`,
                  fields: [blankField()],
                },
              ],
            }))
          }
        >
          <PlusIcon size={15} />
          Add entity
        </Button>
      </div>
      <section className="mt-10">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold">Relations</h2>
            <p className="mt-1 text-sm text-grayscale-10">
              Links connect records across entity pages.
            </p>
          </div>
          <Button
            variant="secondary"
            onClick={() => {
              const first = draft.entities[0]?.name;
              const second = draft.entities[1]?.name ?? first;
              if (!first || !second) return;
              setDraft((current) => ({
                ...current,
                links: [
                  ...current.links,
                  {
                    name: `relation${current.links.length + 1}`,
                    forward: { entity: first, label: second, has: "many" },
                    reverse: { entity: second, label: first, has: "many" },
                  },
                ],
              }));
            }}
          >
            <PlusIcon size={14} />
            Add relation
          </Button>
        </div>
        <div className="mt-4 space-y-2">
          {draft.links.map((link, index) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: Draft relations have no persisted IDs before the migration is applied.
              key={`${link.name}-${index}`}
              className="rounded-xl border border-grayscale-4 bg-grayscale-2 p-3"
            >
              <div className="flex items-center gap-3">
                <Field.Control
                  className="max-w-64 font-mono font-medium"
                  value={link.name}
                  aria-label="Relation name"
                  onChange={(event) =>
                    setDraft((current) => {
                      const next = structuredClone(current);
                      next.links[index].name = event.target.value;
                      return next;
                    })
                  }
                />
                <Button
                  className="ml-auto"
                  variant="ghost"
                  aria-label={`Delete ${link.name}`}
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      links: current.links.filter(
                        (_, itemIndex) => itemIndex !== index,
                      ),
                    }))
                  }
                >
                  <TrashIcon size={14} />
                </Button>
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <RelationSideEditor
                  title="Forward"
                  side={link.forward}
                  entities={draft.entities.map((entity) => entity.name)}
                  onChange={(side) =>
                    setDraft((current) => {
                      const next = structuredClone(current);
                      next.links[index].forward = side;
                      return next;
                    })
                  }
                />
                <RelationSideEditor
                  title="Reverse"
                  side={link.reverse}
                  entities={draft.entities.map((entity) => entity.name)}
                  onChange={(side) =>
                    setDraft((current) => {
                      const next = structuredClone(current);
                      next.links[index].reverse = side;
                      return next;
                    })
                  }
                />
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="mt-10">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-semibold">Rename mappings</h2>
            <p className="mt-1 text-sm text-grayscale-10">
              Preserve data when a field or relation label changes. Use the
              exact entity.field path before and after the rename.
            </p>
          </div>
          <Button
            variant="secondary"
            onClick={() =>
              setRenames((current) => [
                ...current,
                { from: "notes.title", to: "notes.title" },
              ])
            }
          >
            <PlusIcon size={14} />
            Add rename
          </Button>
        </div>
        <div className="mt-4 space-y-2">
          {renames.map((rename, index) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: Rename mappings are local draft rows without IDs.
              key={`${rename.from}-${rename.to}-${index}`}
              className="grid items-center gap-2 rounded-xl border border-grayscale-4 bg-grayscale-2 p-3 md:grid-cols-[1fr_auto_1fr_36px]"
            >
              <Field.Control
                aria-label="Rename from"
                className="font-mono"
                value={rename.from}
                onChange={(event) =>
                  setRenames((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, from: event.target.value }
                        : item,
                    ),
                  )
                }
              />
              <span className="text-xs text-grayscale-9">to</span>
              <Field.Control
                aria-label="Rename to"
                className="font-mono"
                value={rename.to}
                onChange={(event) =>
                  setRenames((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, to: event.target.value }
                        : item,
                    ),
                  )
                }
              />
              <Button
                variant="ghost"
                aria-label="Remove rename"
                onClick={() =>
                  setRenames((current) =>
                    current.filter((_, itemIndex) => itemIndex !== index),
                  )
                }
              >
                <TrashIcon size={14} />
              </Button>
            </div>
          ))}
        </div>
      </section>
      <Dialog.Root
        open={Boolean(plan)}
        onOpenChange={(open) => {
          if (!open) setPlan(undefined);
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop />
          <Dialog.Popup>
            <div className="border-b border-grayscale-4 p-5">
              <Dialog.Title>Review schema changes</Dialog.Title>
              <Dialog.Description className="mt-1">
                This exact plan expires in ten minutes and is rejected if the
                live schema changes first.
              </Dialog.Description>
            </div>
            <div className="overflow-y-auto p-5">
              {plan?.destructive && (
                <div className="mb-4 rounded-lg border border-red-7 bg-red-3 p-3 text-sm text-red-10">
                  <div className="flex gap-3">
                    <WarningIcon className="mt-0.5 shrink-0" size={17} />
                    <span>
                      This plan removes data or changes a constraint. Review
                      each step carefully.
                    </span>
                  </div>
                  <label className="mt-3 flex items-center gap-2 border-t border-red-7/50 pt-3 font-medium">
                    <input
                      type="checkbox"
                      checked={confirmDestructive}
                      onChange={(event) =>
                        setConfirmDestructive(event.target.checked)
                      }
                    />
                    I understand that data can be lost.
                  </label>
                </div>
              )}
              <ol className="space-y-2">
                {plan?.steps.length ? (
                  plan.steps.map((step, index) => (
                    <li
                      // biome-ignore lint/suspicious/noArrayIndexKey: Plan steps are immutable and can repeat descriptions.
                      key={`${step}-${index}`}
                      className="flex gap-3 rounded-lg bg-grayscale-3 p-3 text-sm"
                    >
                      <span className="font-mono text-xs text-grayscale-9">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))
                ) : (
                  <li className="text-sm text-grayscale-10">
                    Superlayer found no changes.
                  </li>
                )}
              </ol>
            </div>
            <div className="flex justify-end gap-2 border-t border-grayscale-4 p-4">
              <Dialog.Close render={<Button variant="secondary" />}>
                Cancel
              </Dialog.Close>
              <Button
                variant={plan?.destructive ? "danger" : "primary"}
                disabled={
                  busy ||
                  !plan?.steps.length ||
                  Boolean(plan?.destructive && !confirmDestructive)
                }
                onClick={apply}
              >
                {busy
                  ? "Applying…"
                  : plan?.destructive
                    ? "Apply destructive changes"
                    : "Apply changes"}
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function RelationSideEditor({
  title,
  side,
  entities,
  onChange,
}: {
  title: string;
  side: LinkSideSpec;
  entities: string[];
  onChange: (side: LinkSideSpec) => void;
}) {
  const controlClass =
    "h-8 rounded-lg border border-grayscale-5 bg-grayscale-1 px-2.5 text-sm outline-none focus:border-accent-8 focus:ring-2 focus:ring-accent-4 dark:bg-grayscale-2";
  return (
    <div className="rounded-lg bg-grayscale-3 p-3">
      <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-grayscale-9">
        {title}
      </p>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_100px]">
        <select
          aria-label={`${title} entity`}
          className={controlClass}
          value={side.entity}
          onChange={(event) =>
            onChange({ ...side, entity: event.target.value })
          }
        >
          {entities.map((entity) => (
            <option key={entity} value={entity}>
              {entity}
            </option>
          ))}
        </select>
        <Field.Control
          aria-label={`${title} label`}
          className="font-mono"
          value={side.label}
          onChange={(event) => onChange({ ...side, label: event.target.value })}
        />
        <select
          aria-label={`${title} cardinality`}
          className={controlClass}
          value={side.has}
          onChange={(event) =>
            onChange({ ...side, has: event.target.value as "one" | "many" })
          }
        >
          <option value="one">one</option>
          <option value="many">many</option>
        </select>
      </div>
    </div>
  );
}
