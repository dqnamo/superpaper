import { describe, expect, it } from "vitest";
import { STARTER_SCHEMA as SCHEMA } from "@/lib/schema/starter";
import {
  createDataset,
  evaluateQuery,
  matchesWhere,
  materialize,
  queryFootprint,
  type StoredLink,
  type StoredRecord,
} from "./engine";
import { normalizeDataQuery, type QueryObject, relation } from "./query";

const ids = {
  n1: "00000000-0000-4000-8000-0000000000a1",
  n2: "00000000-0000-4000-8000-0000000000a2",
  t1: "00000000-0000-4000-8000-0000000000b1",
  t2: "00000000-0000-4000-8000-0000000000b2",
  a: "00000000-0000-4000-8000-0000000000c1",
  b: "00000000-0000-4000-8000-0000000000c2",
  c: "00000000-0000-4000-8000-0000000000c3",
  d: "00000000-0000-4000-8000-0000000000c4",
};

const records: StoredRecord[] = [
  {
    id: ids.n1,
    entity: "notes",
    data: { title: "Alpha", body: "First" },
    createdAt: 10,
  },
  { id: ids.n2, entity: "notes", data: { title: "beta" }, createdAt: 11 },
  { id: ids.t1, entity: "tags", data: { name: "work" }, createdAt: 20 },
  { id: ids.t2, entity: "tags", data: { name: "home" }, createdAt: 21 },
  {
    id: ids.a,
    entity: "tasks",
    data: {
      title: "Write report",
      status: "todo",
      dueAt: "2026-08-10T00:00:00.000Z",
    },
    createdAt: 1,
  },
  {
    id: ids.b,
    entity: "tasks",
    data: {
      title: "Buy milk",
      status: "done",
      dueAt: "2026-08-12T00:00:00.000Z",
      completedAt: "2026-08-12T08:00:00.000Z",
    },
    createdAt: 2,
  },
  {
    id: ids.c,
    entity: "tasks",
    data: { title: "Call mom", status: "todo" },
    createdAt: 3,
  },
  {
    id: ids.d,
    entity: "tasks",
    data: {
      title: "Fix bug_1",
      status: "doing",
      dueAt: "2026-08-11T09:00:00.000Z",
      details: null,
    },
    createdAt: 4,
  },
];

const links: StoredLink[] = [
  { link: "tasksTags", sourceId: ids.a, targetId: ids.t1 },
  { link: "tasksTags", sourceId: ids.d, targetId: ids.t1 },
  { link: "tasksTags", sourceId: ids.b, targetId: ids.t2 },
  { link: "taskNote", sourceId: ids.a, targetId: ids.n1 },
  { link: "taskNote", sourceId: ids.d, targetId: ids.n2 },
  { link: "notesTags", sourceId: ids.n1, targetId: ids.t1 },
];

const dataset = createDataset(records, links);

function run(query: QueryObject) {
  return evaluateQuery(SCHEMA, dataset, normalizeDataQuery(SCHEMA, query));
}

/** Ids of the tasks matching `where`, in default (creation) order. */
function tasksWhere(where: QueryObject, order?: QueryObject) {
  return run({
    tasks: { $: { where, ...(order ? { order } : {}) } },
  }).tasks.map((task) => task.id);
}

describe("createDataset", () => {
  it("indexes records by entity and id and links in both directions", () => {
    expect(dataset.byEntity("tasks")).toHaveLength(4);
    expect(dataset.byEntity("missing")).toEqual([]);
    expect(dataset.byId(ids.n1)?.data.title).toBe("Alpha");
    const tags = relation(SCHEMA, "tasks", "tags");
    const tasks = relation(SCHEMA, "tags", "tasks");
    if (!tags || !tasks) throw new Error("relation missing");
    expect(dataset.linked(tags, ids.a)).toEqual([ids.t1]);
    expect(dataset.linked(tasks, ids.t1)).toEqual([ids.a, ids.d]);
    expect(dataset.linked(tasks, ids.c)).toEqual([]);
  });
});

