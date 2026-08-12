"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DataClient } from "@/lib/instant/data-client";
import type { SchemaSpec } from "@/lib/schema/spec";
import { createView, updateView } from "@/lib/views/client";
import type {
  QueryTemplate,
  ViewCreateInput,
  ViewParameters,
  ViewSpec,
} from "@/lib/views/spec";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Field } from "./ui/field";

const editorClass =
  "min-h-44 w-full resize-y rounded-lg border border-grayscale-5 bg-grayscale-1 px-3 py-2 font-mono text-xs text-grayscale-12 outline-none focus:border-accent-8 focus:ring-2 focus:ring-accent-4 dark:bg-grayscale-2";

function defaultQuery(entity: string): QueryTemplate {
  return {
    [entity]: {
      $: { limit: 50, order: { serverCreatedAt: "desc" } },
    },
  };
}

function jsonObject(value: string, label: string): Record<string, unknown> {
  const parsed = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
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
  view?: ViewSpec;
  onClose: () => void;
}) {
  const router = useRouter();
  const entity = defaultEntity ?? schema.entities[0]?.name ?? "";
  const [name, setName] = useState(view?.name ?? "");
  const [description, setDescription] = useState(view?.description ?? "");
  const [querySource, setQuerySource] = useState(() =>
    JSON.stringify(view?.query ?? defaultQuery(entity), null, 2),
  );
  const [parametersSource, setParametersSource] = useState(() =>
    JSON.stringify(view?.parameters ?? {}, null, 2),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const query = jsonObject(querySource, "Query") as QueryTemplate;
      const parameters = jsonObject(
        parametersSource,
        "Parameters",
      ) as ViewParameters;
      const input: ViewCreateInput = {
        name: name.trim(),
        description: description.trim() || undefined,
        query,
        parameters: Object.keys(parameters).length > 0 ? parameters : undefined,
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
                Save one InstantQL query. Parameter references are resolved
                immediately before the page queries InstantDB.
              </Dialog.Description>
            </div>
            <div className="space-y-4 overflow-y-auto p-5">
              <Field.Root>
                <Field.Label>Name</Field.Label>
                <Field.Control
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Tasks due today"
                  required
                />
              </Field.Root>
              <Field.Root>
                <Field.Label>Description</Field.Label>
                <Field.Control
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Optional"
                />
              </Field.Root>
              <Field.Root>
                <Field.Label>InstantQL query</Field.Label>
                <textarea
                  aria-label="InstantQL query"
                  className={editorClass}
                  value={querySource}
                  onChange={(event) => setQuerySource(event.target.value)}
                  spellCheck={false}
                />
                <Field.Description>
                  Use a complete value such as{" "}
                  <code>{`{ "$param": "system.today.start" }`}</code> for a
                  dynamic value.
                </Field.Description>
              </Field.Root>
              <Field.Root>
                <Field.Label>Parameter defaults</Field.Label>
                <textarea
                  aria-label="Parameter defaults"
                  className={`${editorClass} min-h-24`}
                  value={parametersSource}
                  onChange={(event) => setParametersSource(event.target.value)}
                  spellCheck={false}
                />
                <Field.Description>
                  Reference these values as <code>input.name</code>. Leave this
                  as an empty object when the view has no inputs.
                </Field.Description>
              </Field.Root>
              {error && (
                <p role="alert" className="text-sm text-red-10">
                  {error}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-grayscale-4 p-4">
              <Dialog.Close
                render={<Button type="button" variant="secondary" />}
              >
                Cancel
              </Dialog.Close>
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : view ? "Save changes" : "Create view"}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
