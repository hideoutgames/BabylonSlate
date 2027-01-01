import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isStorageNotFound } from "@haptic/core";
import { callMain } from "@haptic/vfs/electron-call";
import {
  allowsEditorPermission, allowsGamePermission, externalOpenUrl, gameExternalUrl, gameFile, insidePreviewFrame, isBillingFrameUrl, isEditorIpcSender,
  isDocsUrl, isGameUrl, knownProjectFolder, MAX_MAILTO_LENGTH, previewFile, rendererFile, isEditorSender, isPreviewFrameUrl, MAX_IPC_BYTES, validateIpcArguments,
  windowOpenExternalUrl,
} from "./packaged-security";

describe("packaged renderer boundary", () => {
  it("resolves encoded asset filenames without treating filename characters as URL delimiters", () => {
    expect(rendererFile("app://babylonslate/textures/My%20Texture.png", "renderer")).toBe(resolve("renderer/textures/My Texture.png"));
    expect(rendererFile("app://babylonslate/fonts/%C3%A9%23font.woff2", "renderer")).toBe(resolve("renderer/fonts/é#font.woff2"));
  });
  it("resolves player and wasm resources only inside the renderer root", () => {
    expect(rendererFile("app://babylonslate/player/index.html", "renderer")).toBe(resolve("renderer/player/index.html"));
    expect(rendererFile("app://babylonslate/assets/physics.wasm", "renderer")).toBe(resolve("renderer/assets/physics.wasm"));
    // The bundled documentation's clean URLs.
    expect(rendererFile("app://babylonslate/docs/", "renderer")).toBe(resolve("renderer/docs/index.html"));
    expect(rendererFile("app://babylonslate/docs/editor/", "renderer")).toBe(resolve("renderer/docs/editor/index.html"));
    expect(rendererFile("app://babylonslate/docs/editor/documentation", "renderer")).toBe(resolve("renderer/docs/editor/documentation.html"));
    expect(rendererFile("app://babylonslate/docs/editor/documentation.html", "renderer")).toBe(resolve("renderer/docs/editor/documentation.html"));
    expect(rendererFile("app://babylonslate/docs/assets/app.js?v=1", "renderer")).toBe(resolve("renderer/docs/assets/app.js"));
    expect(() => rendererFile("app://babylonslate/docs/../index", "renderer")).toThrow();
    expect(isDocsUrl("app://babylonslate/docs/scripting/class/branch.html")).toBe(true);
    for (const url of ["app://babylonslate/index.html", "app://preview/docs/", "https://hideoutgames.github.io/BabylonSlate/docs/"]) {
      expect(isDocsUrl(url)).toBe(false);
    }
    for (const url of ["file:///secret", "app://other/index.html", "app://babylonslate/%2e%2e/secret", "app://babylonslate/..%5csecret", "app://babylonslate/C:/secret", "app://babylonslate/%252e%252e/secret", "app://babylonslate/assets/key%00", "app://babylonslate/..%20/secret", "app://babylonslate/assets/..%20./secret", "app://babylonslate/.../secret"]) {
      expect(() => rendererFile(url, "renderer")).toThrow();
    }
  });
  it("serves an exported game only from its own folder at app://game/", () => {
    expect(gameFile("app://game/index.html", "game")).toBe(resolve("game/index.html"));
    expect(gameFile("app://game/", "game")).toBe(resolve("game/index.html"));
    // The address of a game that restarted itself (`apps/player/src/startup-restart.ts`).
    expect(gameFile("app://game/index.html?haptic-restarted", "game")).toBe(resolve("game/index.html"));
    expect(gameFile("app://game/assets/My%20Song.ogg", "game")).toBe(resolve("game/assets/My Song.ogg"));
    for (const url of ["app://babylonslate/index.html", "app://game/%2e%2e/secret", "app://game/..%5csecret", "app://game/C:/secret", "file:///etc/passwd"]) {
      expect(() => gameFile(url, "game")).toThrow();
    }
    // The editor's resolver never serves the game origin, and the game's never serves the editor's.
    expect(() => rendererFile("app://game/index.html", "renderer")).toThrow();
  });
  it("lets an exported game use full screen and pointer lock, stay on its origin and open web links outside", () => {
    expect(isGameUrl("app://game/index.html")).toBe(true);
    expect(isGameUrl("app://game/index.html?haptic-restarted")).toBe(true);
    expect(isGameUrl("app://babylonslate/index.html")).toBe(false);
    expect(isGameUrl("https://game/")).toBe(false);
    expect(allowsGamePermission("fullscreen", "app://game/index.html")).toBe(true);
    expect(allowsGamePermission("pointerLock", "app://game/index.html")).toBe(true);
    for (const permission of ["media", "geolocation", "clipboard-read", "notifications", "openExternal"]) {
      expect(allowsGamePermission(permission, "app://game/index.html")).toBe(false);
    }
    expect(allowsGamePermission("fullscreen", "https://example.com/")).toBe(false);
    expect(gameExternalUrl("https://example.com/store")).toBe("https://example.com/store");
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "app://game/other.html", "https://user:pass@example.com/", "smb://share"]) {
      expect(gameExternalUrl(url)).toBeNull();
    }
  });
  it("only accepts the main editor frame as a privileged IPC sender", () => {
    expect(isEditorSender("app://babylonslate/index.html", true)).toBe(true);
    for (const url of ["https://haptic/index.html", "app://babylonslate/player/index.html", "app://other/index.html", "app://babylonslate/index.html.evil", "app://preview/index.html"]) {
      expect(isEditorSender(url, true)).toBe(false);
    }
    expect(isEditorSender("app://babylonslate/index.html", false)).toBe(false);
  });
  it("refuses IPC from any frame but the editor window's own top frame, even a same-origin one", () => {
    const windows = new Set([7]);
    const top = { url: "app://babylonslate/index.html", parent: null };
    const editor = { sender: { id: 7, mainFrame: top }, senderFrame: top };
    expect(isEditorIpcSender(editor, windows)).toBe(true);
    // The Preview player, and a same-origin child frame showing the editor's own page.
    const preview = { url: "app://preview/player/index.html?preview=1", parent: top };
    const sameOriginChild = { url: "app://babylonslate/index.html", parent: top };
    for (const frame of [preview, sameOriginChild]) {
      expect(isEditorIpcSender({ sender: { id: 7, mainFrame: top }, senderFrame: frame }, windows)).toBe(false);
    }
    // A main frame that navigated elsewhere, a gone frame, and a page that is not an editor window.
    const navigated = { url: "app://preview/player/index.html", parent: null };
    expect(isEditorIpcSender({ sender: { id: 7, mainFrame: navigated }, senderFrame: navigated }, windows)).toBe(false);
    expect(isEditorIpcSender({ sender: { id: 7, mainFrame: top }, senderFrame: null }, windows)).toBe(false);
    expect(isEditorIpcSender({ sender: { id: 8, mainFrame: top }, senderFrame: top }, windows)).toBe(false);
    // A frame claiming the editor's URL that is not the page's main frame.
    expect(isEditorIpcSender({ sender: { id: 7, mainFrame: top }, senderFrame: { url: top.url, parent: null } }, windows)).toBe(false);
  });
  it("serves Preview Build's player, and nothing else of the editor, at its own origin", () => {
    expect(previewFile("app://preview/player/index.html", "renderer")).toBe(resolve("renderer/player/index.html"));
    expect(previewFile("app://preview/player/assets/worker.js", "renderer")).toBe(resolve("renderer/player/assets/worker.js"));
    for (const url of ["app://preview/index.html", "app://preview/", "app://preview/assets/index.js", "app://preview/player/../index.html",
      "app://preview/player/%2e%2e/index.html", "app://preview/player", "app://babylonslate/player/index.html"]) {
      expect(() => previewFile(url, "renderer")).toThrow();
    }
  });
  it("limits subframes to the Preview player at its own origin and grants the editor only clipboard writes", () => {
    expect(isPreviewFrameUrl("app://preview/player/index.html?preview=1&t=2")).toBe(true);
    // The page it loads when it restarts once.
    expect(isPreviewFrameUrl("app://preview/player/index.html?preview=1&t=2&haptic-restarted")).toBe(true);
    for (const url of ["https://example.com/", "app://babylonslate/index.html", "app://babylonslate/player/index.html", "app://other/player/index.html", "app://preview/index.html", "about:blank"]) {
      expect(isPreviewFrameUrl(url)).toBe(false);
    }
    expect(allowsEditorPermission("clipboard-sanitized-write", "app://babylonslate/index.html", true)).toBe(true);
    expect(allowsEditorPermission("clipboard-sanitized-write", "app://preview/player/index.html", false)).toBe(false);
    expect(allowsEditorPermission("clipboard-read", "app://babylonslate/index.html", true)).toBe(false);
    expect(allowsEditorPermission("media", "app://babylonslate/index.html", true)).toBe(false);
  });
  it("lets the editor's Play and the Preview player lock the mouse, and nothing else", () => {
    expect(allowsEditorPermission("pointerLock", "app://babylonslate/index.html", true)).toBe(true);
    expect(allowsEditorPermission("pointerLock", "app://preview/player/index.html", false)).toBe(true);
    expect(allowsEditorPermission("pointerLock", "app://babylonslate/index.html", false)).toBe(false);
    expect(allowsEditorPermission("pointerLock", "https://js.stripe.com/v3/", false)).toBe(false);
    expect(allowsEditorPermission("pointerLock", "app://preview/player/index.html", true)).toBe(false);
  });
  it("lets a subframe host Web Billing checkout only on HTTPS billing hosts and their subdomains", () => {
    for (const url of [
      "https://stripe.com/", "https://js.stripe.com/v3/", "https://checkout.stripe.com/c/pay/cs_test_1#fragment",
      "https://m.stripe.network/inner.html", "https://revenuecat.com/", "https://api.revenuecat.com/v1/subscribers",
      "https://pay.rev.cat/checkout?offering=1", "https://API.RevenueCat.com/",
    ]) expect(isBillingFrameUrl(url)).toBe(true);
    for (const url of [
      // Lookalike hosts: a suffix, a prefix, a trailing label or userinfo must not pass for the billing host.
      "https://stripe.com.evil.example/", "https://evilstripe.com/", "https://stripe.com@evil.example/", "https://evil.example/stripe.com",
      "https://stripe.network.evil.example/", "https://notstripe.network/", "https://revenuecat.com.evil.example/", "https://evilrevenuecat.com/",
      "https://rev.cat/", "https://evil.pay.rev.cat/", "https://pay.rev.cat.evil.example/",
      // Only HTTPS may host checkout, and billing never widens the bundled-app subframe rule.
      "http://stripe.com/", "javascript:alert(1)", "data:text/html,billing", "file:///etc/passwd",
      "app://babylonslate/index.html", "app://babylonslate/player/index.html", "about:blank", "not a url", "",
    ]) expect(isBillingFrameUrl(url)).toBe(false);
  });
  it("keeps Web Billing frames out of the Preview player, where project scripts run", () => {
    const editor = { url: "app://babylonslate/index.html", parent: null };
    const player = { url: "app://preview/player/index.html?preview=1", parent: editor };
    const checkout = { url: "about:blank", parent: editor };
    expect(insidePreviewFrame(checkout)).toBe(false);
    expect(insidePreviewFrame({ url: "https://js.stripe.com/v3/", parent: checkout })).toBe(false);
    expect(insidePreviewFrame(player)).toBe(true);
    expect(insidePreviewFrame({ url: "about:blank", parent: { url: "https://js.stripe.com/", parent: player } })).toBe(true);
    expect(insidePreviewFrame(null)).toBe(false);
  });
  it("hands only Haptic's site, Web Billing and store pages and mailto links to the system, normalized", () => {
    expect(externalOpenUrl("https://haptic.no/pricing")).toBe("https://haptic.no/pricing");
    expect(externalOpenUrl("HTTPS://Docs.Haptic.no")).toBe("https://docs.haptic.no/");
    expect(externalOpenUrl("https://billing.stripe.com/p/session/1#top")).toBe("https://billing.stripe.com/p/session/1#top");
    expect(externalOpenUrl("https://pay.rev.cat/manage")).toBe("https://pay.rev.cat/manage");
    // Plans bought in the mobile apps are managed in the stores.
    expect(externalOpenUrl("https://apps.apple.com/account/subscriptions")).toBe("https://apps.apple.com/account/subscriptions");
    expect(externalOpenUrl("https://play.google.com/store/account/subscriptions")).toBe("https://play.google.com/store/account/subscriptions");
    expect(externalOpenUrl("mailto:hello@example.com?subject=Hi%20there")).toBe("mailto:hello@example.com?subject=Hi%20there");
    // Source Control device sign-in opens exactly these two pages.
    expect(externalOpenUrl("https://github.com/login/device")).toBe("https://github.com/login/device");
    expect(externalOpenUrl("https://gitlab.com/oauth/device")).toBe("https://gitlab.com/oauth/device");
    // The Homepage's Discord invite, exactly.
    expect(externalOpenUrl("https://discord.gg/7uPR4JK5q3")).toBe("https://discord.gg/7uPR4JK5q3");
    // The repository files and folders documentation pages link to.
    expect(externalOpenUrl("https://github.com/hideoutgames/BabylonSlate/blob/main/docs/index.md")).toBe("https://github.com/hideoutgames/BabylonSlate/blob/main/docs/index.md");
    expect(externalOpenUrl("https://github.com/hideoutgames/BabylonSlate/tree/main/engine-plugins/")).toBe("https://github.com/hideoutgames/BabylonSlate/tree/main/engine-plugins/");
    for (const url of ["https://github.com/hideoutgames/BabylonSlate/settings", "https://github.com/hideoutgames/Other/blob/main/x"]) {
      expect(externalOpenUrl(url)).toBeNull();
    }
    for (const url of ["https://discord.gg/other", "https://discord.gg/7uPR4JK5q3x", "https://discord.gg/", "https://evil.discord.gg/7uPR4JK5q3", "http://discord.gg/7uPR4JK5q3"]) {
      expect(externalOpenUrl(url)).toBeNull();
    }
    // Third-Party Notices' source links: each bundled package's page, not the rest of its host.
    expect(externalOpenUrl("https://github.com/BabylonJS/Babylon.js")).toBe("https://github.com/BabylonJS/Babylon.js");
    for (const url of ["https://github.com/BabylonJS/Babylon.js/issues", "https://github.com/BabylonJS", "https://github.com/evil/repo", "https://code.haverbeke.berlin/evil"]) {
      expect(externalOpenUrl(url)).toBeNull();
    }
    // Settings > Documentation opens the docs site, and only it, on GitHub Pages.
    expect(externalOpenUrl("https://hideoutgames.github.io/BabylonSlate/docs/")).toBe("https://hideoutgames.github.io/BabylonSlate/docs/");
    expect(externalOpenUrl("https://hideoutgames.github.io/BabylonSlate/docs/scripting/class/branch#inputs"))
      .toBe("https://hideoutgames.github.io/BabylonSlate/docs/scripting/class/branch#inputs");
    for (const url of [
      "https://hideoutgames.github.io/BabylonSlate/", "https://hideoutgames.github.io/BabylonSlate/docs", "https://hideoutgames.github.io/BabylonSlate/docs/../player/",
      "https://hideoutgames.github.io/BabylonSlate/docsx/", "https://hideoutgames.github.io/other/docs/", "https://evil.github.io/BabylonSlate/docs/",
      "https://hideoutgames.github.io.evil.example/BabylonSlate/docs/", "http://hideoutgames.github.io/BabylonSlate/docs/", "https://user@hideoutgames.github.io/BabylonSlate/docs/",
    ]) expect(externalOpenUrl(url)).toBeNull();
    for (const url of [
      "https://github.com/", "https://github.com/login", "https://github.com/login/device/select_account", "https://github.com/login/device?next=/evil",
      "https://github.com/evil/repo", "https://gist.github.com/login/device", "https://github.com.evil.example/login/device", "http://github.com/login/device",
      "https://gitlab.com/oauth/device/extra", "https://gitlab.example.com/oauth/device", "https://gitlab.com/oauth/authorize", "https://user@gitlab.com/oauth/device",
    ]) expect(externalOpenUrl(url)).toBeNull();
    for (const url of [
      // Preview runs project scripts, so arbitrary sites and lookalikes stay denied.
      "https://example.com/", "https://haptic.no.evil.example/", "https://evil.apps.apple.com/", "https://play.google.com.evil.example/", "https://evilhaptic.no/", "https://user:pass@haptic.no/",
      "http://haptic.no/", "http://example.com/", "javascript:alert(1)", "  JaVaScRiPt:alert(1)", "data:text/html,x", "vbscript:msgbox", "file:///etc/passwd",
      "app://babylonslate/index.html", "ftp://example.com/file", "ms-msdt:/id", "about:blank", "//example.com/", "/relative", "not a url", "",
    ]) expect(externalOpenUrl(url)).toBeNull();
  });
  it("admits every external page the editor offers on desktop", () => {
    // Source-read: the editor's link constants, so a changed link cannot silently stop opening.
    const editor = fileURLToPath(new URL("../../editor/src/", import.meta.url));
    const offered = [
      ["components/homepage-discord-badge.tsx", "HAPTIC_DISCORD_URL"],
      ["components/homepage-plans.ts", "HAPTIC_PRICING_URL"],
      ["lib/documentation.ts", "HAPTIC_DOCS_URL"],
    ].map(([file, name]) => {
      const match = new RegExp(`export const ${name} = "([^"]+)"`).exec(readFileSync(join(editor, file), "utf8"));
      expect(match, `${name} in ${file}`).not.toBeNull();
      return match![1]!;
    });
    // The notices the editor shows, read as a file: an app does not import another app.
    const { packages } = JSON.parse(readFileSync(join(editor, "lib/third-party-notices.json"), "utf8")) as { packages: { source: string }[] };
    const sources = packages.map(({ source }) => source).filter(Boolean);
    // Every source link is a web page: one in another form (an SSH remote) could not open.
    expect(sources.filter((source) => !source.startsWith("https://"))).toEqual([]);
    expect(sources.length).toBeGreaterThan(100);
    for (const url of [...offered, ...sources]) expect(externalOpenUrl(url), url).toBe(new URL(url).href);
  });
  it("refuses mailto links with control characters, written or encoded, or past the length limit", () => {
    const longest = `mailto:a@example.com?body=${"x".repeat(MAX_MAILTO_LENGTH - "mailto:a@example.com?body=".length)}`;
    expect(externalOpenUrl(longest)).toBe(longest);
    expect(externalOpenUrl(`${longest}x`)).toBeNull();
    for (const url of [
      "mailto:a@example.com?subject=Hi%0D%0ABcc:%20victim@example.com", "mailto:a@example.com?body=%00", "mailto:a@example.com?body=%7F",
      "mailto:a@example.com?subject=%C2%85", "mailto:a@example.com?body=%E0%A4%A", "mailto:a@example.com?body=\u0085",
    ]) expect(externalOpenUrl(url)).toBeNull();
  });
  it("opens no window for a request the Preview origin made", () => {
    const url = "https://haptic.no/pricing";
    expect(windowOpenExternalUrl({ url, referrer: { url: "app://babylonslate/index.html" } })).toBe(url);
    expect(windowOpenExternalUrl({ url, referrer: { url: "" } })).toBe(url);
    expect(windowOpenExternalUrl({ url, referrer: { url: "app://preview/player/index.html?preview=1" } })).toBeNull();
    expect(windowOpenExternalUrl({ url: "mailto:a@example.com", referrer: { url: "app://preview/" } })).toBeNull();
    expect(windowOpenExternalUrl({ url: "https://example.com/", referrer: { url: "app://babylonslate/index.html" } })).toBeNull();
  });
  it("rejects malformed privileged arguments and filesystem escapes", () => {
    expect(() => validateIpcArguments("save-games:list", ["save-games/project/game/profile/"])).not.toThrow();
    expect(() => validateIpcArguments("save-games:write", ["save-games/project/game/profile/slot/generation-a.save", "{}"]))
      .not.toThrow();
    expect(() => validateIpcArguments("settings:write", ["{}"])).not.toThrow();
    expect(() => validateIpcArguments("account-secrets:get", ["haptic-clerk-client:pk_test_example"])).not.toThrow();
    expect(() => validateIpcArguments("account-secrets:set", ["haptic-clerk-client:pk_test_example", "token"])).not.toThrow();
    expect(() => validateIpcArguments("account-secrets:delete", ["haptic-clerk-client:pk_test_example"])).not.toThrow();
    for (const expected of [undefined, null, "1:2:3:4:5:6"]) {
      expect(() => validateIpcArguments("project:writeBinary", ["assets/a.bin", new ArrayBuffer(4), expected])).not.toThrow();
    }
    expect(() => validateIpcArguments("file:save", ["Haptic_Dark.haptic-theme.json", new ArrayBuffer(4)])).not.toThrow();
    for (const channel of ["project:delete", "project:readStoredManifest"]) {
      expect(() => validateIpcArguments(channel, [{ id: "node:/data/projects/Game", name: "Game", tier: "documents" }])).not.toThrow();
    }
    for (const tier of ["documents", "external"]) {
      expect(() => validateIpcArguments("project:openKnown", [{ id: "node:/picked/Game", name: "Game", tier }])).not.toThrow();
    }
    // A chosen folder's handle carries the project's display name; its id says which folder.
    for (const name of ["Doom: Remake", "What Now?", "A/B", "Trailing. ", "x".repeat(400)]) {
      expect(() => validateIpcArguments("project:openKnown", [{ id: "node:/picked/Game", name, tier: "external" }])).not.toThrow();
      expect(() => validateIpcArguments("project:openKnown", [{ id: "node:/data/projects/Game", name, tier: "documents" }])).toThrow();
    }
    for (const [channel, args] of [
      ["project:openKnown", [{ id: "node:/picked/Game", name: 7, tier: "external" }]], ["project:openKnown", [{ id: "node:/picked/Game", name: "Game", tier: "web" }]],
      // An export names a file, never a folder: the save dialog picks where it goes.
      ["file:save", ["../outside.zip", new ArrayBuffer(1)]], ["file:save", ["C:\\secret.zip", new ArrayBuffer(1)]],
      ["file:save", ["", new ArrayBuffer(1)]], ["file:save", [".", new ArrayBuffer(1)]],
      ["file:save", ["backup.zip", "bytes"]], ["file:save", ["backup.zip"]],
      ["project:delete", [{ id: "node:/picked/Game", name: "Game", tier: "external" }]],
      ["project:delete", [{ id: "node:/data/projects/Game", name: "../Game", tier: "documents" }]],
      ["project:delete", ["node:/data/projects/Game"]], ["project:delete", []],
      ["project:readStoredManifest", [{ id: "node:/picked/Game", name: "Game", tier: "external" }]],
      ["project:readStoredManifest", ["node:/data/projects/Game"]],
      ["save-games:read", ["../outside"]], ["save-games:write", ["/absolute", "{}"]],
      ["save-games:remove", ["project//file"]], ["save-games:release-lock", ["../token"]],
      ["save-games:write", ["project/file", {}]],
      ["settings:write", [{}]], ["settings:write", ["not json"]],
      ["project:openDocuments", ["../outside"]], ["project:readBinary", ["../projects-other/key"]],
      ["project:remove", ["."]], ["project:readBinary", ["C:\\secret"]],
      ["project:writeBinary", ["x", "bad", undefined]], ["project:writeBinary", ["x", new ArrayBuffer(1)]],
      ["project:writeBinary", ["x", new ArrayBuffer(1), 7]], ["secrets:set", ["key", {}]],
      ["account-secrets:set", ["key", {}]], ["account-secrets:get", [""]],
      ["account-secrets:delete", ["key", "extra"]],
      ["lfs:fetch", [{ url: "file:///secret" }]], ["unknown", []],
    ] as Array<[string, unknown[]]>) expect(() => validateIpcArguments(channel, args)).toThrow();
  });
  it("accepts only a bounded POST image upload through native HTTP", () => {
    const upload = { field: "file", fileName: "avatar.png", contentType: "image/png", base64: "iVBORw0KGgo=" };
    const request = { url: "https://example.clerk.accounts.dev/v1/me/profile_image", method: "POST", headers: {}, upload };
    expect(() => validateIpcArguments("lfs:fetch", [request])).not.toThrow();
    for (const bad of [
      { ...request, method: "GET" }, { ...request, method: undefined },
      { ...request, body: "name=x" }, { ...request, upload: [upload] }, { ...request, upload: null },
      { ...request, upload: { ...upload, field: 'file"; x="y' } }, { ...request, upload: { ...upload, field: "" } },
      { ...request, upload: { ...upload, fileName: 'a.png"\r\nX-Injected: 1' } }, { ...request, upload: { ...upload, fileName: "../a.png" } },
      { ...request, upload: { ...upload, contentType: "text/html" } }, { ...request, upload: { ...upload, contentType: "image/svg+xml" } },
      { ...request, upload: { ...upload, base64: "" } }, { ...request, upload: { ...upload, base64: "not base64!" } },
      { ...request, upload: { ...upload, base64: "A".repeat(14 * 1024 * 1024 + 1) } },
      { ...request, body: new ArrayBuffer(4) },
    ]) expect(() => validateIpcArguments("lfs:fetch", [bad])).toThrow();
  });
  // Git smart HTTP and LFS transfers: packs and objects as bytes, binary answers, no other shapes.
  it("accepts a bounded byte body for a POST or PUT and a binary answer through native HTTP", () => {
    const pack = { url: "https://github.com/org/game.git/git-receive-pack", method: "POST", headers: { "Content-Type": "application/x-git-receive-pack-request" }, body: new ArrayBuffer(16), responseType: "binary" };
    const object = { url: "https://lfs.example.com/objects/abc", method: "PUT", headers: { Authorization: "RemoteAuth token" }, body: new ArrayBuffer(0) };
    for (const good of [pack, object, { url: pack.url, method: "GET", headers: {}, responseType: "binary" }, { ...pack, responseType: "text" }]) {
      expect(() => validateIpcArguments("lfs:fetch", [good])).not.toThrow();
    }
    for (const bad of [
      { ...pack, method: "GET" }, { ...pack, method: undefined }, { ...object, method: "DELETE" },
      { ...pack, body: new Uint8Array(16) }, { ...pack, body: [1, 2, 3] }, { ...pack, body: { byteLength: 1 } },
      { ...pack, body: { byteLength: MAX_IPC_BYTES + 1 } },
      { ...pack, responseType: "arraybuffer" }, { ...pack, responseType: true },
      { ...pack, url: "http://github.com/org/game.git/git-receive-pack" },
    ]) expect(() => validateIpcArguments("lfs:fetch", [bad])).toThrow();
    // An oversized buffer is refused before any network work.
    const oversized = new ArrayBuffer(0);
    Object.defineProperty(oversized, "byteLength", { value: MAX_IPC_BYTES + 1 });
    expect(() => validateIpcArguments("lfs:fetch", [{ ...pack, body: oversized }])).toThrow();
  });
  it("validates positioned reads before native allocation", () => {
    expect(() => validateIpcArguments("project:readBinaryRange", ["asset.hasset", 12, 24, "revision"])).not.toThrow();
    for (const args of [
      ["../asset.hasset", 0, 1, undefined], ["asset.hasset", -1, 1, undefined],
      ["asset.hasset", 0.5, 1, undefined], ["asset.hasset", 0, Infinity, undefined],
      ["asset.hasset", 0, 1024 * 1024 * 1024, undefined], ["asset.hasset", Number.MAX_SAFE_INTEGER, 1, undefined],
      ["asset.hasset", 0, 1, {}],
    ]) expect(() => validateIpcArguments("project:readBinaryRange", args)).toThrow();
  });
  it("accepts only Android settings changes the main process carries out itself", () => {
    for (const change of [null, { pick: "java" }, { pick: "keystore" }, { clear: "sdk" }, { alias: "upload" }]) {
      expect(() => validateIpcArguments("game-shell:android-settings", [change])).not.toThrow();
    }
    // A path or program never comes from the page.
    for (const change of [{ java: "/tmp/evil" }, { pick: "bin" }, { clear: "alias" }, { alias: 7 }, { pick: "java", alias: "x" }, "java", [], undefined]) {
      expect(() => validateIpcArguments("game-shell:android-settings", [change])).toThrow();
    }
  });
  it("accepts an Android game request with launcher-size PNGs in either format", () => {
    const png = (size: number) => { const bytes = new Uint8Array(24); bytes.set([0x89, 0x50, 0x4e, 0x47]); bytes[23] = size % 256; return bytes; };
    const request = (overrides: Record<string, unknown> = {}) => ({
      game: [["index.html", new Uint8Array([1])]], name: "Space Game", appId: "com.studio.space", version: "1.0.0", buildNumber: 2_100_000_000,
      format: "aab", icon: [[48, png(48)], [288, png(288)]], ...overrides,
    });
    for (const valid of [request(), request({ format: "apk", icon: null })]) expect(() => validateIpcArguments("game-shell:package-android", [valid])).not.toThrow();
    for (const invalid of [
      request({ format: "ipa" }), request({ buildNumber: 2_100_000_001 }), request({ appId: "com.my-studio.game" }),
      request({ icon: [[100, png(100)]] }), request({ icon: [[48, png(48)], [48, png(48)]] }), request({ icon: [[48, new Uint8Array(24)]] }),
      request({ game: [["../escape.js", new Uint8Array([1])]] }), null,
    ]) expect(() => validateIpcArguments("game-shell:package-android", [invalid])).toThrow();
  });
  it("accepts an iOS game request with a team, either format and one PNG icon", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]);
    const request = (overrides: Record<string, unknown> = {}) => ({
      game: [["index.html", new Uint8Array([1])]], name: "Space Game", appId: "com.studio.space", version: "1.2.0", buildNumber: 3,
      format: "app-store", icon: png, teamId: "ABCDE12345", ...overrides,
    });
    for (const valid of [request(), request({ format: "development", icon: null })]) expect(() => validateIpcArguments("game-shell:package-ios", [valid])).not.toThrow();
    for (const invalid of [
      request({ format: "ad-hoc" }), request({ teamId: "abcde12345" }), request({ teamId: "" }), request({ icon: new Uint8Array([1, 2, 3, 4]) }),
      request({ appId: "game" }), request({ buildNumber: 0 }), request({ game: [["/etc/passwd", new Uint8Array([1])]] }),
    ]) expect(() => validateIpcArguments("game-shell:package-ios", [invalid])).toThrow();
    expect(() => validateIpcArguments("game-shell:ios-toolchain", [])).not.toThrow();
  });
  it("accepts a macOS game request's App Icon only as an ICNS", () => {
    const request = (icon: unknown) => ({
      game: [["index.html", new Uint8Array([1])]], name: "Space Game", appId: "com.studio.space", version: "1.0.0", buildNumber: 1,
      gameId: "project-guid", icon, identity: null, notaryProfile: "",
    });
    const icns = new Uint8Array([0x69, 0x63, 0x6e, 0x73, 0, 0, 0, 8]);
    for (const icon of [null, icns]) expect(() => validateIpcArguments("game-shell:package-mac", [request(icon)])).not.toThrow();
    for (const icon of [undefined, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 8]), icns.subarray(0, 4), Array.from(icns), new Uint8Array(33 * 1024 * 1024).fill(0x69)]) {
      expect(() => validateIpcArguments("game-shell:package-mac", [request(icon)])).toThrow();
    }
  });
});

