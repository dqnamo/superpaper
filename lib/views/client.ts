"use client";

import type { DataClient } from "@/lib/data/client";
import { newId } from "@/lib/data/ids";
import type { SchemaSpec } from "@/lib/schema/spec";
import { browserTimezone, resolveViewQuery } from "./query-template";
import { availableSlug, type ViewCreateInput, type ViewSpec } from "./spec";

/**
 * Live saved views. They are synced with the rest of the workspace, so a
 * view created over MCP shows up here without a refetch.
 */
export function useViews(dataClient: DataClient): {
  views: ViewSpec[];
  isLoading: boolean;
} {
  return dataClient.useViews();
}

function payload(id: string, input: ViewCreateInput, slug: string) {
  return {
    id,
    name: input.name,
    slug,
    query: input.query,
    // Unset optional fields are omitted; the mutator stores them as null.
    ...(input.description !== undefined
      ? { description: input.description }
      : {}),
    ...(input.parameters !== undefined ? { parameters: input.parameters } : {}),
  };
}

export async function createView(
  dataClient: DataClient,
  schema: SchemaSpec,
  existing: ViewSpec[],
  input: ViewCreateInput,
): Promise<string> {
  resolveViewQuery(schema, input.query, input.parameters, {
    timezone: browserTimezone(),
  });
  const slug = input.slug ?? availableSlug(existing, input.name);
  await dataClient.saveView(payload(newId(), input, slug) as never);
  return slug;
}

export async function updateView(
  dataClient: DataClient,
  schema: SchemaSpec,
  view: ViewSpec,
  input: ViewCreateInput,
): Promise<string> {
  resolveViewQuery(schema, input.query, input.parameters, {
    timezone: browserTimezone(),
  });
  const slug = input.slug ?? view.slug;
  await dataClient.saveView(payload(view.id, input, slug) as never);
  return slug;
}

export async function deleteView(dataClient: DataClient, view: ViewSpec) {
  await dataClient.deleteView(view.id);
}
