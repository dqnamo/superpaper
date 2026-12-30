import {
  AlertTriangleIcon,
  ArrowRightIcon,
  DatabaseIcon,
  DeleteDustbin01Icon,
  LinkChainHorizontalIcon,
  PlusIcon,
} from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import { Fragment, useMemo, useState } from "react";
import { cn } from "@/helpers/classname-helper";
import { apiRequest } from "@/lib/api-client";
import type {
  FieldSpec,
  LinkSideSpec,
  RenameSpec,
  SchemaPlan,
  SchemaSpec,
} from "@/lib/schema/spec";
import { FIELD_TYPES } from "@/lib/schema/spec";
import { Button, IconButton } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Dialog } from "./ui/dialog";
import { Field, inlineControl } from "./ui/field";
import { ErrorNote, Page } from "./ui/page";
import { inlineTrigger, StringSelect } from "./ui/select";

const blankField = (): FieldSpec => ({
  name: "field",
  type: "string",
  optional: true,
  indexed: false,
  unique: false,
});

const FLAGS = ["optional", "indexed", "unique"] as const;

/** One field per row; on a phone, each row folds into two lines. */
const FIELD_GRID =
  "grid grid-cols-[minmax(0,1fr)_7rem_1.75rem] items-center gap-x-2 md:grid-cols-[minmax(0,1fr)_8rem_repeat(3,4.5rem)_1.75rem]";

/** A bordered box of rows, with a line between each. */
const BOX = "divide-y overflow-hidden rounded-xl border";

function DeleteButton(props: React.ComponentProps<typeof IconButton>) {
  return (
    <IconButton className="hover:bg-red-3 hover:text-red-11" {...props}>
      <PikaIcon icon={DeleteDustbin01Icon} size={14} />
    </IconButton>
  );
}