describe("where", () => {
  it("matches equality and null", () => {
    expect(tasksWhere({ status: "todo" })).toEqual([ids.a, ids.c]);
    expect(tasksWhere({ dueAt: null })).toEqual([ids.c]);
    expect(tasksWhere({ details: null })).toEqual([ids.a, ids.b, ids.c, ids.d]);
    expect(tasksWhere({ id: ids.b })).toEqual([ids.b]);
  });

  it("matches dates regardless of representation", () => {
    expect(tasksWhere({ dueAt: "2026-08-10" })).toEqual([ids.a]);
    expect(tasksWhere({ dueAt: Date.UTC(2026, 7, 11, 9) })).toEqual([ids.d]);
    expect(
      evaluateQuery(SCHEMA, dataset, {
        tasks: { $: { where: { dueAt: new Date("2026-08-12T00:00:00Z") } } },
      }).tasks.map((task) => task.id),
    ).toEqual([ids.b]);
  });

  it("supports $isNull", () => {
    expect(tasksWhere({ dueAt: { $isNull: true } })).toEqual([ids.c]);
    expect(tasksWhere({ dueAt: { $isNull: false } })).toEqual([
      ids.a,
      ids.b,
      ids.d,
    ]);
    expect(tasksWhere({ completedAt: { $isNull: false } })).toEqual([ids.b]);
  });

  it("supports $ne, which also matches records without a value", () => {
    expect(tasksWhere({ status: { $ne: "todo" } })).toEqual([ids.b, ids.d]);
    expect(tasksWhere({ dueAt: { $ne: "2026-08-10T00:00:00.000Z" } })).toEqual([
      ids.b,
      ids.c,
      ids.d,
    ]);
  });

  it("supports $in", () => {
    expect(tasksWhere({ status: { $in: ["done", "doing"] } })).toEqual([
      ids.b,
      ids.d,
    ]);
    expect(
      tasksWhere({
        dueAt: { $in: ["2026-08-10", "2026-08-11T09:00:00.000Z"] },
      }),
    ).toEqual([ids.a, ids.d]);
    expect(tasksWhere({ id: { $in: [ids.c, ids.n1] } })).toEqual([ids.c]);
  });

  it("supports $like (case-sensitive) and $ilike with % and _", () => {
    expect(tasksWhere({ title: { $like: "%report" } })).toEqual([ids.a]);
    expect(tasksWhere({ title: { $like: "%REPORT" } })).toEqual([]);
    expect(tasksWhere({ title: { $like: "Fix bug_1" } })).toEqual([ids.d]);
    expect(tasksWhere({ title: { $like: "C_ll%" } })).toEqual([ids.c]);
    // Regex metacharacters are literal.
    expect(tasksWhere({ title: { $like: "Fix.bug%" } })).toEqual([]);
    expect(tasksWhere({ status: { $ilike: "TO%" } })).toEqual([ids.a, ids.c]);
  });

  it("compares dates with $gt, $gte, $lt and $lte", () => {
    expect(tasksWhere({ dueAt: { $gt: "2026-08-10T12:00:00Z" } })).toEqual([
      ids.b,
      ids.d,
    ]);
    expect(tasksWhere({ dueAt: { $gte: "2026-08-11T09:00:00Z" } })).toEqual([
      ids.b,
      ids.d,
    ]);
    expect(tasksWhere({ dueAt: { $lt: "2026-08-11T09:00:00Z" } })).toEqual([
      ids.a,
    ]);
    expect(tasksWhere({ dueAt: { $lte: "2026-08-11T09:00:00Z" } })).toEqual([
      ids.a,
      ids.d,
    ]);
    // A range: both operators must hold. Records without a date never match.
    expect(
      tasksWhere({
        dueAt: { $gte: Date.UTC(2026, 7, 10), $lt: Date.UTC(2026, 7, 12) },
      }),
    ).toEqual([ids.a, ids.d]);
  });

  it("compares strings with range operators", () => {
    expect(tasksWhere({ status: { $gt: "done" } })).toEqual([ids.a, ids.c]);
  });

  it("follows dotted relation paths", () => {
    expect(tasksWhere({ "tags.name": "work" })).toEqual([ids.a, ids.d]);
    expect(tasksWhere({ "note.title": "Alpha" })).toEqual([ids.a]);
    expect(tasksWhere({ "note.tags.name": "work" })).toEqual([ids.a]);
    expect(tasksWhere({ "tags.name": { $in: ["home", "work"] } })).toEqual([
      ids.a,
      ids.b,
      ids.d,
    ]);
    expect(tasksWhere({ "note.title": { $isNull: true } })).toEqual([
      ids.b,
      ids.c,
    ]);
    expect(
      run({
        tags: { $: { where: { "tasks.status": "done" } } },
      }).tags.map((tag) => tag.id),
    ).toEqual([ids.t2]);
  });

  it("filters by relationship label as linked ids", () => {
    expect(tasksWhere({ note: ids.n1 })).toEqual([ids.a]);
    expect(tasksWhere({ tags: { $in: [ids.t2] } })).toEqual([ids.b]);
    expect(tasksWhere({ note: { $isNull: true } })).toEqual([ids.b, ids.c]);
    expect(tasksWhere({ "note.id": ids.n2 })).toEqual([ids.d]);
  });

  it("combines and/or with implicit and", () => {
    expect(
      tasksWhere({ or: [{ status: "done" }, { "tags.name": "work" }] }),
    ).toEqual([ids.a, ids.b, ids.d]);
    expect(
      tasksWhere({ and: [{ status: "todo" }, { dueAt: { $isNull: false } }] }),
    ).toEqual([ids.a]);
    expect(
      tasksWhere({
        status: { $ne: "done" },
        or: [{ "note.title": "beta" }, { dueAt: { $isNull: true } }],
      }),
    ).toEqual([ids.c, ids.d]);
  });

  it("never matches unknown fields or relations", () => {
    const task = dataset.byId(ids.a) as StoredRecord;
    expect(matchesWhere(SCHEMA, dataset, task, undefined)).toBe(true);
    expect(matchesWhere(SCHEMA, dataset, task, { missing: "x" })).toBe(false);
    expect(matchesWhere(SCHEMA, dataset, task, { "nope.title": "x" })).toBe(
      false,
    );
    expect(matchesWhere(SCHEMA, dataset, task, { status: { $what: 1 } })).toBe(
      false,
    );
  });
});

