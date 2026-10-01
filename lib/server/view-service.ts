import "server-only";
import { id } from "@superlayer/admin";
import { resolveViewQuery } from "@/lib/views/query-template";
import {
  parseViewRecord,
  slugify,
  sortViews,
  VIEWS_ENTITY,
  type ViewSpec,
  ViewValidationError,
  viewCreateSchema,
  viewUpdateSchema,
} from "@/lib/views/spec";
import { HttpError } from "./control";
import { normalizeDataQuery, queryDataWithDb } from "./data-service";
import { getLiveSchema } from "./schema-service";
import { tenantDb } from "./tenant";

const MAX_VIEWS = 500;

/** View problems are caller mistakes, not server faults. */
function asHttpError<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof ViewValidationError) {
      throw new HttpError(400, error.message);
    }
    throw error;
  }
}

function withoutUndefined(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined),
  );
}

async function readViews(userId: string): Promise<ViewSpec[]> {
  const db = await tenantDb(userId);
  const result = await db.query({
    [VIEWS_ENTITY]: { $: { limit: MAX_VIEWS, order: { createdAt: "desc" } } },
  });
  const rows =
    (result as Record<string, Record<string, unknown>[]>)[VIEWS_ENTITY] ?? [];
  return sortViews(rows.map(parseViewRecord));
}

export async function listViews(userId: string): Promise<ViewSpec[]> {
  return readViews(userId);
}

export async function getView(userId: string, slug: string): Promise<ViewSpec> {
  const db = await tenantDb(userId);
  const result = await db.query({
    [VIEWS_ENTITY]: { $: { where: { slug }, limit: 1 } },
  });
  const row = (result as Record<string, Record<string, unknown>[]>)[
    VIEWS_ENTITY
  ]?.[0];
  if (!row) throw new HttpError(404, `Unknown view: ${slug}`);
  return parseViewRecord(row);
}

async function assertSlugAvailable(userId: string, slug: string) {
  const db = await tenantDb(userId);
  const result = await db.query({
    [VIEWS_ENTITY]: { $: { where: { slug }, limit: 1 } },
  });
  const taken = (result as Record<string, unknown[]>)[VIEWS_ENTITY]?.length;
  if (taken) {
    throw new HttpError(409, `A view named "${slug}" already exists.`);
  }
}

export async function createView(
  userId: string,
  input: unknown,
): Promise<ViewSpec> {
  const parsed = viewCreateSchema.parse(input);
  const schema = await getLiveSchema(userId);
  asHttpError(() => {
    const resolved = resolveViewQuery(schema, parsed.query, parsed.parameters);
    normalizeDataQuery(schema, resolved.query);
  });

  let slug: string;
  if (parsed.slug) {
    slug = parsed.slug;
    await assertSlugAvailable(userId, slug);
  } else {
    const base = asHttpError(() => slugify(parsed.name));
    const taken = new Set((await readViews(userId)).map((view) => view.slug));
    slug = base;
    for (let suffix = 2; taken.has(slug); suffix += 1) {
      slug = `${base}-${suffix}`;
    }
  }

  const db = await tenantDb(userId);
  const now = new Date();
  await db.transact(
    db.tx[VIEWS_ENTITY][id()].update(
      withoutUndefined({
        name: parsed.name,
        slug,
        description: parsed.description,
        query: parsed.query,
        parameters: parsed.parameters,
        createdAt: now,
        updatedAt: now,
      }),
    ),
  );
  return getView(userId, slug);
}

export async function updateView(
  userId: string,
  slug: string,
  input: unknown,
): Promise<ViewSpec> {
  const parsed = viewUpdateSchema.parse(input);
  const current = await getView(userId, slug);
  const schema = await getLiveSchema(userId);

  const nextQuery = parsed.query ?? current.query;
  const nextParameters =
    parsed.parameters === null
      ? undefined
      : (parsed.parameters ?? current.parameters);
  asHttpError(() => {
    const resolved = resolveViewQuery(schema, nextQuery, nextParameters);
    normalizeDataQuery(schema, resolved.query);
  });

  let nextSlug = current.slug;
  if (parsed.slug && parsed.slug !== current.slug) {
    await assertSlugAvailable(userId, parsed.slug);
    nextSlug = parsed.slug;
  }

  const db = await tenantDb(userId);
  await db.transact(
    db.tx[VIEWS_ENTITY][current.id].update(
      withoutUndefined({
        name: parsed.name,
        slug: nextSlug === current.slug ? undefined : nextSlug,
        description: parsed.description,
        query: parsed.query,
        parameters: parsed.parameters,
        updatedAt: new Date(),
      }),
    ),
  );
  return getView(userId, nextSlug);
}

export async function deleteView(
  userId: string,
  slug: string,
): Promise<{ slug: string; deleted: true }> {
  const view = await getView(userId, slug);
  const db = await tenantDb(userId);
  await db.transact(db.tx[VIEWS_ENTITY][view.id].delete());
  return { slug, deleted: true };
}

export async function runView(
  userId: string,
  slug: string,
  options: {
    params?: Record<string, unknown>;
    timezone?: string;
  } = {},
) {
  const view = await getView(userId, slug);
  const schema = await getLiveSchema(userId);
  const resolved = asHttpError(() =>
    resolveViewQuery(schema, view.query, view.parameters, {
      params: options.params,
      timezone: options.timezone,
    }),
  );
  const result = await queryDataWithDb(
    schema,
    await tenantDb(userId),
    resolved.query,
  );
  return {
    view,
    query: normalizeDataQuery(schema, resolved.query),
    data: result.data,
  };
}
