/**
 * Decide what the sign-in field contains: an e-mail address or a short login id
 * (e.g. `admin`). Shared by the sign-in form, the bootstrap admin seed and the
 * unit tests, so all three agree.
 *
 * Values are lower-cased because Better Auth stores the username case-insensitively
 * (unique index on lower("username")) and stores e-mails lower-cased.
 */
export type LoginIdentifier =
  | { kind: "email"; value: string }
  | { kind: "username"; value: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** True for something shaped like an e-mail address (sign-up needs one). */
export function isEmailAddress(value: string): boolean {
  return EMAIL.test(value.trim());
}

/** `null` for an empty field; otherwise the kind plus the normalised value. */
export function resolveLoginIdentifier(raw: string): LoginIdentifier | null {
  const value = raw.trim();
  if (!value) return null;
  return value.includes("@")
    ? { kind: "email", value: value.toLowerCase() }
    : { kind: "username", value: value.toLowerCase() };
}
