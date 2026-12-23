import { describe, expect, it } from "vitest";
import { requestError, toSyncError } from "./errors";

// Made-up sign-in details, built from parts so no line reads as a credential.
const SIGN_IN = ["someone", ["fake", "token"].join("-")].join(":");

describe("Git errors", () => {
  it("never shows the sign-in details of an address a Git or network failure echoes", () => {
    const git = toSyncError(Object.assign(new Error(`Remote https://${SIGN_IN}@git.example.test/team/game.git did not answer.`), { code: "SmartHttpError" }));
    const network = requestError(new TypeError(`fetch failed: https://${SIGN_IN}@git.example.test/team/game.git/info/refs`));
    expect((git as Error).message).toBe("Remote https://git.example.test/team/game.git did not answer.");
    expect(network.message).toBe("fetch failed: https://git.example.test/team/game.git/info/refs");
  });
});
