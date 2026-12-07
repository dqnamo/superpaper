import { ApiError, apiRequest } from "@/lib/api-client";
import type { ChangeRow, ChangeSummary, HistoryPage, UndoResult } from "./spec";

/** The web app's calls to the history API (workers/api/src/index.ts). */

export function fetchHistory(
  token: string,
  options: { before?: number | null; deleted?: boolean; limit?: number } = {},
): Promise<HistoryPage> {
  const params = new URLSearchParams({ details: "true" });
  params.set("limit", String(options.limit ?? 30));
  if (options.before) params.set("before", String(options.before));
  if (options.deleted) params.set("deleted", "true");
  return apiRequest<HistoryPage>(token, `/api/history?${params}`);
}

/** A conflict: rows the change touched were edited since. */
export class UndoConflict extends Error {}

export async function undoChange(
  token: string,
  change: number,
  force = false,
): Promise<UndoResult> {
  try {
    return await apiRequest<UndoResult>(token, "/api/history/undo", {
      method: "POST",
      body: JSON.stringify({ changes: [change], confirm: true, force }),
    });
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status === 409 &&
      /changed since/.test(error.message)
    ) {
      throw new UndoConflict(error.message);
    }
    throw error;
  }
}

/**
 * Brings back a record the browser just deleted. The deletion may still be
 * on its way to the server, so a "not found" is retried for a few seconds.
 */
export async function undoDeletion(token: string, recordId: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await apiRequest<UndoResult>(token, "/api/history/undo", {
        method: "POST",
        body: JSON.stringify({ record: recordId }),
      });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404 || attempt >= 6)
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

const singular = (entity: string) =>
  entity.endsWith("s") ? entity.slice(0, -1) : entity;

function noun(count: number, entities: string[]) {
  if (entities.length !== 1) return count === 1 ? "record" : "records";
  return count === 1 ? singular(entities[0]) : entities[0];
}

/** "Deleted 2 notes", "Edited a task and linked 1", … */
export function describeChange(change: ChangeSummary): string {
  if (change.kind === "undo") {
    const n = change.undoes?.length ?? 0;
    return n === 1
      ? `Undid change #${change.undoes?.[0]}`
      : `Undid ${n} changes`;
  }
  const { counts, entities } = change;
  const parts: string[] = [];
  const verbs = { created: "created", updated: "edited", deleted: "deleted" };
  for (const op of ["created", "updated", "deleted"] as const) {
    if (!counts[op]) continue;
    // With every row at hand, name each entity: "created 1 tag, 2 notes".
    const byEntity = new Map<string, number>();
    for (const row of change.rows ?? []) {
      if (row.kind === "record" && row.op === op)
        byEntity.set(row.name, (byEntity.get(row.name) ?? 0) + 1);
    }
    const named =
      change.rows && !change.truncated && byEntity.size > 0
        ? [...byEntity].map(([entity, n]) => `${n} ${noun(n, [entity])}`)
        : [`${counts[op]} ${noun(counts[op], entities)}`];
    parts.push(`${verbs[op]} ${named.join(" and ")}`);
  }
  const recordParts = parts.length;
  if (counts.linked) parts.push(`linked ${counts.linked}`);
  if (counts.unlinked) parts.push(`unlinked ${counts.unlinked}`);
  if (counts.views)
    parts.push(`changed ${counts.views} view${counts.views === 1 ? "" : "s"}`);
  if (parts.length === 0)
    return change.kind === "schema" ? "Changed the schema" : "Changed nothing";
  if (recordParts === 0 && (counts.linked || counts.unlinked)) {
    parts[0] = `${parts[0]} link${(counts.linked || counts.unlinked) === 1 ? "" : "s"}`;
  }
  const text = parts.join(", ");
  const sentence = text.charAt(0).toUpperCase() + text.slice(1);
  return change.kind === "schema" ? `Schema change: ${text}` : sentence;
}

/** A short, human name for a record row: its title, name, or first text. */
export function rowLabel(row: ChangeRow): string | undefined {
  if (row.kind !== "record") return undefined;
  const data = ((row.before ?? row.after)?.data ?? {}) as Record<
    string,
    unknown
  >;
  for (const key of ["title", "name", "label", "subject"]) {
    if (typeof data[key] === "string" && data[key]) return data[key] as string;
  }
  const text = Object.values(data).find(
    (value): value is string =>
      typeof value === "string" && value.length > 0 && value.length < 120,
  );
  return text ?? row.id.slice(0, 8);
}