/** A part of the schema page: its title, what it is, and a way to add one. */
function SchemaSection({
  title,
  intro,
  action,
  children,
}: {
  title: string;
  intro: string;
  action: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-12">
      <div className="flex items-end justify-between gap-4">
        <div className="max-w-md">
          <h2 className="text-sm font-medium leading-6">{title}</h2>
          <p className="text-sm leading-6 text-grayscale-11 text-pretty">
            {intro}
          </p>
        </div>
        {action}
      </div>
      <div className="mt-4 empty:hidden">{children}</div>
    </section>
  );
}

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

  const entityNames = draft.entities.map((entity) => entity.name);

  return (
    <Page
      title="Schema"
      intro="Entities become pages in the sidebar. Preview every migration before it changes your data."
      actions={
        <>
          <Button
            variant="quiet"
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
        </>
      }
    >
      {error && <ErrorNote className="mt-6">{error}</ErrorNote>}
      <div className="mt-8 space-y-4">
        {draft.entities.map((entity, entityIndex) => (
          <section
            // biome-ignore lint/suspicious/noArrayIndexKey: Draft entities have no persisted IDs, and a key from the name would drop focus while typing it.
            key={entityIndex}
            className={BOX}
          >
            <div className="flex h-12 items-center gap-1.5 pr-3 pl-4">
              <PikaIcon
                icon={DatabaseIcon}
                size={16}
                className="shrink-0 text-grayscale-9"
              />
              <Field.Control
                aria-label="Entity name"
                className={cn(inlineControl, "max-w-60 font-medium")}
                value={entity.name}
                onChange={(event) =>
                  updateEntity(entityIndex, (item) => {
                    item.name = event.target.value;
                  })
                }
              />
              <span className="mr-1 ml-auto shrink-0 whitespace-nowrap font-mono text-[11px] text-grayscale-9">
                {entity.fields.length}{" "}
                {entity.fields.length === 1 ? "field" : "fields"}
              </span>
              <DeleteButton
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
              />
            </div>
            <div
              aria-hidden="true"
              className={cn(
                FIELD_GRID,
                "h-8 pr-3 pl-4 font-mono text-[11px] text-grayscale-9 max-md:hidden",
              )}
            >
              <span className="pl-2">field</span>
              <span className="pl-2">type</span>
              {FLAGS.map((flag) => (
                <span key={flag} className="text-center">
                  {flag}
                </span>
              ))}
            </div>
            {entity.fields.map((field, fieldIndex) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: Draft fields have no persisted IDs, and a key from the name would drop focus while typing it.
                key={fieldIndex}
                className={cn(FIELD_GRID, "py-1 pr-3 pl-4")}
              >
                <Field.Control
                  aria-label="Field name"
                  className={inlineControl}
                  value={field.name}
                  onChange={(event) =>
                    updateEntity(entityIndex, (item) => {
                      item.fields[fieldIndex].name = event.target.value;
                    })
                  }
                />
                <StringSelect
                  label={`Type of ${field.name}`}
                  value={field.type}
                  options={FIELD_TYPES}
                  onChange={(type) =>
                    updateEntity(entityIndex, (item) => {
                      item.fields[fieldIndex].type = type;
                    })
                  }
                  className={cn(inlineTrigger, "text-grayscale-11")}
                />
                <div className="flex gap-5 px-2 py-1.5 max-md:order-last max-md:col-span-full md:contents">
                  {FLAGS.map((flag) => (
                    // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders the control
                    <label
                      key={flag}
                      className="flex cursor-pointer items-center justify-center gap-2 text-xs text-grayscale-10 md:h-8"
                    >
                      <Checkbox
                        checked={field[flag]}
                        onCheckedChange={(checked) =>
                          updateEntity(entityIndex, (item) => {
                            item.fields[fieldIndex][flag] = checked;
                            if (flag === "unique" && checked)
                              item.fields[fieldIndex].indexed = true;
                          })
                        }
                      />
                      <span className="md:sr-only">{flag}</span>
                    </label>
                  ))}
                </div>
                <DeleteButton
                  aria-label={`Delete ${field.name}`}
                  onClick={() =>
                    updateEntity(entityIndex, (item) => {
                      item.fields.splice(fieldIndex, 1);
                    })
                  }
                />
              </div>
            ))}
            <div className="px-3 py-1.5">
              <Button
                variant="quiet"
                className="px-3"
                onClick={() =>
                  updateEntity(entityIndex, (item) =>
                    item.fields.push(blankField()),
                  )
                }
              >
                <PikaIcon icon={PlusIcon} size={14} />
                Add field
              </Button>
            </div>
          </section>
        ))}
        <Button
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
          <PikaIcon icon={PlusIcon} size={14} />
          Add entity
        </Button>
      </div>
      <SchemaSection
        title="Relations"
        intro="Links connect records across entity pages."
        action={
          <Button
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
            <PikaIcon icon={PlusIcon} size={14} />
            Add relation
          </Button>
        }
      >
        {draft.links.length > 0 && (
          <div className={BOX}>
            {draft.links.map((link, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: Draft relations have no persisted IDs, and a key from the name would drop focus while typing it.
                key={index}
                className="grid grid-cols-[minmax(0,1fr)_1.75rem] items-start gap-x-2 gap-y-1 py-2 pr-3 pl-4 lg:grid-cols-[13rem_minmax(0,1fr)_1.75rem]"
              >
                <div className="flex items-center gap-1.5">
                  <PikaIcon
                    icon={LinkChainHorizontalIcon}
                    size={16}
                    className="shrink-0 text-grayscale-9"
                  />
                  <Field.Control
                    className={cn(inlineControl, "font-medium")}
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
                </div>
                <div className="space-y-1 max-lg:order-last max-lg:col-span-full">
                  {(["forward", "reverse"] as const).map((direction) => (
                    <RelationSideEditor
                      key={direction}
                      title={direction === "forward" ? "Forward" : "Reverse"}
                      side={link[direction]}
                      entities={entityNames}
                      onChange={(side) =>
                        setDraft((current) => {
                          const next = structuredClone(current);
                          next.links[index][direction] = side;
                          return next;
                        })
                      }
                    />
                  ))}
                </div>
                <div className="flex h-8 items-center">
                  <DeleteButton
                    aria-label={`Delete ${link.name}`}
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        links: current.links.filter(
                          (_, itemIndex) => itemIndex !== index,
                        ),
                      }))
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </SchemaSection>
      <SchemaSection
        title="Rename mappings"
        intro="Preserve data when a field or relation label changes. Use the exact entity.field path before and after the rename."
        action={
          <Button
            onClick={() =>
              setRenames((current) => [
                ...current,
                { from: "notes.title", to: "notes.title" },
              ])
            }
          >
            <PikaIcon icon={PlusIcon} size={14} />
            Add rename
          </Button>
        }
      >
        {renames.length > 0 && (
          <div className={BOX}>
            {renames.map((rename, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: Rename mappings are local draft rows without IDs.
                key={index}
                className="flex items-center gap-1.5 py-1 pr-3 pl-2.5"
              >
                {(["from", "to"] as const).map((end) => (
                  <Fragment key={end}>
                    {end === "to" && (
                      <PikaIcon
                        icon={ArrowRightIcon}
                        size={14}
                        className="shrink-0 text-grayscale-9"
                      />
                    )}
                    <Field.Control
                      aria-label={`Rename ${end}`}
                      className={cn(inlineControl, "font-mono text-xs")}
                      value={rename[end]}
                      onChange={(event) => {
                        const { value } = event.target;
                        setRenames((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index
                              ? { ...item, [end]: value }
                              : item,
                          ),
                        );
                      }}
                    />
                  </Fragment>
                ))}
                <DeleteButton
                  aria-label="Remove rename"
                  onClick={() =>
                    setRenames((current) =>
                      current.filter((_, itemIndex) => itemIndex !== index),
                    )
                  }
                />
              </div>
            ))}
          </div>
        )}
      </SchemaSection>
      <Dialog.Root
        open={Boolean(plan)}
        onOpenChange={(open) => {
          if (!open) setPlan(undefined);
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop />
          <Dialog.Popup>
            <div className="border-b px-5 py-4">
              <Dialog.Title>Review schema changes</Dialog.Title>
              <Dialog.Description className="mt-1">
                This exact plan expires in ten minutes and is rejected if the
                live schema changes first.
              </Dialog.Description>
            </div>
            <div className="overflow-y-auto p-5">
              {plan?.destructive && (
                <div className="mb-5 rounded-xl bg-red-2 p-3.5 text-sm text-red-11">
                  <div className="flex gap-3">
                    <PikaIcon
                      icon={AlertTriangleIcon}
                      className="mt-0.5 shrink-0"
                      size={16}
                    />
                    <span>
                      This plan removes data or changes a constraint. Review
                      each step carefully.
                    </span>
                  </div>
                  {/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders the control */}
                  <label className="mt-3 flex cursor-pointer items-center gap-2.5 border-t border-red-4 pt-3 font-medium">
                    <Checkbox
                      checked={confirmDestructive}
                      onCheckedChange={(checked) =>
                        setConfirmDestructive(checked)
                      }
                    />
                    I understand that data can be lost.
                  </label>
                </div>
              )}
              <ol className="divide-y">
                {plan?.steps.length ? (
                  plan.steps.map((step, index) => (
                    <li
                      // biome-ignore lint/suspicious/noArrayIndexKey: Plan steps are immutable and can repeat descriptions.
                      key={`${step}-${index}`}
                      className="flex items-baseline gap-3 py-2.5 text-sm first:pt-0 last:pb-0"
                    >
                      <span className="font-mono text-[11px] text-grayscale-9">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))
                ) : (
                  <li className="text-sm text-grayscale-10">
                    No changes found.
                  </li>
                )}
              </ol>
            </div>
            <Dialog.Actions>
              <Dialog.Close render={<Button variant="quiet" />}>
                Cancel
              </Dialog.Close>
              <Button
                variant={plan?.destructive ? "danger" : "light"}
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
            </Dialog.Actions>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </Page>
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
  const word = "shrink-0 text-grayscale-9";
  // Reads as a sentence: "Each tasks has one called note".
  return (
    <div className="flex flex-wrap items-center gap-x-1 text-sm">
      <span className={cn(word, "max-sm:hidden")}>Each</span>
      <StringSelect
        label={`${title} entity`}
        value={side.entity}
        options={entities}
        onChange={(entity) => onChange({ ...side, entity })}
        className={cn(inlineTrigger, "max-w-36")}
      />
      <span className={word}>has</span>
      <StringSelect
        label={`${title} cardinality`}
        value={side.has}
        options={["one", "many"]}
        onChange={(has) => onChange({ ...side, has })}
        className={inlineTrigger}
      />
      <span className={word}>called</span>
      <Field.Control
        aria-label={`${title} label`}
        className={cn(inlineControl, "w-20 sm:w-32")}
        value={side.label}
        onChange={(event) => onChange({ ...side, label: event.target.value })}
      />
    </div>
  );
}
