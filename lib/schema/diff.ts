import type {
  EntitySpec,
  FieldSpec,
  LinkSideSpec,
  LinkSpec,
  RenameSpec,
  SchemaSpec,
} from "./spec";

/**
 * Compares two schemas and describes what applying `next` would do.
 *
 * Fields are stored inside each record's JSON, so most changes are metadata
 * only. The ones that touch data are deletions (which drop values or rows),
 * renames (which move values), and tightened constraints (which are checked
 * against existing records when the plan is applied).
 */

export type SchemaChange =
  | { type: "add-entity"; entity: string }
  | { type: "delete-entity"; entity: string }
  | { type: "add-field"; entity: string; field: FieldSpec }
  | { type: "delete-field"; entity: string; field: string }
  | { type: "rename-field"; entity: string; from: string; to: string }
  | {
      type: "change-type";
      entity: string;
      field: string;
      from: FieldSpec["type"];
      to: FieldSpec["type"];
    }
  | { type: "require-field"; entity: string; field: string }
  | { type: "unrequire-field"; entity: string; field: string }
  | { type: "add-unique"; entity: string; field: string }
  | { type: "remove-unique"; entity: string; field: string }
  | { type: "add-index"; entity: string; field: string }
  | { type: "remove-index"; entity: string; field: string }
  | { type: "add-link"; link: LinkSpec }
  | { type: "delete-link"; link: LinkSpec }
  | { type: "change-link"; from: LinkSpec; to: LinkSpec };

const DESTRUCTIVE = new Set<SchemaChange["type"]>([
  "delete-entity",
  "delete-field",
  "delete-link",
  "change-type",
]);

export function isDestructive(change: SchemaChange): boolean {
  if (DESTRUCTIVE.has(change.type)) return true;
  if (change.type === "change-link") {
    return (
      change.from.forward.entity !== change.to.forward.entity ||
      change.from.reverse.entity !== change.to.reverse.entity
    );
  }
  return false;
}

function describeLink(link: LinkSpec) {
  return `${link.forward.entity}.${link.forward.label} (${link.forward.has}) ↔ ${link.reverse.entity}.${link.reverse.label} (${link.reverse.has})`;
}

export function describeChange(change: SchemaChange): string {
  switch (change.type) {
    case "add-entity":
      return `Create entity ${change.entity}`;
    case "delete-entity":
      return `Delete entity ${change.entity} and all of its records`;
    case "add-field":
      return `Add ${change.field.optional ? "optional" : "required"} ${change.field.type} field ${change.entity}.${change.field.name}`;
    case "delete-field":
      return `Delete field ${change.entity}.${change.field} and its values`;
    case "rename-field":
      return `Rename ${change.entity}.${change.from} to ${change.entity}.${change.to}`;
    case "change-type":
      return `Change ${change.entity}.${change.field} from ${change.from} to ${change.to}`;
    case "require-field":
      return `Make ${change.entity}.${change.field} required`;
    case "unrequire-field":
      return `Make ${change.entity}.${change.field} optional`;
    case "add-unique":
      return `Require unique values for ${change.entity}.${change.field}`;
    case "remove-unique":
      return `Allow duplicate values for ${change.entity}.${change.field}`;
    case "add-index":
      return `Index ${change.entity}.${change.field}`;
    case "remove-index":
      return `Stop indexing ${change.entity}.${change.field}`;
    case "add-link":
      return `Add relation ${change.link.name}: ${describeLink(change.link)}`;
    case "delete-link":
      return `Delete relation ${change.link.name} and its connections`;
    case "change-link":
      return `Change relation ${change.to.name} to ${describeLink(change.to)}`;
  }
}

function fieldChanges(
  entity: string,
  before: FieldSpec,
  after: FieldSpec,
): SchemaChange[] {
  const changes: SchemaChange[] = [];
  const field = after.name;
  if (before.type !== after.type) {
    changes.push({
      type: "change-type",
      entity,
      field,
      from: before.type,
      to: after.type,
    });
  }
  if (before.optional && !after.optional)
    changes.push({ type: "require-field", entity, field });
  if (!before.optional && after.optional)
    changes.push({ type: "unrequire-field", entity, field });
  if (!before.unique && after.unique)
    changes.push({ type: "add-unique", entity, field });
  if (before.unique && !after.unique)
    changes.push({ type: "remove-unique", entity, field });
  if (!before.indexed && after.indexed)
    changes.push({ type: "add-index", entity, field });
  if (before.indexed && !after.indexed)
    changes.push({ type: "remove-index", entity, field });
  return changes;
}

