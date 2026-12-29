import { expect, it, vi } from "vitest";
import { createGameStop } from "./game-stop";

/** A page whose game ends when `end` is called, with what the page did in order. */
function page(options: { stop?: () => Promise<void>; release?: () => void } = {}) {
  const did: string[] = [];
  const game = createGameStop((error) => did.push(`reported ${(error as Error).message}`));
  let end = () => {};
  const ended = new Promise<void>((resolve) => { end = resolve; });
  game.started(options.stop ?? (async () => {
    did.push("stopped");
    game.ending(ended, options.release ?? (() => did.push("released the saves")));
  }));
  return { game, did, end, stop: () => game.stop().then(() => did.push("answered")) };
}

it("answers once the game has ended and its saves are released", async () => {
  const { did, end, stop } = page();
  const answered = stop();
  await Promise.resolve();
  expect(did).toEqual(["stopped"]);
  end();
  await answered;
  expect(did).toEqual(["stopped", "released the saves", "answered"]);
});

it("answers a stop that comes while the game already ends when that end is over", async () => {
  const { did, end, stop } = page();
  const both = [stop(), stop()];
  await Promise.resolve();
  expect(did).toEqual(["stopped"]);
  end();
  await Promise.all(both);
  expect(did).toEqual(["stopped", "released the saves", "answered", "answered"]);
});

it("answers with nothing to stop", async () => {
  const report = vi.fn();
  await createGameStop(report).stop();
  expect(report).not.toHaveBeenCalled();
});

it("answers and reports a stop that failed, and saves that could not be released, with no rejection left over", async () => {
  const failed = page({ stop: async () => { throw new Error("page cleanup failed"); } });
  await failed.stop();
  expect(failed.did).toEqual(["reported page cleanup failed", "answered"]);

  const kept = page({ release: () => { throw new Error("the save channel is gone"); } });
  const answered = kept.stop();
  kept.end();
  await answered;
  expect(kept.did).toEqual(["stopped", "reported the save channel is gone", "answered"]);
});

it("still waits for the game's end when the page's own cleanup fails", async () => {
  const did: string[] = [];
  const game = createGameStop((error) => did.push(`reported ${(error as Error).message}`));
  let end = () => {};
  game.started(async () => {
    game.ending(new Promise<void>((resolve) => { end = resolve; }), () => did.push("released the saves"));
    throw new Error("page cleanup failed");
  });
  const answered = game.stop().then(() => did.push("answered"));
  await vi.waitFor(() => expect(did).toEqual(["reported page cleanup failed"]));
  end();
  await answered;
  expect(did).toEqual(["reported page cleanup failed", "released the saves", "answered"]);
});
