/**
 * Safe reads of third-party HTTP answers for the aggregator (audit A-14, D-W-08): bodies are read
 * with a size cap, and every third-party fetch passes `redirect: "error"` (THIRD_PARTY_FETCH), so a
 * compromised upstream cannot bounce the server to another (for example internal) address.
 */

/** Spread into every third-party fetch: never follow a redirect. */
export const THIRD_PARTY_FETCH = { redirect: "error" } as const satisfies RequestInit;

export class BodyTooLargeError extends Error {
  constructor() {
    super("too large");
    this.name = "BodyTooLargeError";
  }
}

/** Reads a response body as text, refusing anything larger than `max` bytes. */
export async function readCapped(res: Response, max: number): Promise<string> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > max) throw new BodyTooLargeError();
  if (!res.body) {
    const text = await res.text();
    if (text.length > max) throw new BodyTooLargeError();
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
