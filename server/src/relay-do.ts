/**
 * `RelayDO` stub (`docs/SPEC.md` §4.2, §13).
 *
 * The binding and class exist so the Worker's configuration is final, but the encrypted phone relay ships with
 * P14. This class accepts no socket and stores nothing; it answers 501 instead of pretending to relay.
 */

export class RelayDO {
  private readonly notEnabled = { error: "relay_not_enabled" };

  /**
   * Answers every relay request with a clear not-implemented response.
   * @returns A 501 JSON response.
   */
  fetch(): Response {
    return Response.json(this.notEnabled, { status: 501 });
  }
}
