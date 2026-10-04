"use client";

import { id } from "@superlayer/react";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { SchemaSpec } from "@/lib/schema/spec";
import { STARTER_SCHEMA } from "@/lib/schema/starter";
import {
  createDataClient,
  type DataClient,
} from "@/lib/superlayer/data-client";
import { VIEWS_ENTITY } from "@/lib/views/spec";
import { AppShell } from "./app-shell";
import { type AuthActions, AuthScreen } from "./auth-screen";
import { EntityPage } from "./entity-page";
import { ConsentCard, type ConsentRequest } from "./oauth-consent";
import { SchemaPage } from "./schema-page";
import { SettingsPage } from "./settings-page";
import { ViewPage } from "./view-page";
import {
  type WorkspaceSession,
  WorkspaceSessionProvider,
} from "./workspace-provider";

const mockAuth: AuthActions = {
  sendMagicCode: async () => {},
  signInWithMagicCode: async () => {},
};

const consentFixtures: Record<string, ConsentRequest> = {
  web: {
    clientName: "Claude",
    destination: { kind: "web", host: "claude.ai" },
    scopes: ["schema:read", "data:read"],
  },
  loopback: {
    clientName: "Claude Code",
    destination: { kind: "loopback", host: "localhost:33418" },
    scopes: ["schema:read", "schema:write", "data:read", "data:write"],
  },
  app: {
    destination: { kind: "app", scheme: "cursor" },
    scopes: ["data:read"],
  },
};

type FakeRecord = { id: string; [key: string]: unknown };
type FakeTransaction = {
  operation: "update" | "delete" | "link" | "unlink";
  entity: string;
  id: string;
  value?: Record<string, unknown>;
};

const linkedNoteId = "11111111-1111-4111-8111-111111111111";
const linkedTaskId = "22222222-2222-4222-8222-222222222222";

function linkedRecordsFixture(): Record<string, FakeRecord[]> {
  const note = { id: linkedNoteId, title: "Linked note" };
  const task = { id: linkedTaskId, title: "Linked task" };
  return {
    notes: [
      {
        ...note,
        body: "Relationship destination",
        tags: [],
        tasks: [task],
      },
    ],
    tasks: [
      {
        ...task,
        details: "Relationship source",
        status: "todo",
        tags: [],
        note,
      },
    ],
    tags: [],
  };
}

const savedViewId = "33333333-3333-4333-8333-333333333333";

function savedViewFixture(): Record<string, FakeRecord[]> {
  return {
    [VIEWS_ENTITY]: [
      {
        id: savedViewId,
        name: "Open tasks",
        slug: "open-tasks",
        description: "Everything still to do",
        query: {
          tasks: {
            $: {
              where: { status: "todo" },
              fields: ["id", "title", "status"],
            },
          },
        },
      },
    ],
    tasks: [
      {
        id: "44444444-4444-4444-8444-444444444444",
        title: "Still open",
        status: "todo",
        tags: [],
      },
      {
        id: "55555555-5555-4555-8555-555555555555",
        title: "Already finished",
        status: "done",
        tags: [],
      },
    ],
  };
}

function transactionBuilder() {
  return new Proxy(
    {},
    {
      get: (_target, entity: string) =>
        new Proxy(
          {},
          {
            get: (_records, recordId: string) => ({
              update: (value: Record<string, unknown>): FakeTransaction => ({
                operation: "update",
                entity,
                id: recordId,
                value,
              }),
              delete: (): FakeTransaction => ({
                operation: "delete",
                entity,
                id: recordId,
              }),
              link: (value: Record<string, unknown>): FakeTransaction => ({
                operation: "link",
                entity,
                id: recordId,
                value,
              }),
              unlink: (value: Record<string, unknown>): FakeTransaction => ({
                operation: "unlink",
                entity,
                id: recordId,
                value,
              }),
            }),
          },
        ),
    },
  );
}

function fakeDataClient(
  records: React.RefObject<Record<string, FakeRecord[]>>,
  refresh: () => void,
  queryError: boolean,
): DataClient {
  return {
    auth: { signOut: async () => {} },
    tx: transactionBuilder(),
    transact: async (input: FakeTransaction | FakeTransaction[]) => {
      for (const transaction of Array.isArray(input) ? input : [input]) {
        const entityRecords = records.current[transaction.entity] ?? [];
        if (transaction.operation === "update") {
          const existing = entityRecords.find(
            (record) => record.id === transaction.id,
          );
          if (existing) Object.assign(existing, transaction.value);
          else entityRecords.push({ id: transaction.id, ...transaction.value });
          records.current[transaction.entity] = entityRecords;
        }
        if (transaction.operation === "delete") {
          records.current[transaction.entity] = entityRecords.filter(
            (record) => record.id !== transaction.id,
          );
        }
      }
      refresh();
      return {};
    },
    useQuery: (query: Record<string, any> | null) => {
      const data = Object.fromEntries(
        Object.entries(query ?? {}).map(([entity, definition]) => {
          let items = [...(records.current[entity] ?? [])];
          const options = definition.$ ?? {};
          if (options.where) {
            items = items.filter((record) =>
              Object.entries(options.where).every(([field, expected]) => {
                if (
                  expected &&
                  typeof expected === "object" &&
                  "$ilike" in expected
                ) {
                  return String(record[field] ?? "")
                    .toLowerCase()
                    .includes(
                      String(expected.$ilike).replaceAll("%", "").toLowerCase(),
                    );
                }
                return record[field] === expected;
              }),
            );
          }
          const [sortField, direction] = Object.entries(
            options.order ?? {},
          )[0] ?? [undefined, undefined];
          if (sortField) {
            items.sort((left, right) =>
              String(left[sortField]).localeCompare(String(right[sortField])),
            );
            if (direction === "desc") items.reverse();
          }
          return [
            entity,
            items.slice(
              options.offset ?? 0,
              (options.offset ?? 0) + (options.limit ?? items.length),
            ),
          ];
        }),
      );
      return {
        data,
        isLoading: false,
        error: queryError ? new Error("Data app unavailable.") : undefined,
      };
    },
  } as unknown as DataClient;
}

