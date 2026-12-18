/** Chat validation helpers (pure). Messages are always rendered as text. */

export const CHAT_MAX_BODY = 1000;
export const CHAT_MAX_NAME = 60;
export const CHAT_MAX_CONTACT = 120;

export type ChatDraft = { body: string; name: string; contact: string };

/** Remove ASCII control characters (optionally angle brackets), cap length. */
function cleanText(raw: unknown, max: number, options: { allowNewlines?: boolean; stripAngles?: boolean } = {}): string {
  const value = String(raw ?? "").replace(/\r\n/g, "\n");
  let out = "";
  let length = 0;
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    const isControl = code < 32 || code === 127;
    if (isControl) {
      if (options.allowNewlines && ch === "\n") {
        // keep newline
      } else if (options.allowNewlines && ch === "\t") {
        // keep tab
      } else {
        continue;
      }
    }
    if (options.stripAngles && (ch === "<" || ch === ">")) continue;
    out += ch;
    length += 1;
    if (length >= max) break;
  }
  return out.trim();
}

export function normalizeChatDraft(input: {
  body?: unknown;
  name?: unknown;
  contact?: unknown;
}): ChatDraft {
  return {
    body: cleanText(input.body, CHAT_MAX_BODY, { allowNewlines: true }),
    name: cleanText(input.name, CHAT_MAX_NAME, { stripAngles: true }),
    contact: cleanText(input.contact, CHAT_MAX_CONTACT, { stripAngles: true }),
  };
}

/** Guest threads are scoped to the server-issued anon cookie id. */
export function guestThreadKey(anonId: string): string {
  return `guest:${anonId}`;
}

export function memberThreadKey(userId: string): string {
  return `user:${userId}`;
}

export function threadKeyFor(input: { userId?: string | null; anonId?: string | null }): string {
  if (input.userId) return memberThreadKey(input.userId);
  if (input.anonId) return guestThreadKey(input.anonId);
  return "";
}
