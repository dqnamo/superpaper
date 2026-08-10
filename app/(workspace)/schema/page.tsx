"use client";

import { SchemaPage } from "@/components/schema-page";
import { useWorkspace } from "@/components/workspace-provider";

export default function SchemaRoute() {
  const { schema, user, setSchema } = useWorkspace();
  return (
    <SchemaPage
      schema={schema}
      refreshToken={user.refresh_token}
      onSchemaChange={setSchema}
    />
  );
}
