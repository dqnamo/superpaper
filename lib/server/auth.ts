import "server-only";
import { randomInt } from "node:crypto";
import { HttpError } from "@/lib/errors";
import { hashToken, randomToken, safeEqual } from "@/lib/security/crypto";
import { sql, transaction } from "./db";
import { sendSignInCodeEmail } from "./email";
import { getServerEnv } from "./env";
import { ensureWorkspace } from "./workspace";

/**
 * Email sign-in with one-time codes, and the bearer sessions that follow.
 *
 * Codes and session tokens are only stored as peppered HMACs. The browser
 * keeps its session token and sends it to the API and to zero-cache, which
 * forwards it to /api/zero/* where it is verified again.
 */

const CODE_TTL_MS = 10 * 60_000;
const CODE_ATTEMPTS = 5;
const CODES_PER_WINDOW = 5;
const SESSION_TTL_MS = 60 * 24 * 60 * 60_000;
const SESSION_PREFIX = "sps_";

export type SessionUser = { id: string; email: string };

function codeHash(email: string, code: string) {
  return hashToken(
    `superpaper-sign-in-code:${email}:${code}`,
    getServerEnv().OAUTH_TOKEN_PEPPER,
  );
}

function sessionHash(token: string) {
  return hashToken(
    `superpaper-session:${token}`,
    getServerEnv().OAUTH_TOKEN_PEPPER,
  );
}

export function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "Email is required.");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "Enter a valid email address.");
  }
  return email;
}

function normalizeCode(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "Code is required.");
  const code = value.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) {
    throw new HttpError(400, "Enter the 6-digit code from the email.");
  }
  return code;
}

/** Emails a fresh 6-digit code. Rate limited per address. */
export async function sendSignInCode(emailInput: unknown) {
  const email = normalizeEmail(emailInput);
  const [{ count }] = await sql()<{ count: number }[]>`
    select count(*)::int as count from auth_codes
    where email = ${email} and created_at > now() - interval '10 minutes'`;
  if (count >= CODES_PER_WINDOW) {
    throw new HttpError(
      429,
      "Too many codes requested. Wait a few minutes and try again.",
    );
  }
  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  await sql()`
    insert into auth_codes (id, email, code_hash, expires_at)
    values (${crypto.randomUUID()}, ${email}, ${codeHash(email, code)},
            ${new Date(Date.now() + CODE_TTL_MS)})`;
  await sendSignInCodeEmail(email, code);
  return { sent: true as const };
}

/**
 * Checks a code. On success, consumes it, creates the account (and its
 * workspace) on first sign-in, and returns the user.
 */
export async function verifySignInCode(
  emailInput: unknown,
  codeInput: unknown,
): Promise<{ user: SessionUser; created: boolean }> {
  const email = normalizeEmail(emailInput);
  const code = normalizeCode(codeInput);
  const result = await transaction(async (tx) => {
    const [pending] = await tx<
      { id: string; code_hash: string; attempts: number }[]
    >`
      select id, code_hash, attempts from auth_codes
      where email = ${email} and consumed_at is null and expires_at > now()
      order by created_at desc limit 1
      for update`;
    if (!pending || pending.attempts >= CODE_ATTEMPTS) return null;
    if (!safeEqual(pending.code_hash, codeHash(email, code))) {
      await tx`update auth_codes set attempts = attempts + 1
               where id = ${pending.id}`;
      return null;
    }
    await tx`update auth_codes set consumed_at = now() where id = ${pending.id}`;
    const [inserted] = await tx<SessionUser[]>`
      insert into users (id, email) values (${crypto.randomUUID()}, ${email})
      on conflict (email) do nothing
      returning id, email`;
    if (inserted) return { user: inserted, created: true };
    const [existing] = await tx<SessionUser[]>`
      select id, email from users where email = ${email}`;
    return { user: existing, created: false };
  });
  if (!result) {
    throw new HttpError(401, "That code is invalid or has expired.");
  }
  await ensureWorkspace(result.user.id);
  return result;
}

export async function createSession(userId: string): Promise<string> {
  const token = `${SESSION_PREFIX}${randomToken(32)}`;
  await sql()`
    insert into sessions (id, user_id, token_hash, expires_at)
    values (${crypto.randomUUID()}, ${userId}, ${sessionHash(token)},
            ${new Date(Date.now() + SESSION_TTL_MS)})`;
  return token;
}

export async function verifySessionToken(
  token: string,
): Promise<SessionUser | undefined> {
  if (!token.startsWith(SESSION_PREFIX)) return;
  // Sliding expiry: every use pushes the session's end back.
  const [row] = await sql()<SessionUser[]>`
    update sessions s
    set last_used_at = now(), expires_at = ${new Date(Date.now() + SESSION_TTL_MS)}
    from users u
    where s.token_hash = ${sessionHash(token)}
      and s.expires_at > now()
      and u.id = s.user_id
    returning u.id, u.email`;
  return row;
}

export async function deleteSession(token: string): Promise<void> {
  await sql()`delete from sessions where token_hash = ${sessionHash(token)}`;
}
