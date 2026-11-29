/**
 * Permanently deletes an account: the workspace Durable Object's whole
 * database (closing any open browser tabs), then the user row, which takes
 * every session, API key, OAuth grant and token with it (ON DELETE CASCADE),
 * and the sign-in codes for the address.
 *
 * The workspace goes first, so a failure part-way never leaves data behind
 * an account that no longer exists.
 */
export async function deleteAccount(env: Env, userId: string) {
  const user = await env.DB.prepare("select email from users where id = ?")
    .bind(userId)
    .first<{ email: string }>();
  await env.WORKSPACE.getByName(userId).destroy();
  if (!user) return;
  await env.DB.batch([
    env.DB.prepare("delete from users where id = ?").bind(userId),
    env.DB.prepare("delete from auth_codes where email = ?").bind(user.email),
  ]);
}
