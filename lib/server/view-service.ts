import "server-only";
import { MAX_RESPONSE_BYTES } from "@/lib/data/query";
import { resolveViewQuery } from "@/lib/views/query-template";
import {
  parseViewRecord,
  slugify,
  sortViews,
  type ViewSpec,
  ViewValidationError,
  viewCreateSchema,
  viewUpdateSchema,
} from "@/lib/views/spec";
import { HttpError } from "./control";
import { normalizeDataQuery, runQuery } from "./data-service";
import { sql } from "./db";
import { getLiveSchema } from "./schema-service";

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

type ViewRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  query: unknown;
  parameters: unknown;
  createdAt: Date;
  updatedAt: Date;
};

function toSpec(row: ViewRow): ViewSpec {
  return parseViewRecord(row as unknown as Record<string, unknown>);
}

async function readViews(userId: string): Promise<ViewSpec[]> {
  const rows = await sql()<ViewRow[]>`
    select id, name, slug, description, query, parameters,
           created_at as "createdAt", updated_at as "updatedAt"
    from views where user_id = ${userId}
    order by created_at desc limit ${MAX_VIEWS}`;
  return sortViews(rows.map(toSpec));
}

export async function listViews(userId: string): Promise<ViewSpec[]> {
  return readViews(userId);
}

export async function getView(userId: string, slug: string): Promise<ViewSpec> {
  const [row] = await sql()<ViewRow[]>`
    select id, name, slug, description, query, parameters,
           created_at as "createdAt", updated_at as "updatedAt"
    from views where user_id = ${userId} and slug = ${slug}`;
  if (!row) throw new HttpError(404, `Unknown view: ${slug}`);
  return toSpec(row);
}

async function assertSlugAvailable(userId: string, slug: string) {
  const [taken] = await sql()`
    select 1 from views where user_id = ${userId} and slug = ${slug}`;
  if (taken) {
    throw new HttpError(409, `A view named "${slug}" already exists.`);
  }
}

function isUniqueViolation(error: unknown) {
  return (error as { code?: string })?.code === "23505";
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

  try {
    await sql()`
      insert into views (id, user_id, slug, name, description, query, parameters)
      values (${crypto.randomUUID()}, ${userId}, ${slug}, ${parsed.name},
        ${parsed.description ?? null}, ${sql().json(parsed.query as never)},
        ${parsed.parameters ? sql().json(parsed.parameters as never) : null})`;
  } catch (error) {
    if (isUniqueViolation(error))
      throw new HttpError(409, `A view named "${slug}" already exists.`);
    throw error;
  }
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
  const description =
    parsed.description === undefined
      ? (current.description ?? null)
      : parsed.description;

  try {
    await sql()`
      update views set
        name = ${parsed.name ?? current.name},
        slug = ${nextSlug},
        description = ${description},
        query = ${sql().json(nextQuery as never)},
        parameters = ${nextParameters ? sql().json(nextParameters as never) : null},
        updated_at = now()
      where id = ${current.id} and user_id = ${userId}`;
  } catch (error) {
    if (isUniqueViolation(error))
      throw new HttpError(409, `A view named "${nextSlug}" already exists.`);
    throw error;
  }
  return getView(userId, nextSlug);
}

export async function deleteView(
  userId: string,
  slug: string,
): Promise<{ slug: string; deleted: true }> {
  const view = await getView(userId, slug);
  await sql()`delete from views where id = ${view.id} and user_id = ${userId}`;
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
  const query = asHttpError(() => normalizeDataQuery(schema, resolved.query));
  const data = await runQuery(userId, schema, query);
  if (JSON.stringify(data).length > MAX_RESPONSE_BYTES) {
    throw new HttpError(
      413,
      "View result is too large. Lower its limit or add filters.",
    );
  }
  return { view, query, data };
}
