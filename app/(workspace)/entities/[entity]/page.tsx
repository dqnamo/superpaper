"use client";

import { useParams } from "next/navigation";
import { EntityPage } from "@/components/entity-page";
import { ButtonLink } from "@/components/ui/button";
import { useWorkspace } from "@/components/workspace-provider";
import { undoDeletion } from "@/lib/history/client";

export default function EntityRoute() {
  const { schema, dataClient, user } = useWorkspace();
  const params = useParams<{ entity: string }>();
  const name = params.entity;
  const entity = schema.entities.find((candidate) => candidate.name === name);

  if (!entity) {
    return (
      <div className="grid min-h-72 place-items-center p-6 text-center">
        <div className="max-w-md">
          <h1 className="text-sm font-semibold">Entity not found</h1>
          <p className="mt-1 text-sm text-grayscale-10">
            <code>{name}</code> is not in your schema. It may have been renamed
            or deleted.
          </p>
          <ButtonLink className="mt-4" href="/schema">
            Open the schema builder
          </ButtonLink>
        </div>
      </div>
    );
  }

  return (
    <EntityPage
      key={entity.name}
      entity={entity}
      schema={schema}
      dataClient={dataClient}
      onUndoDelete={(id) => undoDeletion(user.token, id)}
    />
  );
}