function entityChanges(
  before: EntitySpec,
  after: EntitySpec,
  renames: RenameSpec[],
): SchemaChange[] {
  const changes: SchemaChange[] = [];
  const entity = after.name;
  const renamedFrom = new Map<string, string>();
  for (const rename of renames) {
    const [fromEntity, fromField] = rename.from.split(".");
    const [toEntity, toField] = rename.to.split(".");
    if (fromEntity !== entity || toEntity !== entity) continue;
    renamedFrom.set(toField, fromField);
  }
  const beforeFields = new Map(
    before.fields.map((field) => [field.name, field]),
  );
  const kept = new Set<string>();
  for (const field of after.fields) {
    const sourceName = renamedFrom.get(field.name) ?? field.name;
    const previous = beforeFields.get(sourceName);
    if (!previous) {
      changes.push({ type: "add-field", entity, field });
      continue;
    }
    kept.add(sourceName);
    if (sourceName !== field.name) {
      changes.push({
        type: "rename-field",
        entity,
        from: sourceName,
        to: field.name,
      });
    }
    changes.push(...fieldChanges(entity, previous, field));
  }
  for (const field of before.fields) {
    if (!kept.has(field.name)) {
      changes.push({ type: "delete-field", entity, field: field.name });
    }
  }
  return changes;
}

/** Throws if a rename can't be applied to `current`/`next`. */
export function validateRenames(
  current: SchemaSpec,
  next: SchemaSpec,
  renames: RenameSpec[],
) {
  for (const rename of renames) {
    const [fromEntity, fromField] = rename.from.split(".");
    const [toEntity, toField] = rename.to.split(".");
    if (fromEntity !== toEntity) {
      throw new Error(
        `Rename ${rename.from} → ${rename.to}: fields can only be renamed within one entity.`,
      );
    }
    const before = current.entities.find(
      (entity) => entity.name === fromEntity,
    );
    const after = next.entities.find((entity) => entity.name === toEntity);
    if (!before?.fields.some((field) => field.name === fromField)) {
      throw new Error(`Rename source ${rename.from} does not exist.`);
    }
    if (!after?.fields.some((field) => field.name === toField)) {
      throw new Error(`Rename target ${rename.to} is not in the new schema.`);
    }
    // The source name may only survive as the target of another rename
    // (a swap); otherwise the value would have two homes.
    const reused = renames.some((other) => other.to === rename.from);
    if (!reused && after.fields.some((field) => field.name === fromField)) {
      throw new Error(
        `Rename ${rename.from} → ${rename.to}: ${rename.from} still exists in the new schema.`,
      );
    }
  }
}

function sameSide(left: LinkSideSpec, right: LinkSideSpec) {
  return (
    left.entity === right.entity &&
    left.label === right.label &&
    left.has === right.has &&
    Boolean(left.required) === Boolean(right.required) &&
    left.onDelete === right.onDelete
  );
}

/** Field by field, so key order (e.g. after a jsonb round trip) can't matter. */
function sameLink(left: LinkSpec, right: LinkSpec) {
  return (
    left.name === right.name &&
    sameSide(left.forward, right.forward) &&
    sameSide(left.reverse, right.reverse)
  );
}

export function diffSchemas(
  current: SchemaSpec,
  next: SchemaSpec,
  renames: RenameSpec[] = [],
): SchemaChange[] {
  validateRenames(current, next, renames);
  const changes: SchemaChange[] = [];
  const currentEntities = new Map(
    current.entities.map((entity) => [entity.name, entity]),
  );
  const nextNames = new Set(next.entities.map((entity) => entity.name));
  for (const entity of next.entities) {
    const before = currentEntities.get(entity.name);
    if (!before) {
      changes.push({ type: "add-entity", entity: entity.name });
      for (const field of entity.fields) {
        changes.push({ type: "add-field", entity: entity.name, field });
      }
      continue;
    }
    changes.push(...entityChanges(before, entity, renames));
  }
  for (const entity of current.entities) {
    if (!nextNames.has(entity.name)) {
      changes.push({ type: "delete-entity", entity: entity.name });
    }
  }

  const currentLinks = new Map(current.links.map((link) => [link.name, link]));
  const nextLinks = new Set(next.links.map((link) => link.name));
  for (const link of next.links) {
    const before = currentLinks.get(link.name);
    if (!before) changes.push({ type: "add-link", link });
    else if (!sameLink(before, link)) {
      changes.push({ type: "change-link", from: before, to: link });
    }
  }
  for (const link of current.links) {
    if (!nextLinks.has(link.name)) changes.push({ type: "delete-link", link });
  }
  return changes;
}
