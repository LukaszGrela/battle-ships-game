import { afterEach, describe, expect, it } from "vitest";
import { warRoomNames } from "../../../services/WarRoomName.service";
import { getWarRoomNameHandler } from "./get_war_room_name";

const cleanup = () => {
  warRoomNames.listClaimed().forEach((name) => warRoomNames.releaseRoom(name));
};

describe("get_war_room_name handler", () => {
  afterEach(cleanup);

  it("returns the proposition when the name is free", () => {
    const results: (string | null)[] = [];

    getWarRoomNameHandler("Free Cove", (name) => results.push(name));

    expect(results).toEqual(["Free Cove"]);
  });

  it("returns another available name when the proposition is already claimed", () => {
    warRoomNames.claimRoom("Taken Cove");
    const results: (string | null)[] = [];

    getWarRoomNameHandler("Taken Cove", (name) => results.push(name));

    expect(results).toHaveLength(1);
    expect(results[0]).not.toBe("Taken Cove");
    expect(warRoomNames.isFreeToClaim(results[0]!)).toBe(true);
  });
});
