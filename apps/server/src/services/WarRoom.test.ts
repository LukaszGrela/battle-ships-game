import { expect, describe, it, vi } from "vitest";
import { EGamePhase, IPlayer, TCellStatusShipId, TShip } from "@repo/types";
import { WarRoom } from "./WarRoom";
import GameEventServiceSingleton from "./game-event.service";

const createPlayer = (id: string, owner = false): IPlayer => ({
  id,
  name: `${id}-name`,
  seed: id.length * 10,
  active: true,
  ready: false,
  owner,
});

const createFleet = (): (TShip & {
  type: "pending";
  id: TCellStatusShipId;
})[] =>
  [5, 4, 3, 3, 2].map((size, index) => ({
    id: (index + 1) as TCellStatusShipId,
    size,
    type: "pending",
    placed: true,
    coords: { x: 0, y: index * 2 },
    orientation: "horizontal",
  }));

const createFinishedWarRoom = () => {
  const room = new WarRoom("room-1", "Test Room", createPlayer("owner", true));
  room.addPlayer(createPlayer("opponent"));
  expect(room.placeShips("owner", createFleet())).toBe(true);
  expect(room.placeShips("opponent", createFleet())).toBe(true);
  expect(room.getPhase()).toBe(EGamePhase.Playing);
  expect(room.forfeit("owner")).toBe(true);
  expect(room.getPhase()).toBe(EGamePhase.Finished);
  return room;
};

const createExpiredRematchWarRoom = () => {
  const room = createFinishedWarRoom();
  expect(room.requestRematch("opponent")).toBe(1);

  const serialized = JSON.parse(room.serialize());
  serialized.rematchRequest.expiresAt = new Date(
    Date.now() - 1_000,
  ).toISOString();

  return WarRoom.deserialize(JSON.stringify(serialized));
};

vi.mock("../utils/createId", () => ({
  createId: vi.fn(() => "00000000-0000-4000-8000-000000000001"),
}));

