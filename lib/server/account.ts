import "server-only";
import { sql } from "./db";

/**
 * Permanently deletes an account. Every row the person owns references
 * users(id) with ON DELETE CASCADE (records, links, views, schema, sessions,
 * API keys, OAuth grants and tokens). Sign-in codes are keyed by email, so
 * they are deleted alongside in the same atomic statement. Zero replicates
 * the deletions to any open browser tabs.
 */
export async function deleteAccount(userId: string): Promise<void> {
  await sql()`
    with deleted as (delete from users where id = ${userId} returning email)
    delete from auth_codes where email in (select email from deleted)`;
}
