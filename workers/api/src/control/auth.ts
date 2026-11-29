import { HttpError } from "@/lib/errors";
import { hashToken, randomToken, safeEqual } from "@/lib/security/crypto";
import { sendSignInCodeEmail } from "./email";

/**
 * Email sign-in with one-time codes, and the bearer sessions that follow, on
 * D1. Codes and session tokens are only stored as peppered HMACs, with the
 * same domain separators as before, so migrated sessions keep working.
 */

const CODE_TTL_MS = 10 * 60_000;
const CODE_WINDOW_MS = 10 * 60_000;
const CODE_ATTEMPTS = 5;
const CODES_PER_WINDOW = 5;
const SESSION_TTL_MS = 60 * 24 * 60 * 60_000;
/** Sliding expiry is pushed back at most this often, to spare D1 writes. */
const SESSION_TOUCH_MS = 60_000;
const SESSION_PREFIX = "sps_";

export type SessionUser = { id: string; email: string };

function codeHash(env: Env, email: string, code: string) {
  return hashToken(
    `superpaper-sign-in-code:${email}:${code}`,
    env.OAUTH_TOKEN_PEPPER,
  );
}

function sessionHash(env: Env, token: string) {
  return hashToken(`superpaper-session:${token}`, env.OAUTH_TOKEN_PEPPER);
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

/** A uniformly random 6-digit code. */
function randomCode(): string {
  const limit = 4_294_000_000; // largest multiple of 1e6 below 2^32
  const value = new Uint32Array(1);
  do crypto.getRandomValues(value);
  while (value[0] >= limit);
  return (value[0] % 1_000_000).toString().padStart(6, "0");
}

/** Emails a fresh 6-digit code. Rate limited per address. */
export async function sendSignInCode(env: Env, emailInput: unknown) {
  const email = normalizeEmail(emailInput);
  const now = Date.now();
  const recent = await env.DB.prepare(
    "select count(*) as count from auth_codes where email = ? and created_at > ?",
  )
    .bind(email, now - CODE_WINDOW_MS)
    .first<{ count: number }>();
  if ((recent?.count ?? 0) >= CODES_PER_WINDOW) {
    throw new HttpError(
      429,
      "Too many codes requested. Wait a few minutes and try again.",
    );
  }
  const code = randomCode();
  await env.DB.prepare(
    "insert into auth_codes (id, email, code_hash, expires_at, created_at) values (?, ?, ?, ?, ?)",
  )
    .bind(
      crypto.randomUUID(),
      email,
      codeHash(env, email, code),
      now + CODE_TTL_MS,
      now,
    )
    .run();
  await sendSignInCodeEmail(env, email, code);
  return { sent: true as const };
}

/**
 * Checks a code. On success, consumes it and creates the account on first
 * sign-in. The workspace itself is created by its Durable Object on first
 * use.
 */
export async function verifySignInCode(
  env: Env,
  emailInput: unknown,
  codeInput: unknown,
): Promise<{ user: SessionUser; created: boolean }> {
  const email = normalizeEmail(emailInput);
  const code = normalizeCode(codeInput);
  const now = Date.now();
  const invalid = new HttpError(401, "That code is invalid or has expired.");
  const pending = await env.DB.prepare(
    `select id, code_hash, attempts from auth_codes
     where email = ? and consumed_at is null and expires_at > ?
     order by created_at desc limit 1`,
  )
    .bind(email, now)
    .first<{ id: string; code_hash: string; attempts: number }>();
  if (!pending || pending.attempts >= CODE_ATTEMPTS) throw invalid;
  if (!safeEqual(pending.code_hash, codeHash(env, email, code))) {
    await env.DB.prepare(
      "update auth_codes set attempts = attempts + 1 where id = ?",
    )
      .bind(pending.id)
      .run();
    throw invalid;
  }
  // Only one concurrent verification can consume the code.
  const consumed = await env.DB.prepare(
    `update auth_codes set consumed_at = ?
     where id = ? and consumed_at is null and attempts < ?`,
  )
    .bind(now, pending.id, CODE_ATTEMPTS)
    .run();
  if (consumed.meta.changes !== 1) throw invalid;
  const inserted = await env.DB.prepare(
    `insert into users (id, email, created_at) values (?, ?, ?)
     on conflict (email) do nothing
     returning id, email`,
  )
    .bind(crypto.randomUUID(), email, now)
    .first<SessionUser>();
  if (inserted) return { user: inserted, created: true };
  const existing = await env.DB.prepare(
    "select id, email from users where email = ?",
  )
    .bind(email)
    .first<SessionUser>();
  if (!existing) throw invalid;
  return { user: existing, created: false };
}

export async function createSession(env: Env, userId: string) {
  const token = `${SESSION_PREFIX}${randomToken(32)}`;
  const now = Date.now();
  await env.DB.prepare(
    `insert into sessions (id, user_id, token_hash, expires_at, last_used_at, created_at)
     values (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      userId,
      sessionHash(env, token),
      now + SESSION_TTL_MS,
      now,
      now,
    )
    .run();
  return token;
}

export async function verifySessionToken(
  env: Env,
  token: string,
): Promise<SessionUser | undefined> {
  if (!token.startsWith(SESSION_PREFIX)) return;
  const now = Date.now();
  const row = await env.DB.prepare(
    `select s.id as sessionId, s.last_used_at as lastUsedAt, u.id, u.email
     from sessions s join users u on u.id = s.user_id
     where s.token_hash = ? and s.expires_at > ?`,
  )
    .bind(sessionHash(env, token), now)
    .first<SessionUser & { sessionId: string; lastUsedAt: number }>();
  if (!row) return;
  // Sliding expiry: use pushes the session's end back.
  if (now - row.lastUsedAt > SESSION_TOUCH_MS) {
    await env.DB.prepare(
      "update sessions set last_used_at = ?, expires_at = ? where id = ?",
    )
      .bind(now, now + SESSION_TTL_MS, row.sessionId)
      .run();
  }
  return { id: row.id, email: row.email };
}

export async function deleteSession(env: Env, token: string) {
  await env.DB.prepare("delete from sessions where token_hash = ?")
    .bind(sessionHash(env, token))
    .run();
}
