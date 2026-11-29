/**
 * A content hash of a workspace's records and links, computed the same way
 * from Postgres rows (scripts/export-workspace.ts) and from the Durable
 * Object, so an import can be checked without shipping the rows back.
 * No imports, so Node can run it straight from the export script.
 */

export type DigestRecord = {
  id: string;
  entity: string;
  data: Record<string, unknown>;
};

export type DigestLink = {
  id: string;
  link: string;
  sourceId: string;
  targetId: string;
};

/** JSON with object keys sorted, as in lib/schema/fingerprint.ts. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const byId = (left: { id: string }, right: { id: string }) =>
  left.id < right.id ? -1 : left.id > right.id ? 1 : 0;

export async function workspaceDigest(
  records: DigestRecord[],
  links: DigestLink[],
): Promise<string> {
  const text = stableStringify({
    records: [...records]
      .sort(byId)
      .map((record) => [record.id, record.entity, record.data]),
    links: [...links]
      .sort(byId)
      .map((link) => [link.id, link.link, link.sourceId, link.targetId]),
  });
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(hash)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
