import { expect, test } from "@playwright/test";
import { inEveryHost } from "./four-hosts";
import { game, type Log } from "./physics-hosts-game";

for (const kind of ["3d", "2d"] as const) {
  test(`physics in ${kind} goes the same way in Play, a Preview Build and both packages`, async ({ page }) => {
    test.setTimeout(400_000);
    const runs: [string, Log][] = [];
    await inEveryHost(page, game(kind), async (host) => {
      const read = async () => {
        await expect(host.said("log"), host.name).toBeVisible({ timeout: 90_000 });
        return JSON.parse((await host.said("log").innerText()).replace(/^log: /, "")) as Log;
      };
      runs.push([host.name, await read()]);
      // Again, as a run may differ from the next one where the hosts do not.
      await host.restart();
      runs.push([`${host.name} again`, await read()]);
    });
    const [, play] = runs[0]!;
    for (const [name, log] of runs) {
      // No host makes a step before its time: the loading frames leave none to the first one after Begin Play.
      const early = log.frames.slice(1).map(([, , made], n) => made - (log.frames[n]![0] - log.begun) * 60);
      expect.soft(Math.max(...early), `${name}: steps ahead of the game time`).toBeLessThan(0.1);
      for (const part of ["at", "hashes", "changes", "events", "queries"] as const) expect.soft(log[part], `${name}: ${part}`).toEqual(play[part]);
    }
  });
}
