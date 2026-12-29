// Makes the project a case needs, once: node .../create.cjs base-3d empty Basic3D, and base-ft feature-test FeatureTest. Prints the kinds (empty is Basic 3D).
const L = require("./lib.cjs");
(async () => {
  const base = L.BASE, [profile, kind, name] = process.argv.slice(2);
  const { ctx, page, errors } = await L.launch(profile, { record: false });
  await page.goto(base + "/?test=1");
  await page.evaluate(() => { const k = "haptic:engine-settings"; const s = JSON.parse(localStorage.getItem(k) ?? "{}"); localStorage.setItem(k, JSON.stringify({ ...s, debugMode: true })); });
  await L.home(page, base);
  await page.getByTestId("create-project").click();
  await page.getByTestId("create-project-dialog").waitFor();
  console.log(await page.locator('[data-testid^="create-project-"]').evaluateAll((e) => e.map((x) => x.dataset.testid)));
  await page.getByTestId(`create-project-${kind}`).click();
  await page.getByTestId("create-project-name").fill(name);
  const t = Date.now();
  await page.getByTestId("create-project-submit").click();
  await L.interactive(page); console.log("created", Date.now() - t);
  await page.screenshot({ path: `${L.S}/${profile}-created.png` });
  console.log(errors.slice(0, 10));
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