describe("WarRoom", () => {
  describe("requestRematch", () => {
    it("rejects requests when the current game is not finished", () => {
      const room = new WarRoom(
        "room-1",
        "Test Room",
        createPlayer("owner", true),
      );

      expect(room.requestRematch("owner")).toBe(-1);
    });

    it("rejects a request from a player who is not in the finished game", () => {
      const room = createFinishedWarRoom();

      expect(room.requestRematch("unknown-player")).toBe(-2);
    });

    it("records a pending request and rejects a duplicate pending request", () => {
      const room = createFinishedWarRoom();

      expect(room.requestRematch("opponent")).toBe(1);
      expect(room.requestRematch("owner")).toBe(-3);
      expect(room.getGameState("owner")?.rematchRequest).toEqual({
        requestId: "00000000-0000-4000-8000-000000000001",
        requestorId: "opponent",
        status: "pending",
        name: "opponent-name",
        seed: 80,
        expiresAt: expect.any(String),
      });
    });

    it("rejects a new request after a previous request was rejected", () => {
      const room = createFinishedWarRoom();
      expect(room.requestRematch("opponent")).toBe(1);

      const serialized = JSON.parse(room.serialize());
      serialized.rematchRequest.status = "rejected";
      const restored = WarRoom.deserialize(JSON.stringify(serialized));

      expect(restored.requestRematch("owner")).toBe(-4);
    });

    it("treats an overdue pending request as timed out and blocks a new one", () => {
      const room = createExpiredRematchWarRoom();

      expect(room.requestRematch("owner")).toBe(-4);
      expect(room.getGameState("owner")?.rematchRequest).toMatchObject({
        requestorId: "opponent",
        status: "cancelled",
        cancelledReason: "timeout",
      });
    });
  });

  describe("rejectRematch", () => {
    it("returns an error when the game is not finished", () => {
      const room = new WarRoom(
        "room-1",
        "Test Room",
        createPlayer("owner", true),
      );

      expect(room.rejectRematch("owner")).toBe(-1);
    });

    it("rejects unknown players and requests when there is no pending rematch", () => {
      const room = createFinishedWarRoom();

      expect(room.rejectRematch("unknown-player")).toBe(-2);
      expect(room.rejectRematch("owner")).toBe(-3);
    });

    it("prevents the requestor from rejecting their own rematch request", () => {
      const room = createFinishedWarRoom();
      expect(room.requestRematch("opponent")).toBe(1);

      expect(room.rejectRematch("opponent")).toBe(-4);
      expect(room.getGameState("owner")?.rematchRequest?.status).toBe(
        "pending",
      );
    });

    it("marks a pending rematch request as rejected", () => {
      const room = createFinishedWarRoom();
      expect(room.requestRematch("opponent")).toBe(1);

      expect(room.rejectRematch("owner")).toBe(1);
      expect(room.getGameState("owner")?.rematchRequest).toEqual({
        requestId: "00000000-0000-4000-8000-000000000001",
        requestorId: "opponent",
        status: "rejected",
        name: "opponent-name",
        seed: 80,
        expiresAt: expect.any(String),
      });
      expect(room.rejectRematch("owner")).toBe(-3);
    });

    it("does not reject an expired request after its deadline", () => {
      const room = createExpiredRematchWarRoom();

      expect(room.rejectRematch("owner")).toBe(-5);
      expect(room.getGameState("owner")?.rematchRequest).toMatchObject({
        requestorId: "opponent",
        status: "cancelled",
        cancelledReason: "timeout",
      });
    });
  });

  describe("acceptRematch", () => {
    it("returns an error when the game is not finished", () => {
      const room = new WarRoom(
        "room-1",
        "Test Room",
        createPlayer("owner", true),
      );

      expect(room.acceptRematch("owner")).toBe(-1);
    });

    it("rejects unknown players and games without a pending request", () => {
      const room = createFinishedWarRoom();

      expect(room.acceptRematch("unknown-player")).toBe(-2);
      expect(room.acceptRematch("owner")).toBe(-3);
    });

    it("prevents the requestor from accepting their own rematch request", () => {
      const room = createFinishedWarRoom();
      expect(room.requestRematch("opponent")).toBe(1);

      expect(room.acceptRematch("opponent")).toBe(-4);
      expect(room.getPhase()).toBe(EGamePhase.Finished);
      expect(room.battlesPlayed).toBe(0);
    });

    it("starts a new placement game and preserves the accepted finished battle", () => {
      const room = createFinishedWarRoom();
      expect(room.requestRematch("owner")).toBe(1);

      expect(room.acceptRematch("opponent")).toBe(1);

      expect(room.getPhase()).toBe(EGamePhase.Placement);
      expect(room.playersCount).toBe(2);
      expect(room.battlesPlayed).toBe(1);
      expect(room.getPlayer("opponent")).toMatchObject({
        id: "opponent",
        ready: false,
        owner: true,
      });
      expect(room.getPlayer("owner")).toMatchObject({
        id: "owner",
        ready: false,
      });
      expect(room.getPlayer("owner")?.owner).toBeUndefined();

      const serialized = JSON.parse(room.serialize()) as {
        battles: string[];
        rematchRequest?: unknown;
      };
      const previousBattle = JSON.parse(serialized.battles[0]!) as {
        phase: EGamePhase;
        rematchRequest: {
          requestorId: string;
          status: string;
          name: string;
          seed: number;
        };
      };

      expect(previousBattle.phase).toBe(EGamePhase.Finished);
      expect(previousBattle.rematchRequest).toEqual({
        requestId: "00000000-0000-4000-8000-000000000001",
        requestorId: "owner",
        status: "accepted",
        name: "owner-name",
        seed: 50,
        expiresAt: expect.any(String),
      });
      expect(serialized.rematchRequest).toBeUndefined();
    });

    it("does not accept a request after its deadline even if the timer callback has not run", () => {
      const room = createExpiredRematchWarRoom();

      expect(room.acceptRematch("owner")).toBe(-5);
      expect(room.getPhase()).toBe(EGamePhase.Finished);
      expect(room.getGameState("owner")?.rematchRequest).toMatchObject({
        requestorId: "opponent",
        status: "cancelled",
        cancelledReason: "timeout",
      });
    });
  });

  describe("cancelRematch", () => {
    it("returns an error when the game is not finished", () => {
      const room = new WarRoom(
        "room-1",
        "Test Room",
        createPlayer("owner", true),
      );

      expect(room.cancelRematch("owner")).toBe(-1);
    });

    it("rejects unknown players and requests without a pending rematch", () => {
      const room = createFinishedWarRoom();

      expect(room.cancelRematch("unknown-player")).toBe(-2);
      expect(room.cancelRematch("owner")).toBe(-3);
    });

    it("allows only the requestor to cancel a pending request", () => {
      const room = createFinishedWarRoom();
      expect(room.requestRematch("opponent")).toBe(1);

      expect(room.cancelRematch("owner")).toBe(-4);
      expect(room.getGameState("owner")?.rematchRequest?.status).toBe(
        "pending",
      );
    });

    it("marks the request as cancelled and blocks another request", () => {
      const room = createFinishedWarRoom();
      expect(room.requestRematch("opponent")).toBe(1);

      expect(room.cancelRematch("opponent")).toBe(1);
      expect(room.getGameState("owner")?.rematchRequest).toMatchObject({
        requestorId: "opponent",
        status: "cancelled",
        cancelledReason: "cancelled",
      });
      expect(room.cancelRematch("opponent")).toBe(-3);
      expect(room.requestRematch("owner")).toBe(-4);
      expect(room.requestRematch("opponent")).toBe(-4);
    });

    it("does not let a late cancel overwrite an expired request", () => {
      const room = createExpiredRematchWarRoom();

      expect(room.cancelRematch("opponent")).toBe(-5);
      expect(room.getGameState("owner")?.rematchRequest).toMatchObject({
        requestorId: "opponent",
        status: "cancelled",
        cancelledReason: "timeout",
      });
    });
  });

  describe("expireRematch", () => {
    it("does nothing when there is no pending request", () => {
      const room = createFinishedWarRoom();

      expect(room.expireRematch()).toBe(-3);
      expect(room.getGameState("owner")?.rematchRequest).toBeUndefined();
    });

    it("cancels a pending request as timed out and blocks another request", () => {
      const room = createFinishedWarRoom();
      expect(room.requestRematch("opponent")).toBe(1);

      expect(room.expireRematch()).toBe(1);
      expect(room.getGameState("owner")?.rematchRequest).toMatchObject({
        requestorId: "opponent",
        status: "cancelled",
        cancelledReason: "timeout",
      });
      expect(room.expireRematch()).toBe(-3);
      expect(room.requestRematch("owner")).toBe(-4);
    });

    it("does not overwrite an accepted request", () => {
      const room = createFinishedWarRoom();
      expect(room.requestRematch("opponent")).toBe(1);
      expect(room.acceptRematch("owner")).toBe(1);

      expect(room.expireRematch()).toBe(-3);
      expect(room.getPhase()).toBe(EGamePhase.Placement);
    });
  });

  describe("invite decline", () => {
    it("revokes the link and records the decline in the room state", () => {
      const room = new WarRoom(
        "room-decline",
        "Declined Room",
        createPlayer("owner", true),
      );
      const invite = room.createInvite();

      const declinedAt = room.declineInvite(invite.token);

      expect(declinedAt).toEqual(expect.any(String));
      expect(room.hasValidInvite(invite.token)).toBe(false);
      expect(room.getInvite()).toBeUndefined();
      expect(room.getInviteDeclinedAt()).toBe(declinedAt);
      expect(room.getGameState("owner")?.inviteDeclinedAt).toBe(declinedAt);
    });

    it("does not treat an expired token as a decline", () => {
      const room = new WarRoom(
        "room-expired-decline",
        "Expired Room",
        createPlayer("owner", true),
      );
      const invite = room.createInvite(-1_000);

      expect(room.declineInvite(invite.token)).toBeUndefined();
      expect(room.getInvite()).toEqual(invite);
      expect(room.getInviteDeclinedAt()).toBeUndefined();
    });

    it("refuses to decline once the room is no longer waiting", () => {
      const room = new WarRoom(
        "room-started-decline",
        "Started Room",
        createPlayer("owner", true),
      );
      const invite = room.createInvite();
      expect(room.addPlayer(createPlayer("opponent"))).toBe(true);

      expect(room.declineInvite(invite.token)).toBeUndefined();
      expect(room.getInviteDeclinedAt()).toBeUndefined();
      expect(room.getPhase()).toBe(EGamePhase.Placement);
    });

    it("clears the decline notice when the host generates a new link", () => {
      const room = new WarRoom(
        "room-new-link",
        "New Link Room",
        createPlayer("owner", true),
      );
      const first = room.createInvite();
      expect(room.declineInvite(first.token)).toEqual(expect.any(String));

      const second = room.createInvite();

      expect(room.getInviteDeclinedAt()).toBeUndefined();
      expect(room.hasValidInvite(first.token)).toBe(false);
      expect(room.hasValidInvite(second.token)).toBe(true);
      expect(room.getGameState("owner")?.inviteDeclinedAt).toBeUndefined();
    });
  });

  describe("serialization", () => {
    it("preserves a pending rematch request when the room is serialized and restored", () => {
      const room = createFinishedWarRoom();
      expect(room.requestRematch("opponent")).toBe(1);

      const restored = WarRoom.deserialize(room.serialize());

      expect(restored.id).toBe(room.id);
      expect(restored.name).toBe(room.name);
      expect(restored.getPhase()).toBe(EGamePhase.Finished);
      expect(restored.getGameState("owner")?.rematchRequest).toEqual({
        requestId: "00000000-0000-4000-8000-000000000001",
        requestorId: "opponent",
        status: "pending",
        name: "opponent-name",
        seed: 80,
        expiresAt: expect.any(String),
      });
      expect(restored.requestRematch("owner")).toBe(-3);
    });

    it("preserves the private flag and invite token across a snapshot", () => {
      const room = new WarRoom(
        "room-private",
        "Private Room",
        createPlayer("owner", true),
      );
      room.setPrivate(true);
      const invite = room.createInvite();

      const restored = WarRoom.deserialize(room.serialize());

      expect(restored.isPrivate()).toBe(true);
      expect(restored.getInvite()).toEqual(invite);
      expect(restored.hasValidInvite(invite.token)).toBe(true);
    });

    it("rejects an invite restored with an unusable expiry", () => {
      const room = new WarRoom(
        "room-broken-invite",
        "Broken Invite",
        createPlayer("owner", true),
      );
      const invite = room.createInvite();
      const serialized = JSON.parse(room.serialize()) as {
        invite: { expiresAt: string };
      };
      serialized.invite.expiresAt = "not-a-date";

      const restored = WarRoom.deserialize(JSON.stringify(serialized));

      expect(restored.hasValidInvite(invite.token)).toBe(false);
    });

    it("preserves the decline notice across a snapshot", () => {
      const room = new WarRoom(
        "room-decline-snapshot",
        "Declined Snapshot",
        createPlayer("owner", true),
      );
      const invite = room.createInvite();
      const declinedAt = room.declineInvite(invite.token);

      const restored = WarRoom.deserialize(room.serialize());

      expect(restored.getInviteDeclinedAt()).toBe(declinedAt);
      expect(restored.getGameState("owner")?.inviteDeclinedAt).toBe(declinedAt);
      expect(restored.hasValidInvite(invite.token)).toBe(false);
    });

    it("restores snapshots saved before invite support", () => {
      const room = new WarRoom(
        "room-legacy",
        "Legacy Room",
        createPlayer("owner", true),
      );
      const serialized = JSON.parse(room.serialize()) as Record<
        string,
        unknown
      >;
      delete serialized.isPrivate;
      delete serialized.invite;
      delete serialized.inviteDeclinedAt;

      const restored = WarRoom.deserialize(JSON.stringify(serialized));

      expect(restored.isPrivate()).toBe(false);
      expect(restored.getInvite()).toBeUndefined();
      expect(restored.getInviteDeclinedAt()).toBeUndefined();
    });
  });

  describe("game log", () => {
    const createPlayingRoom = (id: string) => {
      const room = new WarRoom(id, "Log Room", createPlayer("owner", true));
      room.addPlayer(createPlayer("opponent"));
      expect(room.placeShips("owner", createFleet())).toBe(true);
      expect(room.placeShips("opponent", createFleet())).toBe(true);
      return room;
    };

    it("records the shot and the sunk ship in the game log", () => {
      const room = createPlayingRoom("room-log");
      expect(room.getTurn()).toBe("owner");

      // The last ship of the fleet covers two cells: (0,8) and (1,8).
      expect(room.attack("owner", { x: 0, y: 8 })).toBe(105);
      expect(room.attack("opponent", { x: 5, y: 0 })).toBe(0);
      expect(room.attack("owner", { x: 1, y: 8 })).toBe(1005);

      const events = GameEventServiceSingleton.getInstance().list("room-log");
      expect(events.map((event) => event.type)).toEqual([
        "ships_placed",
        "ships_placed",
        "attack",
        "attack",
        "attack",
        "ship_sunk",
      ]);

      const sunkEvent = events.at(-1)!;
      expect(sunkEvent.playerId).toBe("owner");
      expect(sunkEvent.opponentId).toBe("opponent");
      expect(sunkEvent.battleIndex).toBe(0);
      expect(sunkEvent.target).toEqual({ x: 1, y: 8 });
      expect(sunkEvent.metadata.shipId).toBe(5);
      expect(sunkEvent.metadata.ship).toMatchObject({ id: 5, size: 2 });
      expect(sunkEvent.metadata.firstKill).toBe(true);
      expect(events.find((event) => event.type === "attack")?.metadata.firstBlood).toBe(
        true,
      );
      expect(room.getFirstBloodPlayerId()).toBe("owner");
      expect(room.getFirstKillPlayerId()).toBe("owner");
    });

    it("does not record a shot that never reached the board", () => {
      const room = createPlayingRoom("room-illegal-shot");

      // Not the player's turn: the shot is rejected before the board.
      expect(room.attack("opponent", { x: 0, y: 0 })).toBeLessThan(0);

      const events =
        GameEventServiceSingleton.getInstance().list("room-illegal-shot");
      expect(events.filter((event) => event.type === "attack")).toHaveLength(0);
    });

    it("records the end of the battle in the game log", () => {
      const room = createPlayingRoom("room-finished-log");
      expect(room.forfeit("owner")).toBe(true);

      expect(room.recordBattleFinished()).toBe(true);

      const events =
        GameEventServiceSingleton.getInstance().list("room-finished-log");
      const finished = events.filter((event) => event.type === "game_finished");

      expect(finished).toHaveLength(1);
      expect(finished[0]!.playerId).toBe("opponent");
      expect(finished[0]!.opponentId).toBe("owner");
      expect(finished[0]!.battleIndex).toBe(0);
      expect(finished[0]!.metadata.byForfeit).toBe(true);
    });

    it("does not record the end of a battle that is still running", () => {
      const room = createPlayingRoom("room-running-log");

      expect(room.recordBattleFinished()).toBe(false);

      const events =
        GameEventServiceSingleton.getInstance().list("room-running-log");
      expect(
        events.filter((event) => event.type === "game_finished"),
      ).toHaveLength(0);
    });
  });
});
