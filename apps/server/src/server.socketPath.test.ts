import { afterEach, describe, expect, it } from "vitest";
import {
  createTestServer,
  type TTestServer,
} from "./__tests__/utils/createTestServer";

/**
 * The HTTP handler of the server answers every unknown path with a 404. The
 * Socket.IO engine answers its handshake in a later tick, so the handler must
 * not answer the polling requests: otherwise the client gets the 404 and the
 * polling transport never works.
 */
describe("Socket.IO polling handshake", () => {
  let server: TTestServer | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it("answers the polling handshake with the engine.io open packet", async () => {
    server = await createTestServer();

    const response = await fetch(
      `${server.url}/socket.io/?EIO=4&transport=polling`,
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    // engine.io frames the handshake as "0" + the open packet.
    expect(body.startsWith("0")).toBe(true);
    expect(body).toContain('"sid"');
  });

  it("still serves the health probe", async () => {
    server = await createTestServer();

    const response = await fetch(`${server.url}/health`);

    expect(response.status).toBe(200);
  });

  it("answers an unknown path with a 404", async () => {
    server = await createTestServer();

    const response = await fetch(`${server.url}/nope`);

    expect(response.status).toBe(404);
  });
});
