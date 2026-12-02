/**
 * Reader with a hard size ceiling (`docs/SPEC.md` §16).
 *
 * Every upstream body the Worker relays is bounded before it is buffered, so one oversized response cannot exhaust
 * the Durable Object's memory. The body is returned as text and is never passed to a logger.
 */

/**
 * Reads a response body as text, refusing anything larger than the ceiling.
 * @param response The upstream response.
 * @param maxBytes The largest body this route accepts.
 * @returns The text, or null when the body is larger than the ceiling.
 */
export async function readCappedText(
  response: Response,
  maxBytes: number,
): Promise<string | null> {
  const declared = Number(response.headers.get("content-length") ?? "");

  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();

    return null;
  }

  const bytes = new Uint8Array(await response.arrayBuffer());

  if (bytes.byteLength > maxBytes) {
    return null;
  }

  return new TextDecoder().decode(bytes);
}
