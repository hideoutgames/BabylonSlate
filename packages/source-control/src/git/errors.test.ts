import { describe, expect, it } from "vitest";
import { pushRefusal, requestError, toSyncError } from "./errors";

// Made-up sign-in details, built from parts so no line reads as a credential.
const SIGN_IN = ["someone", ["fake", "token"].join("-")].join(":");

describe("Git errors", () => {
  it("never shows the sign-in details of an address a Git or network failure echoes", () => {
    const git = toSyncError(Object.assign(new Error(`Remote https://${SIGN_IN}@git.example.test/team/game.git did not answer.`), { code: "SmartHttpError" }));
    const network = requestError(new TypeError(`fetch failed: https://${SIGN_IN}@git.example.test/team/game.git/info/refs`));
    expect((git as Error).message).toBe("Remote https://git.example.test/team/game.git did not answer.");
    expect(network.message).toBe("fetch failed: https://git.example.test/team/game.git/info/refs");
  });

  it("gives a refused push the server's reason and text, without progress counts and cut where long", () => {
    const refused = (ok: boolean, error: string | undefined, ref: string) =>
      Object.assign(new Error("One or more branches were not updated"), { code: "GitPushError", data: { result: { ok, error, refs: { "refs/heads/main": { ok: false, error: ref } } } } });
    const hook = refused(true, undefined, "protected branch hook declined");
    expect(toSyncError(hook)).toMatchObject({ code: "push-refused", message: "The server refused the push (protected branch hook declined)." });
    expect(pushRefusal(hook, ["Resolving deltas: 100% (3/3)\r", "error: GH006: Protected branch update failed.\n", "error: \n"]).message)
      .toBe("The server refused the push (protected branch hook declined): GH006: Protected branch update failed.");
    expect(pushRefusal(refused(false, "index-pack abnormal exit", "unpacker error"), []).message).toBe("The server refused the push (index-pack abnormal exit).");
    expect(pushRefusal(hook, ["x".repeat(5000)]).message.length).toBeLessThan(700);
  });
});
