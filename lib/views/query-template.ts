import type { SchemaSpec } from "@/lib/schema/spec";
import {
  type QueryTemplate,
  type ViewParameters,
  ViewValidationError,
  viewEntityName,
} from "./spec";

export type ViewQueryContext = {
  now?: Date;
  timezone?: string;
  params?: ViewParameters;
};

const DEFAULT_QUERY_LIMIT = 50;
const MAX_QUERY_LIMIT = 100;
const MAX_QUERY_BYTES = 50_000;

function validTimezone(timezone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
    return timezone;
  } catch {
    throw new ViewValidationError(`Unknown timezone: ${timezone}`);
  }
}

function zonedParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

/** Convert a wall-clock time in an IANA timezone to a UTC instant. */
function zonedTime(
  timezone: string,
  year: number,
  month: number,
  day: number,
): Date {
  const target = Date.UTC(year, month - 1, day);
  let candidate = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = zonedParts(new Date(candidate), timezone);
    const represented = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const correction = target - represented;
    candidate += correction;
    if (correction === 0) break;
  }
  return new Date(candidate);
}

function systemParameters(now: Date, timezone: string): ViewParameters {
  const today = zonedParts(now, timezone);
  const tomorrow = new Date(
    Date.UTC(today.year, today.month - 1, today.day + 1),
  );
  const start = zonedTime(timezone, today.year, today.month, today.day);
  const end = zonedTime(
    timezone,
    tomorrow.getUTCFullYear(),
    tomorrow.getUTCMonth() + 1,
    tomorrow.getUTCDate(),
  );
  return {
    "system.now": now.toISOString(),
    "system.timezone": timezone,
    "system.today.start": start.toISOString(),
    "system.today.end": end.toISOString(),
  };
}

function resolveValue(
  value: unknown,
  values: ViewParameters,
  path: string,
): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.map((item, index) =>
      resolveValue(item, values, `${path}[${index}]`),
    );
  }
  if (!value || typeof value !== "object") return value;

  const source = value as Record<string, unknown>;
  if ("$param" in source) {
    if (Object.keys(source).length !== 1 || typeof source.$param !== "string") {
      throw new ViewValidationError(
        `${path}: a parameter reference must only contain a string $param.`,
      );
    }
    if (!(source.$param in values)) {
      throw new ViewValidationError(`Missing view parameter: ${source.$param}`);
    }
    return structuredClone(values[source.$param]);
  }

  return Object.fromEntries(
    Object.entries(source).map(([key, item]) => [
      key,
      resolveValue(item, values, `${path}.${key}`),
    ]),
  );
}

/** Resolve system and input parameter references immediately before querying. */
export function resolveViewQuery(
  schema: SchemaSpec,
  template: QueryTemplate,
  defaults: ViewParameters = {},
  context: ViewQueryContext = {},
): { entity: string; query: QueryTemplate } {
  const now = context.now ?? new Date();
  if (Number.isNaN(now.getTime()))
    throw new ViewValidationError("Invalid time.");
  const timezone = validTimezone(context.timezone ?? "UTC");
  const overrides = context.params ?? {};
  for (const key of Object.keys(overrides)) {
    if (!(key in defaults)) {
      throw new ViewValidationError(`Unknown view parameter: ${key}`);
    }
  }
  const inputs = Object.fromEntries(
    Object.entries({ ...defaults, ...overrides }).map(([key, value]) => [
      `input.${key}`,
      value,
    ]),
  );
  const query = resolveValue(
    template,
    { ...systemParameters(now, timezone), ...inputs },
    "query",
  ) as QueryTemplate;
  const serialized = JSON.stringify(query);
  if (!serialized || serialized.length > MAX_QUERY_BYTES) {
    throw new ViewValidationError("The resolved view query is too large.");
  }
  const entity = viewEntityName(schema, query);
  const definition = query[entity];
  if (
    !definition ||
    typeof definition !== "object" ||
    Array.isArray(definition)
  ) {
    throw new ViewValidationError(`${entity} query must be an object.`);
  }
  const node = definition as Record<string, unknown>;
  const rawOptions = node.$ ?? {};
  if (
    !rawOptions ||
    typeof rawOptions !== "object" ||
    Array.isArray(rawOptions)
  ) {
    throw new ViewValidationError(`${entity}.$ must be an object.`);
  }
  const options = rawOptions as Record<string, unknown>;
  const limit = options.limit ?? DEFAULT_QUERY_LIMIT;
  if (
    !Number.isInteger(limit) ||
    (limit as number) < 1 ||
    (limit as number) > MAX_QUERY_LIMIT
  ) {
    throw new ViewValidationError(
      `${entity}.$.limit must be between 1 and ${MAX_QUERY_LIMIT}.`,
    );
  }
  const normalized = {
    ...query,
    [entity]: { ...node, $: { ...options, limit } },
  };
  return { entity, query: normalized };
}

export function browserTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