function SuperlayerClientProbe({
  appId,
  refreshToken,
  probeTitle,
}: {
  appId: string;
  refreshToken: string;
  probeTitle: string;
}) {
  const client = useMemo(() => createDataClient(appId), [appId]);
  const [noteId] = useState(id);
  const [signedIn, setSignedIn] = useState(false);
  const [status, setStatus] = useState("Connecting to Superlayer…");
  const writeStarted = useRef(false);
  const query = client.useQuery(
    signedIn
      ? {
          notes: {
            $: { limit: 50, offset: 0 },
            tags: {},
            tasks: {},
          },
        }
      : null,
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await client.auth.signInWithToken(refreshToken);
        if (active) {
          setSignedIn(true);
          setStatus("Loading the initial live query…");
        }
      } catch (error) {
        if (active)
          setStatus(
            error instanceof Error
              ? error.message
              : "Superlayer client failed.",
          );
      }
    })();
    return () => {
      active = false;
    };
  }, [client, refreshToken]);

  useEffect(() => {
    if (query.error) setStatus(query.error.message);
    const notes = query.data?.notes as
      | Array<{ id: string; title?: string }>
      | undefined;
    if (notes?.some((note) => note.id === noteId)) {
      setStatus("Superlayer client CRUD passed");
      return;
    }
    if (signedIn && !query.isLoading && !query.error && !writeStarted.current) {
      writeStarted.current = true;
      setStatus("Initial query passed; syncing a transaction…");
      client
        .transact(
          client.tx.notes[noteId].update({
            title: probeTitle,
            createdAt: new Date(),
            updatedAt: new Date(),
          }),
        )
        .catch((error) =>
          setStatus(
            error instanceof Error
              ? error.message
              : "Superlayer client failed.",
          ),
        );
    }
  }, [
    client,
    noteId,
    probeTitle,
    query.data,
    query.error,
    query.isLoading,
    signedIn,
  ]);

  return <main className="p-8">{status}</main>;
}

export function E2EHarness({
  view,
  entity,
  queryError = false,
  appId,
  refreshToken,
  probeTitle = "Browser local-first probe",
  seedRelations = false,
  viewSlug = "open-tasks",
  redirect = "web",
}: {
  view:
    | "auth"
    | "schema"
    | "entity"
    | "settings"
    | "client"
    | "view"
    | "consent";
  entity?: string;
  queryError?: boolean;
  appId?: string;
  refreshToken?: string;
  probeTitle?: string;
  seedRelations?: boolean;
  viewSlug?: string;
  redirect?: string;
}) {
  const [schema, setSchema] = useState<SchemaSpec>(() =>
    structuredClone(STARTER_SCHEMA),
  );
  const records = useRef<Record<string, FakeRecord[]>>(
    view === "view"
      ? savedViewFixture()
      : seedRelations
        ? linkedRecordsFixture()
        : {},
  );
  const [, refresh] = useReducer((value) => value + 1, 0);
  const dataClient = useMemo(
    () => fakeDataClient(records, refresh, queryError),
    [queryError],
  );

  if (view === "client") {
    if (!appId || !refreshToken)
      return (
        <main className="p-8">Missing Superlayer client credentials.</main>
      );
    return (
      <SuperlayerClientProbe
        appId={appId}
        refreshToken={refreshToken}
        probeTitle={probeTitle}
      />
    );
  }
  if (view === "auth") return <AuthScreen auth={mockAuth} />;
  if (view === "consent")
    return (
      <ConsentCard
        email="test@superpaper.dev"
        request={consentFixtures[redirect] ?? consentFixtures.web}
        onDecide={() => {}}
      />
    );

  const session: WorkspaceSession = {
    user: {
      id: "e2e-user",
      email: "test@superpaper.dev",
      refresh_token: "e2e-refresh-token",
    },
    schema,
    dataClient,
    setSchema,
  };
  const entitySpec =
    schema.entities.find((candidate) => candidate.name === entity) ??
    schema.entities[0];

  return (
    <WorkspaceSessionProvider value={session}>
      <AppShell>
        {view === "schema" && (
          <SchemaPage
            schema={schema}
            refreshToken={session.user.refresh_token}
            onSchemaChange={setSchema}
          />
        )}
        {view === "settings" && (
          <SettingsPage user={session.user} onAccountDeleted={() => {}} />
        )}
        {view === "entity" && entitySpec && (
          <EntityPage
            key={entitySpec.name}
            entity={entitySpec}
            schema={schema}
            dataClient={dataClient}
          />
        )}
        {view === "view" && <ViewPage slug={viewSlug} />}
      </AppShell>
    </WorkspaceSessionProvider>
  );
}
