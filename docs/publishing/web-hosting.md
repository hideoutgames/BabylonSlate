# Hosting web games

The web package is a folder of static files: `index.html` at its root, the game's scripts and data beside it. Any static web host can serve it, and itch.io takes the ZIP as it is. This page covers what the game asks of the host, and the response headers you can set to help it.

## What the game needs

| Need | Why |
| --- | --- |
| HTTPS | Browsers offer what the game uses to check its files, keep saves and get cross-origin isolation only to secure pages, so over plain HTTP the game does not start, and its error screen says so. `localhost` counts as secure while you test. |
| The whole folder, as packaged | The game reads its files by paths relative to `index.html`. Keep every file and subfolder in place. |
| JavaScript files served as JavaScript | Browsers refuse to run the game's `.js` files under any other type. Use `text/javascript`. |
| `.bin` files served | Some hosts refuse file types they do not know. `assets/data-….bin` hold the game's scenes and assets, and `area-lights/areaLightsLTC.bin` is what [Rectangular Area Lights](../components/area-rect-light.md) are drawn with: without it the game runs, but those lights stay dark. |
| `.wasm` files served as `application/wasm` | Recommended. With another type the game still runs, but the physics and decoder runtimes start more slowly and the browser console shows warnings. |

The game can live at the root of a site or in a subfolder, such as `https://example.com/games/space-game/`. Several games can share a site, each in its own folder.

Opening `index.html` straight from your file system does not work: browsers do not run the game's scripts from local files. To try the unzipped game on your computer, serve the folder with a local web server and open its `localhost` address.

## Updating a game

Publish the new package's files over the old ones, or replace the folder. Players whose browser kept files of the last version get the new version's scenes and assets: the game checks for a new `game.json` each time it starts, and a data file that changed has a new name. Files in `assets` that the new `game.json` does not name are left over from earlier versions and can be deleted.

`player.js` and the other files that keep their names are asked for by the package's build (`player.js?v=...`), so an updated game never runs with the last version's player, whatever your host tells browsers to keep. When the browser still has the last version's `index.html`, the game notices the newer `game.json` and loads the page again once. A host or content delivery network that itself keeps serving an old `index.html` delays an update for as long as it does: clear its cache, or send `Cache-Control: no-cache` with that file.

## Cross-origin isolation

Browsers let a page share memory between threads, and give it more precise timers, only when the page is cross-origin isolated. The game plays the same without it, and uses both when the browser offers them. A page is isolated when the host sends these two response headers with it:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

- Use `require-corp`. `credentialless` also isolates the page in Chromium-based browsers and Firefox, but Safari does not support it.
- With `require-corp`, the page can load files from other sites only when those sites allow it. The game itself loads only its own files, so this matters only if you add something from another site to the page, such as a web portal's script.
- If another site's cross-origin isolated page embeds your game in a frame, also send `Cross-Origin-Resource-Policy: cross-origin`.

### When your host cannot set headers

Some hosts, such as GitHub Pages, do not let you set response headers. The package includes `coi-serviceworker.js` for them: a small service worker that adds the isolation headers to the game's own files in the browser.

- On a player's first visit, the page reloads once so that the service worker can take over. Later visits start isolated straight away.
- It needs a secure page (HTTPS or `localhost`) and a browser that allows service workers. Some browsers turn service workers off in private windows, and then the game runs without isolation.
- It cannot isolate a game that another site shows in a frame unless that site's page is isolated too. Hosts that embed games in their own page, such as itch.io, decide this; check your host's documentation for a cross-origin isolation or SharedArrayBuffer option.
- When the host already sends the headers, the page is isolated from the start and the service worker does not install itself.

## Content Security Policy

The web package sets no Content Security Policy of its own, so it runs unchanged on every host and inside other sites' pages. If your host adds a policy, or you want one, allow at least what the game uses:

```
default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' data: blob: https: wss:; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'
```

This is the policy Haptic's desktop, Android and iOS games use.

| Directive | Why the game needs it |
| --- | --- |
| `script-src 'unsafe-eval'` | Your graphs, **Execute Script** bodies and **Code** assets ship as JavaScript that the game compiles when it loads. Without it, no script runs. |
| `script-src 'wasm-unsafe-eval'` | Physics, navigation and the texture and mesh decoders are WebAssembly. |
| `worker-src 'self' blob:` | The game runs its scripts and physics on a separate thread. |
| `style-src 'unsafe-inline'` | The page's styles are inside `index.html`. |
| `img-src`, `media-src`, `font-src` with `data:` and `blob:` | Textures, sounds and fonts are unpacked in the browser and shown from memory. |
| `connect-src 'self' data: blob:` | The game downloads its own files. |
| `connect-src https: wss:` | Lets your scripts reach any HTTPS or secure WebSocket server. List only the servers your game uses if you prefer; the game itself needs none. |

- Send the policy with every file the game serves, not only `index.html`. The game's scripts run in a worker, which follows the policy sent with its own file rather than the page's.
- `frame-ancestors` decides which sites may show the game in a frame. Leave it out, or list those sites, if a portal embeds your game; `'none'` stops it working there.
- If you add another site's script to `index.html`, such as a web portal's script, add that site to `script-src` and to the other directives it needs.

## Features a host can withhold

A `Permissions-Policy` header, or a frame around the game whose `allow` attribute leaves a feature out, keeps that feature of the browser from the game. The game runs all the same, without what the feature gives:

| Feature | What the game goes without |
| --- | --- |
| `gamepad` | Gamepads and their rumble. |
| `accelerometer`, `gyroscope` | [Motion](../input/index.md#motion): tilt stays at zero. |
| `clipboard-write` | [Copy to Clipboard](../scripting/class/copy-to-clipboard.md). |

If your host sends a `Permissions-Policy` header, leave out the features your game uses. A page that shows the game in a frame from another address names them: `<iframe src="…" allow="gamepad; accelerometer; gyroscope; clipboard-write">`.

## Example header settings

These set the isolation headers and the `.wasm` type on common hosts. Where to put each file, and whether your plan allows it, is in your host's documentation.

A `_headers` file in the folder you publish, on hosts that read one, such as Netlify and Cloudflare Pages:

```
/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
```

nginx, in the `server` block, with the path where the game lives:

```nginx
location /games/space-game/ {
    add_header Cross-Origin-Opener-Policy "same-origin" always;
    add_header Cross-Origin-Embedder-Policy "require-corp" always;
}
```

Check that nginx's `mime.types` maps `wasm` to `application/wasm`, and add the line `application/wasm wasm;` to it if not.

Apache, in an `.htaccess` file beside `index.html` (the server must allow `.htaccess` overrides and have `mod_headers`):

```apache
<IfModule mod_headers.c>
    Header set Cross-Origin-Opener-Policy "same-origin"
    Header set Cross-Origin-Embedder-Policy "require-corp"
</IfModule>
AddType application/wasm .wasm
```

To add a Content Security Policy, add a `Content-Security-Policy` header the same way, with the policy above as its value.

## Related

- [Publishing](index.md)
- [Preview Build](preview-build.md)
