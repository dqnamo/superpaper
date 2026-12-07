import { z } from "zod";

/**
 * Change history: every write to a workspace is one numbered change that
 * can be listed and undone for 30 days. Shared by the Worker (MCP and the
 * REST API) and the web app.
 */

export const HISTORY_RETENTION_DAYS = 30;

/** Who made a change. */
export type Actor =
  /** The person, in the Superpaper app. */
  | { type: "user" }
  /** A `pp_` API key (MCP or the REST API). */
  | { type: "api_key"; id: string; name: string | null }
  /** An OAuth app: an MCP client or an app built with the SDK. */
  | { type: "app"; id: string; name: string | null }
  /** Superpaper itself (imports and maintenance). */
  | { type: "system" };

/** How a change arrived. */
export type ChangeVia = "app" | "mcp" | "api" | "admin";

export type ChangeKind = "data" | "schema" | "undo";

/** A stable id for an actor, to filter history by: `api-key:…`, `app:…`. */
export function actorId(actor: Actor): string {
  switch (actor.type) {
    case "api_key":
      return `api-key:${actor.id}`;
    case "app":
      return `app:${actor.id}`;
    default:
      return actor.type;
  }
}

export function actorLabel(actor: Actor): string {
  switch (actor.type) {
    case "user":
      return "You";
    case "api_key":
      return actor.name ? `API key “${actor.name}”` : "An API key";
    case "app":
      return actor.name ?? "An app";
    case "system":
      return "Superpaper";
  }
}

export type ChangeContext = { actor: Actor; via: ChangeVia };

export type RowKind = "record" | "link" | "view";
export type RowOp = "created" | "updated" | "deleted";

export type ChangeRow = {
  kind: RowKind;
  id: string;
  /** Records: their entity. Links: the link's name. Views: their slug. */
  name: string;
  op: RowOp;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

export type ChangeCounts = {
  created: number;
  updated: number;
  deleted: number;
  linked: number;
  unlinked: number;
  views: number;
};

export type ChangeSummary = {
  change: number;
  at: string;
  by: Actor & { actorId: string };
  via: ChangeVia;
  kind: ChangeKind;
  /** Record counts by what happened to them, plus links and views. */
  counts: ChangeCounts;
  /** Entities whose records this change touched. */
  entities: string[];
  /** The change that undid this one, if it is undone. */
  undoneBy: number | null;
  /** For an undo, the changes it undid. */
  undoes: number[] | null;
  /** With `details`: the rows it touched, as they were before and after. */
  rows?: ChangeRow[];
  /** More rows than `details` returns (see `history` with `change`). */
  truncated?: boolean;
};

export type HistoryPage = {
  changes: ChangeSummary[];
  /** Pass as `before` for the next (older) page. */
  next: number | null;
  /** History older than this has been discarded. */
  keptSince: string;
};

export type UndoResult = {
  committed: boolean;
  dryRun?: true;
  /** The new change the undo made; it can itself be undone. */
  change: number | null;
  undone: number[];
  restored: { records: number; links: number; views: number };
  removed: { records: number; links: number; views: number };
  /** Links that couldn't come back because a record they joined is gone. */
  skipped: { kind: RowKind; id: string; reason: string }[];
  /** Rows changed since, overwritten because `force` was set. */
  overwritten: { change: number; kind: RowKind; id: string; name: string }[];
};

const timestamp = z
  .union([z.string(), z.number()])
  .transform((value, context) => {
    const ms = typeof value === "number" ? value : Date.parse(value);
    if (!Number.isFinite(ms)) {
      context.addIssue({ code: "custom", message: "Not a valid time." });
      return z.NEVER;
    }
    return ms;
  });

export const historyQuerySchema = z.object({
  change: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Return just this change, with all its rows."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Changes per page, newest first. Default 20."),
  before: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Only changes older than this one: the `next` of a page."),
  since: timestamp
    .optional()
    .describe("Only changes at or after this ISO time (or ms)."),
  actor: z
    .string()
    .max(200)
    .optional()
    .describe(
      "Only changes by this actor id: 'user', 'api-key:…' or 'app:…'. Your own id is `you` in every response.",
    ),
  entity: z
    .string()
    .max(64)
    .optional()
    .describe("Only changes that touched records of this entity."),
  record: z
    .string()
    .max(64)
    .optional()
    .describe("Only changes that touched this record id."),
  deleted: z
    .boolean()
    .optional()
    .describe("Only changes that deleted records (the trash)."),
  details: z
    .boolean()
    .optional()
    .describe(
      "Include each change's rows as they were before and after it (up to 50 per change).",
    ),
});

export type HistoryQuery = z.input<typeof historyQuerySchema>;

export const undoInputSchema = z.object({
  changes: z
    .array(z.number().int().positive())
    .min(1)
    .max(100)
    .describe(
      "Change numbers to undo, from `history` or a `transact` result. Undone newest first, in one transaction.",
    ),
  dryRun: z
    .boolean()
    .optional()
    .describe("Report what the undo would do without doing it."),
  force: z
    .boolean()
    .optional()
    .describe(
      "Undo even if some rows were changed since, overwriting those later edits.",
    ),
  confirm: z
    .boolean()
    .optional()
    .describe("Required (true) unless dryRun is true."),
});

export type UndoInput = z.input<typeof undoInputSchema>;
