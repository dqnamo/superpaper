"use client";

import { id } from "@superlayer/react";
import { useMemo } from "react";
import type { SchemaSpec } from "@/lib/schema/spec";
import type { DataClient } from "@/lib/superlayer/data-client";
import { browserTimezone, resolveViewQuery } from "./query-template";
import {
  availableSlug,
  parseViewRecord,
  sortViews,
  VIEWS_ENTITY,
  type ViewCreateInput,
  type ViewSpec,
} from "./spec";

const MAX_VIEWS = 500;

const OPTIONAL_FIELDS = ["description", "parameters"] as const;

/**
 * Live-query the caller's saved views.
 *
 * Views live in the tenant data app rather than the control app, so a view
 * created over MCP shows up here without a refetch. Data apps provisioned
 * before views existed are backfilled on the next session, and until then the
 * query simply resolves empty.
 */
export function useViews(dataClient: DataClient): {
  views: ViewSpec[];
  isLoading: boolean;
} {
  const result = dataClient.useQuery({
    [VIEWS_ENTITY]: { $: { limit: MAX_VIEWS } },
  });
  const rows = (
    result.data as Record<string, Record<string, unknown>[]> | undefined
  )?.[VIEWS_ENTITY];
  const views = useMemo(
    () => sortViews((rows ?? []).map(parseViewRecord)),
    [rows],
  );
  return { views, isLoading: Boolean(result.isLoading) && !rows };
}

/**
 * Build the attributes to write.
 *
 * An unset optional field is left out entirely rather than written as null;
 * null is only sent to clear a value the view previously had.
 */
function payload(
  input: ViewCreateInput,
  slug: string,
  previous?: ViewSpec,
): Record<string, unknown> {
  const attributes: Record<string, unknown> = {
    name: input.name,
    slug,
    query: input.query,
    updatedAt: new Date(),
  };
  for (const field of OPTIONAL_FIELDS) {
    const value = input[field];
    if (value !== undefined) attributes[field] = value;
    else if (previous?.[field] !== undefined) attributes[field] = null;
  }
  return attributes;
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
  await dataClient.transact(
    dataClient.tx[VIEWS_ENTITY][id()].update({
      ...payload(input, slug),
      createdAt: new Date(),
    }),
  );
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
  await dataClient.transact(
    dataClient.tx[VIEWS_ENTITY][view.id].update(
      payload(input, input.slug ?? view.slug, view),
    ),
  );
  return input.slug ?? view.slug;
}

export async function deleteView(dataClient: DataClient, view: ViewSpec) {
  await dataClient.transact(dataClient.tx[VIEWS_ENTITY][view.id].delete());
}
