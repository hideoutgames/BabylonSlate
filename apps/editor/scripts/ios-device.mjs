// Builds the editor as the separate app "Haptic Dev" and installs it on a connected iPad, beside the TestFlight app.
// See .agents/reference/development.md, "Automated checks on a device".
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { connectIPad } from "../../../scripts/ios-device-control.mjs";
import { DEV_BUNDLE_ID as BUNDLE_ID, forgetInstalled, recordInstalled, sourceOf } from "../../../scripts/ios-installed.mjs";
import { resolveDeveloperDir } from "./ios-developer-dir.mjs";

const DISPLAY_NAME = "Haptic Dev";
const MEMORY_ENTITLEMENTS = [
  "com.apple.developer.kernel.increased-memory-limit",
  "com.apple.developer.kernel.extended-virtual-addressing",
];
const editor = fileURLToPath(new URL("..", import.meta.url));
const derivedData = fileURLToPath(new URL("../../../.cache/ios-device", import.meta.url));

function run(command, args, env) {
  const result = spawnSync(command, args, { cwd: editor, env, stdio: "inherit" });
  if (result.error || result.status !== 0) throw result.error ?? new Error(`${command} failed with status ${result.status}`);
}

function read(command, args, env) {
  const result = spawnSync(command, args, { cwd: editor, env, encoding: "utf8" });
  if (result.error || result.status !== 0) throw result.error ?? new Error(`${command} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

/** The team is private, so it is never in the project: it is given, or the only one of the accounts signed in to Xcode. */
function signingTeam(given) {
  if (given) return given;
  const result = spawnSync("defaults", ["read", "com.apple.dt.Xcode", "IDEProvisioningTeamByIdentifier"], { encoding: "utf8" });
  const teams = new Set([...(result.stdout ?? "").matchAll(/teamID = "?([A-Z0-9]{10})"?;/g)].map((match) => match[1]));
  if (teams.size === 1) return [...teams][0];
  throw new Error(teams.size === 0
    ? "Xcode has no account that can sign the app. Sign in under Xcode > Settings > Accounts, or set HAPTIC_IOS_TEAM."
    : "Xcode's accounts have several teams; name one with --team or HAPTIC_IOS_TEAM.");
}

async function main() {
  const args = process.argv.slice(2);
  const { values } = parseArgs({
    args: args[0] === "--" ? args.slice(1) : args,
    options: { device: { type: "string" }, team: { type: "string" } },
  });
  const env = { ...process.env, DEVELOPER_DIR: resolveDeveloperDir() };
  // Before the build, which takes minutes.
  const ipad = await connectIPad(values.device ?? (process.env.HAPTIC_IOS_DEVICE || undefined), { env });
  if (!ipad.developerMode) throw new Error("Developer Mode is off on the iPad: turn it on under Settings > Privacy & Security.");
  const team = signingTeam(values.team ?? process.env.HAPTIC_IOS_TEAM);

  const source = sourceOf(editor);
  const started = Date.now();
  const elapsed = () => `${Math.round((Date.now() - started) / 1000)} s`;
  run("pnpm", ["run", "ios:sync", "--demo"], env);
  console.log(`Web build and sync done after ${elapsed()}.`);

  // Release, as TestFlight builds are: a Debug shell logs every plugin call, which a benchmark would measure.
  const settings = {
    HAPTIC_BUNDLE_ID: BUNDLE_ID,
    HAPTIC_DISPLAY_NAME: DISPLAY_NAME,
    HAPTIC_ENTITLEMENTS: "App/AppDevelopment.entitlements",
    DEVELOPMENT_TEAM: team,
  };
  run("xcodebuild", [
    "-quiet", "-workspace", "ios/App/App.xcworkspace", "-scheme", "App", "-configuration", "Release",
    "-destination", `id=${ipad.id}`, "-derivedDataPath", derivedData, "-allowProvisioningUpdates",
    ...Object.entries(settings).map(([name, value]) => `${name}=${value}`), "build",
  ], env);
  console.log(`Native build done after ${elapsed()}.`);

  const app = join(derivedData, "Build/Products/Release-iphoneos/App.app");
  const plist = (key) => read("plutil", ["-extract", key, "raw", join(app, "Info.plist")], env);
  // Installing under the wrong id would replace the TestFlight app.
  if (plist("CFBundleIdentifier") !== BUNDLE_ID || plist("CFBundleDisplayName") !== DISPLAY_NAME) {
    throw new Error("The built app does not have the development identity, so it was not installed.");
  }
  const entitlements = read("codesign", ["-d", "--entitlements", "-", "--xml", app], env);
  const absent = MEMORY_ENTITLEMENTS.filter((name) => !entitlements.includes(name));
  if (absent.length > 0) throw new Error(`The app was signed without ${absent.join(" and ")}, which benchmarks depend on, so it was not installed.`);

  await forgetInstalled();
  await ipad.install(app);
  const installed = await ipad.app(BUNDLE_ID);
  if (!installed) throw new Error(`${DISPLAY_NAME} is not on the iPad after installing it.`);
  await recordInstalled(installed, source);
  console.log(`${DISPLAY_NAME} is installed on the iPad (${ipad.model}) after ${elapsed()}: ${source.commit}${source.dirty ? " with uncommitted changes" : ""}.`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
