"use client";

import { NotePencilIcon, TrashIcon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { undoDeletion } from "@/lib/history/client";
import { deleteView, useViews } from "@/lib/views/client";
import { browserTimezone, resolveViewQuery } from "@/lib/views/query-template";
import type { ViewSpec } from "@/lib/views/spec";
import { EntityPage } from "./entity-page";
import { Button, ButtonLink } from "./ui/button";
import { AlertDialog } from "./ui/dialog";
import { Spinner } from "./ui/status";
import { ViewDialog } from "./view-dialog";
import { useWorkspace } from "./workspace-provider";

function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-72 place-items-center p-6 text-center">
      <div className="max-w-md">
        <h1 className="text-sm font-semibold">{title}</h1>
        <p className="mt-1 text-sm text-grayscale-10">{children}</p>
        <ButtonLink className="mt-4" href="/">
          Back to your data
        </ButtonLink>
      </div>
    </div>
  );
}

export function ViewPage({ slug }: { slug: string }) {
  const { dataClient } = useWorkspace();
  const { views, isLoading } = useViews(dataClient);
  const view = views.find((candidate) => candidate.slug === slug);

  if (isLoading) {
    return (
      <div className="grid min-h-72 place-items-center">
        <Spinner className="size-5" />
      </div>
    );
  }
  if (!view) {
    return (
      <Panel title="View not found">
        No saved view has the slug <code>{slug}</code>. It may have been renamed
        or deleted.
      </Panel>
    );
  }
  return <ResolvedView key={view.id} view={view} />;
}

function ResolvedView({ view }: { view: ViewSpec }) {
  const { schema, dataClient, user } = useWorkspace();
  const { views } = useViews(dataClient);
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState("");
  let resolved: ReturnType<typeof resolveViewQuery>;
  try {
    resolved = resolveViewQuery(schema, view.query, view.parameters, {
      timezone: browserTimezone(),
    });
  } catch (caught) {
    return (
      <Panel title="This view query is invalid">
        {caught instanceof Error
          ? caught.message
          : "The query could not be resolved."}
      </Panel>
    );
  }
  const entity = schema.entities.find(
    (candidate) => candidate.name === resolved.entity,
  );

  if (!entity) {
    return (
      <Panel title="This view points at a missing entity">
        <code>{resolved.entity}</code> is no longer in your schema. Edit the
        view or recreate the entity to use it again.
      </Panel>
    );
  }

  async function remove() {
    try {
      setError("");
      await deleteView(dataClient, view);
      setConfirmingDelete(false);
      router.push("/");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not delete the view.",
      );
    }
  }

  return (
    <>
      {error && (
        <p
          role="alert"
          className="m-5 rounded-lg border border-red-7 bg-red-3 px-3 py-2 text-sm text-red-10 md:mx-8"
        >
          {error}
        </p>
      )}
      <EntityPage
        entity={entity}
        schema={schema}
        dataClient={dataClient}
        view={view}
        viewQuery={resolved.query}
        onUndoDelete={(id) => undoDeletion(user.token, id)}
        viewActions={
          <>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <NotePencilIcon size={14} />
              Edit view
            </Button>
            <Button
              variant="ghost"
              aria-label="Delete view"
              onClick={() => setConfirmingDelete(true)}
            >
              <TrashIcon size={14} />
            </Button>
          </>
        }
      />
      {editing && (
        <ViewDialog
          open
          schema={schema}
          dataClient={dataClient}
          existingViews={views}
          view={view}
          onClose={() => setEditing(false)}
        />
      )}
      <AlertDialog.Root
        open={confirmingDelete}
        onOpenChange={(open) => {
          if (!open) setConfirmingDelete(false);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Backdrop />
          <AlertDialog.Popup>
            <div className="p-5">
              <AlertDialog.Title>Delete this view?</AlertDialog.Title>
              <AlertDialog.Description className="mt-2">
                This removes the saved query only. Every record in{" "}
                {resolved.entity} is left untouched.
              </AlertDialog.Description>
            </div>
            <div className="flex justify-end gap-2 border-t border-grayscale-4 p-4">
              <AlertDialog.Close render={<Button variant="secondary" />}>
                Cancel
              </AlertDialog.Close>
              <Button variant="danger" onClick={remove}>
                Delete view
              </Button>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  );
}