describe("order, pagination and fields", () => {
  it("orders by creation time by default", () => {
    expect(tasksWhere({})).toEqual([ids.a, ids.b, ids.c, ids.d]);
    expect(tasksWhere({}, { serverCreatedAt: "desc" })).toEqual([
      ids.d,
      ids.c,
      ids.b,
      ids.a,
    ]);
  });

  it("puts records without a value last in either direction", () => {
    expect(tasksWhere({}, { dueAt: "asc" })).toEqual([
      ids.a,
      ids.d,
      ids.b,
      ids.c,
    ]);
    expect(tasksWhere({}, { dueAt: "desc" })).toEqual([
      ids.b,
      ids.d,
      ids.a,
      ids.c,
    ]);
  });

  it("orders strings and breaks ties by creation time", () => {
    expect(tasksWhere({}, { status: "asc" })).toEqual([
      ids.d,
      ids.b,
      ids.a,
      ids.c,
    ]);
    expect(tasksWhere({}, { status: "desc" })).toEqual([
      ids.c,
      ids.a,
      ids.b,
      ids.d,
    ]);
  });

  it("applies offset and limit after filtering and ordering", () => {
    const page = (limit: number, offset?: number) =>
      run({
        tasks: { $: { order: { dueAt: "asc" }, limit, offset } },
      }).tasks.map((task) => task.id);
    expect(page(2)).toEqual([ids.a, ids.d]);
    expect(page(2, 1)).toEqual([ids.d, ids.b]);
    expect(page(10, 3)).toEqual([ids.c]);
    expect(page(10, 4)).toEqual([]);
  });

  it("returns only the requested fields, always with id, and dates as Dates", () => {
    const [task] = run({
      tasks: { $: { where: { id: ids.b }, fields: ["title", "dueAt"] } },
    }).tasks;
    expect(task).toEqual({
      id: ids.b,
      title: "Buy milk",
      dueAt: new Date("2026-08-12T00:00:00.000Z"),
    });
    const [full] = run({ tasks: { $: { where: { id: ids.d } } } }).tasks;
    // Null and missing values are omitted.
    expect(Object.keys(full).sort()).toEqual([
      "dueAt",
      "id",
      "status",
      "title",
    ]);
  });

  it("materializes a record on its own", () => {
    expect(
      materialize(SCHEMA, dataset.byId(ids.n1) as StoredRecord, ["title"]),
    ).toEqual({ id: ids.n1, title: "Alpha" });
  });
});

