import assert from "node:assert/strict";
import test from "node:test";
import { copyFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkGameKeepsRunning, checkGameQuits, processesIn } from "../../apps/desktop/scripts/packaged-game-run.mjs";

// The desktop packaging inspection runs these checks on real games, by hand only. Stand-in games keep them from passing a
// broken one unnoticed.
const RUN = "run-1";
const SAVE = (run) => `haptic-save 1 ${"0".repeat(64)}\n${JSON.stringify({ projectId: run, fields: { "run-id": run } })}`;

/** A game that runs `script` in Node, with `save(run)` and `log(line)` standing in for the player's save and console. */
async function withGame(script, check) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "packaged-game-run-")));
  try {
    const folder = join(root, "game");
    const data = join(root, "data");
    const log = join(root, "console.log");
    await mkdir(folder);
    const main = join(root, "main.cjs");
    await writeFile(main, `
      const fs = require("node:fs");
      const [data, logFile, folder] = process.argv.slice(2);
      const log = (line) => fs.appendFileSync(logFile, line + "\\n");
      const save = (run) => {
        fs.mkdirSync(data + "/File System/000/t/00", { recursive: true });
        fs.writeFileSync(data + "/File System/000/t/00/00000002", ${JSON.stringify(SAVE("@"))}.replaceAll("@", run));
      };
      log('"BJS - [12:00:00]: Babylon.js v9 - WebGL2"');
      ${script}
    `);
    await check({ executable: process.execPath, args: [main, data, log, folder], folder, data, run: RUN, log });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const quits = (script, expected) => withGame(script, async (game) => {
  const checked = checkGameQuits(game, { timeoutMs: 5_000 });
  await (expected ? assert.rejects(checked, expected) : checked);
});

test("a packaged game passes Quit Game only when it saved and then ended with exit code 0", async () => {
  await quits(`save("${RUN}");`);
  await quits("", /it left no save/);
  await quits('save("an-earlier-run");', /it left no save/);
  await quits(`save("${RUN}"); process.exitCode = 3;`, /ended with \{"code":3,"signal":null\} instead of exit code 0/);
  await quits(`save("${RUN}"); process.kill(process.pid, "SIGKILL");`, /"signal":"SIGKILL"/);
});

test("a packaged game that never ends, or reports an error in its console or output, fails", async () => {
  await withGame(`save("${RUN}"); setInterval(() => {}, 1000);`, (game) =>
    assert.rejects(checkGameQuits(game, { timeoutMs: 1_000 }), /it still ran after 1 s/));
  await quits(`save("${RUN}"); log('"[player] The game stopped (boot). Error: no scene"');`, /it reported an error: "\[player\] The game stopped/);
  await quits(`save("${RUN}"); console.error("UnhandledPromiseRejectionWarning: closed");`, /it reported an error: UnhandledPromiseRejection/);
  await quits(`save("${RUN}"); fs.writeFileSync(logFile, "");`, /its console did not reach the log/);
});

test("a process the game leaves behind is reported and ended", { skip: process.platform === "win32" }, () =>
  withGame(`
    save("${RUN}");
    require("node:child_process").spawn(folder + "/helper", ["-e", "setTimeout(() => {}, 60000)"], { detached: true, stdio: "ignore" }).unref();
  `, async (game) => {
    // Node, not a system program: a renamed copy of one may be a multi-call binary that goes by its name and ends at once.
    // macOS names a linked program by its link; Linux names the link's target, so there it is a copy.
    await (process.platform === "darwin" ? symlink : copyFile)(process.execPath, join(game.folder, "helper"));
    await assert.rejects(checkGameQuits(game, { timeoutMs: 5_000, helpersEndMs: 500 }), /it left process \d+ behind: .*helper/);
    assert.deepEqual(processesIn(game.folder), []);
  }));

test("the game without Quit Game must still run after its save", async () => {
  const limits = { timeoutMs: 2_000, aliveMs: 500 };
  await withGame(`save("${RUN}"); setInterval(() => {}, 1000);`, (game) => checkGameKeepsRunning(game, limits));
  await withGame(`save("${RUN}"); setTimeout(() => {}, 100);`, (game) =>
    assert.rejects(checkGameKeepsRunning(game, limits), /it ended by itself \(\{"code":0,"signal":null\}\) without a Quit Game node/));
  await withGame("setInterval(() => {}, 1000);", (game) => assert.rejects(checkGameKeepsRunning(game, limits), /it saved nothing in 2 s/));
});
