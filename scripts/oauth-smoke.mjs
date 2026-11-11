import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import postgres from "postgres";

function localEnv(name) {
  if (process.env[name]) return process.env[name];
  const source = readFileSync(".env.local", "utf8");
  const line = source
    .split(/\r?\n/)
    .filter((candidate) => candidate.startsWith(`${name}=`))
    .at(-1);
  const raw = line?.slice(name.length + 1).trim();
  if (!raw) throw new Error(`${name} is required.`);
  const quoted = raw.match(/^(["'])(.*)\1$/);
  return quoted ? quoted[2] : raw;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function json(response) {
  const body = await response.json();
  return { response, body };
}

const origin = (process.env.APP_ORIGIN ?? "https://superpaper.app").replace(
  /\/$/,
  "",
);
const resource = `${origin}/mcp`;
const redirectUri = "https://example.com/superpaper-oauth-smoke";
const email = process.env.SMOKE_USER_EMAIL ?? "jp@interface.london";
/**
 * Signs the smoke user in without a mailbox: creates (or reuses) the account
 * and writes a short-lived session row directly, hashed exactly as
 * lib/server/auth.ts does. Needs DATABASE_URL and OAUTH_TOKEN_PEPPER for the
 * target deployment.
 */
async function createSmokeSession() {
  const sql = postgres(localEnv("DATABASE_URL"), { max: 1, prepare: false });
  try {
    const [user] = await sql`
      insert into users (id, email) values (${randomUUID()}, ${email})
      on conflict (email) do update set email = excluded.email
      returning id`;
    const token = `sps_${randomBytes(32).toString("base64url")}`;
    const tokenHash = createHmac("sha256", localEnv("OAUTH_TOKEN_PEPPER"))
      .update(`superpaper-session:${token}`)
      .digest("base64url");
    await sql`
      insert into sessions (id, user_id, token_hash, expires_at)
      values (${randomUUID()}, ${user.id}, ${tokenHash},
              ${new Date(Date.now() + 15 * 60_000)})`;
    return token;
  } finally {
    await sql.end();
  }
}
const sessionToken = await createSmokeSession();

const invalidRegistration = await fetch(`${origin}/oauth/register`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    client_name: "Superpaper invalid redirect smoke",
    redirect_uris: ["http://agent.example/callback"],
    token_endpoint_auth_method: "none",
  }),
});
assert(
  invalidRegistration.status === 400,
  `Invalid redirect returned ${invalidRegistration.status}, expected 400.`,
);

const registration = await json(
  await fetch(`${origin}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Superpaper production smoke",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
    }),
  }),
);
assert(registration.response.status === 201, "Dynamic registration failed.");
const clientId = registration.body.client_id;

async function authorize(scope) {
  const verifier = randomBytes(64).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("base64url");
  const authorization = await json(
    await fetch(`${origin}/api/oauth/authorize`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${sessionToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        clientId,
        redirectUri,
        responseType: "code",
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
        scope,
        state,
        resource,
        approved: true,
      }),
    }),
  );
  assert(
    authorization.response.ok,
    `Authorization failed: ${JSON.stringify(authorization.body)}`,
  );
  const redirect = new URL(authorization.body.redirect);
  assert(redirect.searchParams.get("state") === state, "OAuth state changed.");
  const code = redirect.searchParams.get("code");
  assert(code, "Authorization response did not include a code.");
  return { code, verifier };
}

async function exchange(auth, audience = resource) {
  return json(
    await fetch(`${origin}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: auth.code,
        client_id: clientId,
        redirect_uri: redirectUri,
        code_verifier: auth.verifier,
        resource: audience,
      }),
    }),
  );
}

async function revoke(token) {
  const response = await fetch(`${origin}/oauth/revoke`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  });
  assert(response.ok, "Token revocation failed.");
}

const fullAuthorization = await authorize(
  "schema:read schema:write data:read data:write",
);
const wrongAudience = await exchange(
  fullAuthorization,
  "https://example.com/not-superpaper",
);
assert(
  wrongAudience.response.status === 400 &&
    wrongAudience.body.error === "invalid_target",
  "Token exchange accepted the wrong audience.",
);
const fullTokens = await exchange(fullAuthorization);
assert(fullTokens.response.ok, "Authorization-code exchange failed.");
const codeReuse = await exchange(fullAuthorization);
assert(
  codeReuse.response.status === 400 && codeReuse.body.error === "invalid_grant",
  "Authorization code reuse was not rejected.",
);

const readAuthorization = await authorize("schema:read");
const readTokens = await exchange(readAuthorization);
assert(readTokens.response.ok, "Read-only token exchange failed.");
const readClient = new Client({
  name: "superpaper-scope-smoke",
  version: "0.1.0",
});
const readTransport = new StreamableHTTPClientTransport(new URL(resource), {
  authProvider: { token: async () => readTokens.body.access_token },
});
await readClient.connect(readTransport);
const denied = await readClient.callTool({
  name: "query",
  arguments: { query: { notes: {} } },
});
assert(denied.isError, "A read-only token received data:read access.");
await readClient.close();

process.env.MCP_ENDPOINT = resource;
process.env.MCP_ACCESS_TOKEN = fullTokens.body.access_token;
await import(`./mcp-smoke.mjs?run=${Date.now()}`);

const rotated = await json(
  await fetch(`${origin}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: fullTokens.body.refresh_token,
      client_id: clientId,
      resource,
    }),
  }),
);
assert(rotated.response.ok, "Refresh-token rotation failed.");
const reused = await json(
  await fetch(`${origin}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: fullTokens.body.refresh_token,
      client_id: clientId,
      resource,
    }),
  }),
);
assert(
  reused.response.status === 400 && reused.body.error === "invalid_grant",
  "Refresh-token reuse was not rejected.",
);
const revokedFamily = await json(
  await fetch(`${origin}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: rotated.body.refresh_token,
      client_id: clientId,
      resource,
    }),
  }),
);
assert(
  revokedFamily.response.status === 400 &&
    revokedFamily.body.error === "invalid_grant",
  "Refresh-token family was not revoked after reuse.",
);

await Promise.all([
  revoke(fullTokens.body.access_token),
  revoke(readTokens.body.access_token),
  revoke(rotated.body.access_token),
]);
const revokedAccess = await fetch(resource, {
  method: "POST",
  headers: {
    authorization: `Bearer ${fullTokens.body.access_token}`,
    "content-type": "application/json",
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "revocation-smoke", version: "0.1.0" },
    },
  }),
});
assert(revokedAccess.status === 401, "Revoked access token was accepted.");

console.log(
  "Superpaper OAuth smoke passed: registration, PKCE, audience, reuse, scopes, rotation, revocation, provisioning, and MCP.",
);
