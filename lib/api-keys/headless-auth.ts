export function normalizeHeadlessEmail(value: unknown): string {
  if (typeof value !== "string") throw new Error("Email is required.");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }
  return email;
}

export function normalizeMagicCode(value: unknown): string {
  if (typeof value !== "string") throw new Error("Magic code is required.");
  const code = value.trim();
  if (!code || code.length > 64 || /\s/.test(code)) {
    throw new Error("Enter a valid magic code.");
  }
  return code;
}
