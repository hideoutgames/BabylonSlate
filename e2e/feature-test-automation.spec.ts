import { expect, test } from "@playwright/test";
import { installIosShellDouble, readIosShellFile } from "./ios-shell-double";

const FOLDER = "LIBRARY/Application Support/Haptic/Automation";
const RUN = `${FOLDER}/runs/soak-1`;

type Status = { state: string; stage: string; updatedAt: string; error?: string };
type Row = { atMs: number; frames: { fps: number } | null; cpuSyntheticMs: number | null; device: { thermal: string } | null; resolution: string | null };

/**
 * A computer's request for a one-minute Soak, from the file it leaves to the report it reads, with no tap: Home takes the
 * request, makes the Feature Test project, the check plays a scene and the results land in the run's folder. The iOS
 * shell is a double at the plugin boundary. FT_2D is the starter's lightest scene to load on software GL.
 */
test("a request file starts a one-minute Soak without a tap and leaves its status and reports", async ({ page }) => {
  test.setTimeout(12 * 60_000);
  const request = { id: "soak-1", check: "soak", options: { soak: { scene: "FT_2D", minutes: 1, rowSeconds: 20, quality: "low" } }, waitForThermal: { state: "fair", maxMinutes: 1 } };
  await installIosShellDouble(page, { files: { [`${FOLDER}/request.json`]: JSON.stringify(request) }, thermal: "fair" });
  await page.goto("/?test=1");

  const status = async () => JSON.parse(await readIosShellFile(page, `${RUN}/status.json`) ?? "null") as Status | null;
  const states: string[] = [];
  const stages = new Set<string>();
  await expect.poll(async () => {
    const now = await status();
    if (now && states.at(-1) !== now.state) states.push(now.state);
    if (now) stages.add(now.stage);
    return now?.state === "finished" || now?.state === "failed" ? now : null;
  }, { message: "the run ends", timeout: 10 * 60_000, intervals: [500] }).toMatchObject({ state: "finished" });

  expect(states).toEqual(["starting", "running", "finished"]);
  expect([...stages]).toEqual(expect.arrayContaining(["FT_2D: soaking, row 1 of 3", "FT_2D: soaking, row 3 of 3"]));
  // Moved, so the next launch does not run it again.
  expect(await readIosShellFile(page, `${FOLDER}/request.json`)).toBeNull();
  expect(JSON.parse((await readIosShellFile(page, `${RUN}/request.json`))!)).toEqual(request);

  const result = JSON.parse((await readIosShellFile(page, `${RUN}/report.json`))!) as {
    request: unknown; build: { channel: string }; thermalAtStart: string; report: { mode: string; scenes: { problems: string[]; play: { soak: { ended: string | null; rows: Row[] } } }[] };
  };
  expect(result).toMatchObject({ request, build: { channel: "development" }, thermalAtStart: "fair", report: { mode: "soak" } });
  const { ended, rows } = result.report.scenes[0]!.play.soak;
  expect(ended).toBeNull();
  expect(rows).toHaveLength(3);
  for (const row of rows) {
    expect(row.frames!.fps).toBeGreaterThan(0);
    expect(row.cpuSyntheticMs).toBeGreaterThan(0);
    expect(row.device!.thermal).toBe("fair");
    expect(row.resolution).toMatch(/^\d+x\d+@/);
  }
  const text = (await readIosShellFile(page, `${RUN}/report.txt`))!;
  expect(text).toMatch(/^Haptic Feature Test Check \(Soak\)/);
  expect(text).toContain("Automated run soak-1: made its project; waited 0:00 for thermal fair: fair > fair");
  // Debug Mode, on only for the run, takes the check and its dialog with it.
  await expect(page.getByTestId("feature-test-check-dialog")).toHaveCount(0);
});
