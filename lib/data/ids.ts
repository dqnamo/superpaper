/**
 * The id of a record_links row. Derived from its contents so the row a
 * browser writes optimistically and the row the server writes for the same
 * mutation are one and the same, and so a link can only exist once.
 */
export function linkRowId(
  link: string,
  sourceId: string,
  targetId: string,
): string {
  return `${sourceId}:${link}:${targetId}`;
}

/** A new random record id. */
export function newId(): string {
  return crypto.randomUUID();
}
