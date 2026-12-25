import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { closeProjectViaSettings } from "./close-project";
import {
  createContentBrowserAsset,
  openAssetFromBrowser,
  openContentBrowser,
  openMainScene,
  openTestProject,
  pickAsset,
} from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded, waitForPreviewBuildBoot } from "./play";
import { saveAllIfEnabled } from "./save-all";
import { openAudioTestProject } from "./audio-project";
import { guidForPath } from "./material-graph";
import { IPAD_TEST_TAG } from "./ipad-tag";

const BEEP_WAV = path.join(process.cwd(), "e2e/fixtures/beep.wav");

/** Places an Audio actor that plays the project's beep as the Scene starts. */
async function placeBeepActor(page: Page): Promise<void> {
  await page.getByTestId("outliner-add-actor").click();
  await expect(page.getByTestId("place-actors-catalog")).toBeVisible();
  await page.getByTestId("place-actors-item-audio").click();
  const audioCard = page.locator("[data-testid^='component-card-']").filter({
    has: page.getByRole("button", { name: /^Audio(?: \(|$)/ }),
  });
  await expect(audioCard).toBeVisible();
  await audioCard.locator('button[data-testid$="-audioAssetGuid"]').click();
  const beepGuid = await guidForPath(page, "assets/beep.hasset");
  expect(beepGuid.length).toBeGreaterThan(0);
  await expect(page.getByTestId("details-asset-picker")).toBeVisible();
  await page.getByTestId(`search-item-${beepGuid}`).click();
  await expect(page.getByTestId("details-asset-picker")).toHaveCount(0);
}

type AudioWindow = Window & {
  __hapticAudioStats?: { unlocked: boolean; queued: number; voices: number };
  __audioContexts?: AudioContext[];
};

/** Keeps every AudioContext a frame makes, whose state is the browser's own word on whether it lets sound out. */
async function recordAudioContexts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const contexts: AudioContext[] = [];
    (window as AudioWindow).__audioContexts = contexts;
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options);
        contexts.push(this);
      }
    };
  });
}

/** What the audio service of Play, or of a Preview Build's player, reports, and whether the browser plays its output. */
function audioState(root: Locator): Promise<{ started: boolean; waiting: boolean; playing: number; heard: boolean }> {
  return root.evaluate(() => {
    const { __hapticAudioStats, __audioContexts } = window as AudioWindow;
    const { unlocked, queued, voices } = __hapticAudioStats!;
    return { started: unlocked, waiting: queued > 0, playing: voices, heard: voices > 0 && __audioContexts!.some((context) => context.state === "running") };
  });
}

