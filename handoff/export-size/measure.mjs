/**
 * Builds the player as Verify does and measures it: `node measure.mjs <repository> <result.json>`. STUB (a pattern a
 * line, tested against module paths) leaves modules out; REPLACE (a JSON list of file, from, to) changes source text.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [repository, result] = process.argv.slice(2).map((each) => path.resolve(each));
const player = path.join(repository, "apps/player"), config = path.join(player, "measure.config.ts");
copyFileSync(fileURLToPath(new URL("./measure.config.ts", import.meta.url)), config);
try {
  const build = spawnSync("pnpm", ["exec", "vite", "build", "--config", "measure.config.ts"], { cwd: player, encoding: "utf8", env: { ...process.env, VITE_TEST_MODE: process.env.TEST_MODE ?? "true", VITE_BASE_PATH: "/", OUT: result } });
  if (build.status !== 0) { console.error(build.stdout.slice(-1500), build.stderr.slice(-3000)); process.exit(1); }
} finally { rmSync(config); }
const { files, stubbed } = JSON.parse(readFileSync(result, "utf8"));
const total = files.reduce((sum, file) => sum + file.gzip, 0);
console.log(JSON.stringify({ total, stubbed: stubbed.length, files: files.map(({ file, gzip }) => `${file} ${gzip}`) }));
