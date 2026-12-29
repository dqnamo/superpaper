# @dqnamo/superpaper-react

Build apps on a person's Superpaper workspace. People sign in with their
Superpaper account, and your app reads and writes their records.

- **Instant.** The workspace is kept in the browser (IndexedDB). Queries run
  against that copy, so they return without waiting on the network.
- **Live.** Changes from other tabs, devices, Superpaper itself, or an AI
  over MCP show up as they happen.
- **Optimistic.** Writes show at once. Superpaper then confirms them, or
  refuses them and they're rolled back.
- **Offline.** The app opens from the saved copy, and changes made offline
  are sent when the connection returns.

It's the same sync engine and query evaluator the Superpaper web app runs.

```tsx
import { init } from "@dqnamo/superpaper-react";

const db = init({ appName: "Tasks" });

function App() {
  const { status, signIn, signOut } = db.useAuth();
  if (status === "loading") return null;
  if (status === "signed-out")
    return <button onClick={signIn}>Sign in with Superpaper</button>;
  return <Tasks />;
}

function Tasks() {
  const { data, isLoading, error } = db.useQuery({
    tasks: { $: { where: { status: "todo" }, order: { createdAt: "desc" } } },
  });
  const add = (title: string) => {
    const now = new Date().toISOString();
    db.transact(
      db.tx.tasks[db.id()].update({ title, status: "todo", createdAt: now, updatedAt: now }),
    );
  };
  // ...
}
```

A complete example app (`examples/tasks`) lives in the Superpaper repo.

## Signing in

`signIn()` sends the person to Superpaper's consent screen. It shows your
app's name, what it asks for, and where it returns. When they allow it, they
come back to your page and the SDK finishes signing in. This is OAuth 2.1
with PKCE, done entirely in the browser, so there is no backend to run and
no secret to keep.

```ts
init({
  appName: "Tasks", // shown on the consent screen
  scopes: ["schema:read", "data:read", "data:write"], // the default
});
```

By default the app registers itself with Superpaper on first sign-in and
returns people to the page they signed in from. To use a fixed client, set
both `clientId` and `redirectUri`. Register it once with
`POST https://superpaper.app/oauth/register`:

```bash
curl -X POST https://superpaper.app/oauth/register \
  -H 'content-type: application/json' \
  -d '{"client_name":"Tasks","redirect_uris":["https://tasks.example/"]}'
```

`useAuth().user.id` is a stable id for the person in your app. It isn't their
Superpaper account id, and each app sees a different one.

Leave out `data:write` for a read-only app: Superpaper refuses its writes.

## Reading

Queries are SuperQL, the same language Superpaper's views and MCP `query`
tool use. Nest relations to follow links:

```ts
const { data } = db.useQuery({
  notes: {
    $: { where: { "tags.name": "work" }, order: { updatedAt: "desc" }, limit: 20 },
    tags: {},
  },
});
// data.notes: [{ id, title, body, createdAt, updatedAt, tags: [{ id, name }] }]
```

- `where` takes field values or `{ $gt, $gte, $lt, $lte, $ne, $in, $like, $ilike, $isNull }`.
- `order` needs an indexed field.
- A top-level list returns 50 rows by default and at most 100. Use `offset`
  to page.

Outside React, use `db.subscribeQuery(query, callback)`, or
`await db.queryOnce(query)`.

## Writing

```ts
db.transact(db.tx.notes[db.id()].update({ title: "Hi", createdAt: now, updatedAt: now }));
db.transact(db.tx.notes[id].merge({ body: "More" }));        // change some fields
db.transact(db.tx.notes[id].delete());
db.transact(db.tx.notes[id].link({ tags: tagId }));          // or unlink
db.transact([/* several at once, all or nothing */]);
```

The change shows in every query straight away. The promise settles when
Superpaper has confirmed it, and rejects if it was refused (and rolled back).
You don't have to await it. While offline it waits for the connection.

## Other hooks

- `db.useStatus()`: `"connecting"`, `"online"` or `"offline"`.
- `db.useSchema()`: the workspace's entities, fields and links.

## Running against a local Superpaper

```ts
init({
  origin: "http://localhost:3000",
  syncUrl: "ws://localhost:8787/sync",
});
```

## Good to know

- The whole workspace is synced to the browser. That's fast at personal
  scale, and it means any app someone approves can read all of their
  records, so ask only for the scopes you need.
- Access tokens last an hour, and the SDK refreshes them by itself.
- People allow your app once. Signing in again after signing out doesn't ask
  again, unless you ask for more scopes. That is per OAuth client, and an app
  without a `clientId` registers one in each browser, so set a fixed
  `clientId` to be asked once across devices.
- Disconnecting the app in Superpaper's Settings signs it out everywhere
  straight away.
- The SDK doesn't change the schema yet. Create entities in Superpaper's
  schema builder or over MCP.
