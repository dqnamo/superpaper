import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { init } from "@instantdb/admin";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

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

function optionalLocalEnv(name, fallback) {
  try {
    return localEnv(name);
  } catch {
    return fallback;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function json(response) {
  const body = await response.json();
  return { response, body };
}

const origin = (
  process.env.APP_ORIGIN ?? "https://projectpaper-hyperaide.vercel.app"
).replace(/\/$/, "");
const resource = `${origin}/mcp`;
const redirectUri = "https://example.com/projectpaper-oauth-smoke";
const email = process.env.SMOKE_USER_EMAIL ?? "jp@interface.london";
const control = init({
  apiURI: optionalLocalEnv("INSTANT_API_URI", "https://api.instantdb.com"),
  appId: localEnv("NEXT_PUBLIC_INSTANT_APP_ID"),
  adminToken: localEnv("INSTANT_APP_ADMIN_TOKEN"),
});
const instantRefreshToken = await control.auth.createToken({ email });

const invalidRegistration = await fetch(`${origin}/oauth/register`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    client_name: "Projectpaper invalid redirect smoke",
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
      client_name: "Projectpaper production smoke",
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
        authorization: `Bearer ${instantRefreshToken}`,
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
  "https://example.com/not-projectpaper",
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
  name: "projectpaper-scope-smoke",
  version: "0.1.0",
});
const readTransport = new StreamableHTTPClientTransport(new URL(resource), {
  authProvider: { token: async () => readTokens.body.access_token },
});
await readClient.connect(readTransport);
const denied = await readClient.callTool({
  name: "records_list",
  arguments: { entity: "notes" },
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
  "Projectpaper OAuth smoke passed: registration, PKCE, audience, reuse, scopes, rotation, revocation, provisioning, and MCP.",
);