describe("nested relations", () => {
  it("returns has-one relations as an object and has-many as an array", () => {
    const result = run({
      tasks: { note: { $: { fields: ["title"] } }, tags: {} },
    });
    const byId = Object.fromEntries(
      result.tasks.map((task) => [task.id, task]),
    );
    expect(byId[ids.a].note).toEqual({ id: ids.n1, title: "Alpha" });
    expect(byId[ids.a].tags).toEqual([{ id: ids.t1, name: "work" }]);
    // No linked note: the key is absent. No tags: an empty array.
    expect(byId[ids.c]).not.toHaveProperty("note");
    expect(byId[ids.c].tags).toEqual([]);
  });

  it("filters, orders and nests within relations", () => {
    const result = run({
      tags: {
        $: { where: { name: "work" } },
        tasks: {
          $: { where: { status: { $ne: "done" } }, order: { dueAt: "desc" } },
          note: { tags: { $: { fields: ["name"] } } },
        },
      },
    });
    expect(result.tags).toHaveLength(1);
    const tasks = result.tags[0].tasks as Record<string, unknown>[];
    expect(tasks.map((task) => task.id)).toEqual([ids.d, ids.a]);
    expect(tasks[0].note).toMatchObject({ id: ids.n2, title: "beta" });
    expect((tasks[1].note as Record<string, unknown>).tags).toEqual([
      { id: ids.t1, name: "work" },
    ]);
  });

  it("answers several top-level entities at once", () => {
    const result = run({ notes: { $: { limit: 1 } }, tags: {} });
    expect(result.notes.map((note) => note.id)).toEqual([ids.n1]);
    expect(result.tags.map((tag) => tag.id)).toEqual([ids.t1, ids.t2]);
  });
});

describe("queryFootprint", () => {
  const sorted = (footprint: {
    entities: Set<string>;
    links: Set<string>;
  }) => ({
    entities: [...footprint.entities].sort(),
    links: [...footprint.links].sort(),
  });

  it("covers only the queried entity for plain filters", () => {
    expect(
      sorted(
        queryFootprint(SCHEMA, { tasks: { $: { where: { status: "x" } } } }),
      ),
    ).toEqual({ entities: ["tasks"], links: [] });
  });

  it("includes entities and links reached by nesting and dotted filters", () => {
    expect(
      sorted(
        queryFootprint(SCHEMA, {
          tasks: {
            $: { where: { or: [{ "note.tags.name": "x" }, { status: "y" }] } },
          },
        }),
      ),
    ).toEqual({
      entities: ["notes", "tags", "tasks"],
      links: ["notesTags", "taskNote"],
    });
    expect(
      sorted(queryFootprint(SCHEMA, { notes: { tasks: { tags: {} } } })),
    ).toEqual({
      entities: ["notes", "tags", "tasks"],
      links: ["taskNote", "tasksTags"],
    });
  });

  it("includes the link behind a relationship-label filter", () => {
    expect(
      sorted(
        queryFootprint(SCHEMA, { tasks: { $: { where: { note: ids.n1 } } } }),
      ),
    ).toEqual({ entities: ["notes", "tasks"], links: ["taskNote"] });
  });

  it("gives the same answers when only the footprint is loaded", () => {
    const query = normalizeDataQuery(SCHEMA, {
      tasks: { $: { where: { "tags.name": "work" } }, note: {} },
    });
    const { entities, links: linkNames } = queryFootprint(SCHEMA, query);
    const partial = createDataset(
      records.filter((record) => entities.has(record.entity)),
      links.filter((link) => linkNames.has(link.link)),
    );
    expect(evaluateQuery(SCHEMA, partial, query)).toEqual(
      evaluateQuery(SCHEMA, dataset, query),
    );
  });
});