describe("known project folders", () => {
  it("reopens projects-home folders and picker grants by the canonical path it opens", async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "haptic-known-")));
    try {
      const projects = join(base, "projects");
      const game = join(projects, "Game");
      const outside = join(base, "outside");
      await mkdir(game, { recursive: true });
      await mkdir(outside);
      // Junctions need no privilege on Windows; other hosts create directory links.
      await symlink(outside, join(projects, "Linked"), "junction");
      const noGrants = async () => [];

      expect(await knownProjectFolder(`node:${game}`, projects, noGrants)).toBe(game);
      // A link inside the projects home opens its target, which needs a grant.
      await expect(knownProjectFolder(`node:${join(projects, "Linked")}`, projects, noGrants)).rejects.toThrow("folder picker");
      expect(await knownProjectFolder(`node:${join(projects, "Linked")}`, projects, async () => [outside])).toBe(outside);
      await expect(knownProjectFolder(`node:${base}`, projects, noGrants)).rejects.toThrow("folder picker");
      // Only host-issued node: ids reopen; a bare display name never opens a folder by name.
      await expect(knownProjectFolder("Game", projects, async () => [game])).rejects.toThrow("folder picker");
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("reports a folder that is gone to the window as missing, and one it may not open as refused", async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "haptic-known-")));
    try {
      const projects = join(base, "projects");
      const outside = join(base, "outside");
      await mkdir(projects);
      await mkdir(outside);
      await writeFile(join(projects, "notes.txt"), "x");
      /** Reopening as the window sees it: a rejected invoke keeps only Electron's message. */
      const reopen = (folder: string, grants: string[] = []) => callMain(() =>
        knownProjectFolder(`node:${folder}`, projects, async () => grants).catch((error: unknown) => {
          throw new Error(`Error invoking remote method 'project:openKnown': ${String(error)}`);
        })).catch((error: unknown) => error);

      const moved = join(projects, "Moved");
      const missing = await reopen(moved);
      expect(isStorageNotFound(missing)).toBe(true);
      expect(missing).toMatchObject({ message: `The project folder ${moved} is missing: it was deleted or moved outside Haptic.` });
      // Granted once and gone since, and a path that runs through a file: missing too.
      expect(isStorageNotFound(await reopen(join(base, "Picked"), [join(base, "Picked")]))).toBe(true);
      expect(isStorageNotFound(await reopen(join(projects, "notes.txt", "Game")))).toBe(true);

      const refused = await reopen(outside);
      expect(isStorageNotFound(refused)).toBe(false);
      expect(refused).toMatchObject({ message: "Choose this folder using the folder picker first" });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