test.describe("P16 audio", () => {

  test("imports WAV, authors mixer/channel/attenuation, and wires refs", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openTestProject(page);
    await openContentBrowser(page);

    await page
      .getByTestId("content-browser-import-input")
      .setInputFiles([BEEP_WAV]);
    await expect(
      page.locator('[data-asset-path="assets/beep.hasset"]'),
    ).toBeVisible({ timeout: 30_000 });

    await createContentBrowserAsset(page, "AudioChannel", "SFX");
    await createContentBrowserAsset(page, "AudioMixer", "Master");
    await createContentBrowserAsset(page, "SoundAttenuation", "Near");
    await createContentBrowserAsset(page, "FloatCurve", "Fade");

    await openAssetFromBrowser(page, "assets/SFX.channel.hasset");
    await expect(
      page.getByTestId("document-workspace-audio-channel"),
    ).toBeVisible();
    await expect(page.getByTestId("audio-channel-details-panel")).toBeVisible();

    await openAssetFromBrowser(page, "assets/Near.atten.hasset");
    await expect(
      page.getByTestId("document-workspace-sound-attenuation"),
    ).toBeVisible();
    await expect(
      page.getByTestId("sound-attenuation-details-panel"),
    ).toBeVisible();
    await expect(page.getByTestId("attenuation-falloff-plot")).toBeVisible();
    await expect(page.getByTestId("property-coneEnabled")).toBeVisible();
    await expect(page.getByTestId("property-dopplerEnabled")).toBeVisible();
    await expect(page.getByTestId("property-falloff")).toContainText("Natural");
    await expect(page.getByTestId("property-falloffCurveGuid")).toHaveCount(0);
    // Custom follows a Float Curve asset.
    await page.getByTestId("property-falloff").click();
    await page.getByRole("option", { name: "Custom", exact: true }).click();
    await expect(page.getByTestId("property-falloffCurveGuid")).toBeVisible();
    const curveGuid = await guidForPath(page, "assets/Fade.floatcurve.hasset");
    expect(curveGuid.length).toBeGreaterThan(0);
    await page.getByTestId("property-falloffCurveGuid").click();
    await pickAsset(page, "sound-attenuation-curve-picker", curveGuid);
    await expect(page.getByTestId("property-falloffCurveGuid")).toContainText("Fade");

    await openAssetFromBrowser(page, "assets/Master.mixer.hasset");
    await expect(
      page.getByTestId("document-workspace-audio-mixer"),
    ).toBeVisible();
    await expect(page.getByTestId("audio-mixer-panel")).toBeVisible();
    await expect(page.getByTestId("audio-mixer-empty-channels")).toBeVisible();
    const channelGuid = await guidForPath(page, "assets/SFX.channel.hasset");
    expect(channelGuid.length).toBeGreaterThan(0);
    await page.getByTestId("audio-mixer-add-channel").click();
    await pickAsset(page, "audio-mixer-channel-picker", channelGuid);

    await openAssetFromBrowser(page, "assets/beep.hasset");
    await expect(page.getByTestId("document-workspace-audio")).toBeVisible();
    await expect(page.getByTestId("audio-preview")).toBeVisible();
    await expect(page.getByTestId("audio-preview-play")).toBeVisible();
    await page.getByTestId("audio-preview-play").click();
    await expect(page.getByTestId("audio-clip-0-name")).toHaveText(/beep/i);

    await page.getByTestId("property-audioChannelGuid").click();
    await pickAsset(page, "audio-channel-picker", channelGuid);
    const attenGuid = await guidForPath(page, "assets/Near.atten.hasset");
    expect(attenGuid.length).toBeGreaterThan(0);
    await page.getByTestId("property-soundAttenuationGuid").click();
    await pickAsset(page, "audio-attenuation-picker", attenGuid);

    await page.getByTestId("settings-menu").click();
    await page.getByTestId("project-settings").click();
    await expect(page.getByTestId("settings-modal")).toBeVisible();
    await page.getByTestId("settings-modal-category-audio").click();
    await expect(page.getByTestId("settings-audio-mixer")).toBeVisible();
    await page.getByTestId("settings-audio-mixer").click();
    const mixerGuid = await guidForPath(page, "assets/Master.mixer.hasset");
    expect(mixerGuid.length).toBeGreaterThan(0);
    await pickAsset(page, "settings-audio-mixer-picker", mixerGuid);
    await page
      .getByTestId("settings-modal")
      .locator('[data-slot="dialog-close"]')
      .click();
    await expect(page.getByTestId("settings-modal")).toHaveCount(0);

    await openMainScene(page);
    await placeBeepActor(page);

    await saveAllIfEnabled(page);

    await openContentBrowser(page);
    const sfxTile = page.locator(
      '[data-asset-path="assets/SFX.channel.hasset"]',
    );
    await expect(sfxTile).toBeVisible();
    const deselect = page.getByTestId("content-browser-deselect-all");
    if ((await deselect.count()) > 0) {
      await deselect.click();
    }
    await sfxTile.click();
    await sfxTile.click({ button: "right" });
    await expect(
      page.getByTestId("context-menu-item-show-references"),
    ).toBeVisible();
    await page.getByTestId("context-menu-item-show-references").click();
    const refs = page.getByTestId("content-browser-refs-dialog");
    await expect(refs).toBeVisible();
    await expect(refs).toContainText(/Master/i);
    await expect(refs).toContainText(/beep/i);
    await refs.getByRole("button", { name: "Close" }).click();

    await closeProjectViaSettings(page);
    await expect(page.getByTestId("homepage")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("homepage")).toBeVisible();
    await page.getByTestId("open-listed-project-TestProject").click();
    await expect(page.getByTestId("editor-chrome-bar")).toBeVisible();
    await openContentBrowser(page);
    await expect(
      page.locator('[data-asset-path="assets/beep.hasset"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-asset-path="assets/Master.mixer.hasset"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-asset-path="assets/SFX.channel.hasset"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-asset-path="assets/Near.atten.hasset"]'),
    ).toBeVisible();

    await openAssetFromBrowser(page, "assets/beep.hasset");
    await expect(page.getByTestId("audio-preview")).toBeVisible();
    await expect(page.getByTestId("property-audioChannelGuid")).toContainText(
      /SFX/i,
    );
    await expect(
      page.getByTestId("property-soundAttenuationGuid"),
    ).toContainText(/Near/i);
  });

  test("Play unlocks on first gesture, reports spatial distance, and tears down", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openAudioTestProject(page, true);

    await openMainScene(page);
    await placeBeepActor(page);

    await expect(page.getByTestId("property-actor-position-x")).toBeVisible();
    await page.getByTestId("property-actor-position-x").fill("0");
    await saveAllIfEnabled(page);
    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("play-canvas")).toBeVisible();
    await waitForPlayLoaded(page, 30_000);
    await page.getByTestId("play-canvas").click({
      position: { x: 200, y: 200 },
    });
    await expect
      .poll(
        async () => {
          return page.evaluate(() => {
            const stats = (
              window as {
                __hapticAudioStats?: {
                  unlocked: boolean;
                  lastDistance: number | null;
                  voices: number;
                };
              }
            ).__hapticAudioStats;
            return stats ?? null;
          });
        },
        { timeout: 15_000 },
      )
      .toEqual(
        expect.objectContaining({
          unlocked: true,
        }),
      );
    let nearDistance: number | null = null;
    await expect
      .poll(
        async () => {
          nearDistance = await page.evaluate(() => {
            return (
              (
                window as {
                  __hapticAudioStats?: { lastDistance: number | null };
                }
              ).__hapticAudioStats?.lastDistance ?? null
            );
          });
          return nearDistance;
        },
        { timeout: 15_000 },
      )
      .toEqual(expect.any(Number));

    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);
    // 40 m along X: far from where the listener hears it first.
    await page.getByTestId("property-actor-position-x").fill("4000");
    await saveAllIfEnabled(page);
    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("play-canvas")).toBeVisible();
    await waitForPlayLoaded(page, 30_000);
    await page.getByTestId("play-canvas").click({
      position: { x: 200, y: 200 },
    });
    await expect
      .poll(
        async () => {
          return page.evaluate((previous) => {
            const distance = (
              window as {
                __hapticAudioStats?: { lastDistance: number | null };
              }
            ).__hapticAudioStats?.lastDistance;
            return (
              typeof distance === "number" &&
              typeof previous === "number" &&
              Math.abs(distance - previous) > 1
            );
          }, nearDistance);
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);
    await expect
      .poll(
        async () => {
          return page.evaluate(() => {
            return (window as { __hapticAudioStats?: { voices: number } })
              .__hapticAudioStats?.voices;
          });
        },
        { timeout: 10_000 },
      )
      .toBe(0);
  });

  // The iPad profile taps where the desktop one clicks.
  test("a sound waiting at the start plays from the first click, tap or key, and nothing over the game says that it waits", { tag: IPAD_TEST_TAG }, async ({ page, hasTouch }) => {
    test.setTimeout(240_000);
    await recordAudioContexts(page);
    await openAudioTestProject(page);
    await openMainScene(page);
    await placeBeepActor(page);
    await saveAllIfEnabled(page);
    const press = (view: Locator) => (hasTouch ? view.tap({ position: { x: 200, y: 200 } }) : view.click({ position: { x: 200, y: 200 } }));
    /** The game's sound waits, unannounced, until `gesture`, which starts it. */
    const startsWith = async (game: Locator, gesture: () => Promise<void>) => {
      const waiting = { started: false, waiting: true, playing: 0, heard: false };
      await expect.poll(() => audioState(game), { timeout: 15_000 }).toEqual(waiting);
      // Overlays refresh a few times a second: a text about it would show by now, and it has waited long enough.
      await page.waitForTimeout(1_000);
      expect(await audioState(game)).toEqual(waiting);
      expect(await game.innerText()).not.toMatch(/sound|audio/i);
      await gesture();
      await expect.poll(() => audioState(game), { timeout: 15_000 }).toEqual({ started: true, waiting: false, playing: 1, heard: true });
    };

    for (const [name, gesture] of [
      [hasTouch ? "tap" : "click", () => press(page.getByTestId("play-canvas"))],
      ["key", () => page.keyboard.press("w")],
    ] as const) {
      await test.step(`Play: ${name}`, async () => {
        await clickPlayAndWaitForOverlay(page);
        await waitForPlayLoaded(page, 30_000);
        await startsWith(page.getByTestId("play-overlay"), gesture);
        await page.getByTestId("play-overlay-close").click();
        await expect(page.getByTestId("play-overlay")).toHaveCount(0);
      });
    }

    await test.step("Preview Build", async () => {
      await page.getByTestId("debug-menu").click();
      await page.getByTestId("preview-build-toggle").click();
      await page.getByTestId("play-preview").click();
      const player = await waitForPreviewBuildBoot(page);
      await startsWith(player, () => press(player.getByTestId("player-canvas")));
      await page.getByTestId("preview-build-close").click();
    });
  });
});
