import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appProcesses, classifyDeviceError, connectIPad, runDevicectl, selectIPad } from "./ios-device-control.mjs";

const device = (name, overrides = {}) => ({
  identifier: `id-${name}`,
  hardwareProperties: { reality: "physical", deviceType: "iPad", udid: `udid-${name}`, serialNumber: `serial-${name}`, ...overrides.hardware },
  connectionProperties: { pairingState: "paired", tunnelState: "disconnected", ...overrides.connection },
  deviceProperties: { name, developerModeStatus: "enabled" },
});
const phone = device("Phone", { hardware: { deviceType: "iPhone" } });
const simulator = device("Simulator", { hardware: { reality: "simulated" } });

test("only a physical, paired iPad in reach is chosen without a name", () => {
  const away = device("Away", { connection: { tunnelState: "unavailable" } });
  const unpaired = device("Unpaired", { connection: { pairingState: "unpaired" } });
  const one = device("One");
  assert.equal(selectIPad([phone, simulator, away, unpaired, one]), one);
  assert.throws(() => selectIPad([phone, simulator, away, unpaired]), { kind: "no-device", message: /No paired iPad is connected/ });
  assert.throws(() => selectIPad([one, device("Two")]), { kind: "no-device", message: /Several iPads.*--device/ });
});

test("a named device must be an iPad", () => {
  const two = device("Two");
  const devices = [phone, device("One"), two];
  for (const wanted of ["Two", "id-Two", "udid-Two", "serial-Two"]) assert.equal(selectIPad(devices, wanted), two);
  assert.throws(() => selectIPad(devices, "Phone"), { kind: "no-device" });
  assert.throws(() => selectIPad([device("One"), device("One")], "One"), { kind: "no-device", message: /pass an identifier/ });
});

// The shapes devicectl 699 writes to --json-output.
test("devicectl's JSON errors tell a missing file, a missing app, a locked and an absent device apart", () => {
  const nested = (code, underlying, reason) => ({
    domain: "com.apple.dt.CoreDeviceError", code,
    userInfo: {
      NSLocalizedDescription: { string: "It failed." },
      ...(reason && { NSLocalizedFailureReason: { string: reason } }),
      ...(underlying && { NSUnderlyingError: { error: { ...underlying, userInfo: {} } } }),
    },
  });
  for (const [error, kind] of [
    [nested(1000), "no-device"],
    [nested(7005, { domain: "NSPOSIXErrorDomain", code: 2 }), "missing-file"],
    [nested(7000, { domain: "ContainerLookupErrorDomain", code: -1 }), "not-installed"],
    [nested(10002, { domain: "NSOSStatusErrorDomain", code: -10814 }), "not-installed"],
    [nested(10002, { domain: "FBSOpenApplicationErrorDomain", code: 7 }), "locked"],
    [nested(7000, { domain: "NSPOSIXErrorDomain", code: 60 }), "device"],
  ]) assert.equal(classifyDeviceError(error).kind, kind);
  assert.equal(classifyDeviceError(nested(10002, null, "The reason.")).message, "It failed. The reason.");
});

test("a missing file reads as absent, and no copy ever asks devicectl to remove existing content", async () => {
  const commands = [];
  const run = async (args) => {
    commands.push(args);
    const output = args[args.indexOf("--json-output") + 1];
    const document = args[0] === "list" ? { result: { devices: [device("One")] } }
      : args.includes("from") ? { error: { domain: "com.apple.dt.CoreDeviceError", code: 7005, userInfo: {} } } : { result: {} };
    await writeFile(output, JSON.stringify(document));
    return { failed: Boolean(document.error), stderr: "" };
  };
  const ipad = await connectIPad(undefined, { run });
  assert.equal(await ipad.readText("app.id", "Library/x.json"), null);
  await ipad.writeText("app.id", "Library/x.json", "{}");
  const copy = commands.find((args) => args.includes("to"));
  assert.equal(copy[copy.indexOf("--domain-identifier") + 1], "app.id");
  assert.equal(copy[copy.indexOf("--destination") + 1], "Library/x.json");
  // It empties the whole app container, the user's projects included.
  assert.ok(commands.every((args) => !args.some((arg) => arg.startsWith("--remove-existing-content") || arg === "-r")));
});

test("apps are told from the system's processes and from extensions", () => {
  const container = "file:///private/var/containers/Bundle/Application/1A2B";
  assert.deepEqual(appProcesses([
    { processIdentifier: 1, executable: "file:///sbin/launchd" },
    { processIdentifier: 2, executable: `${container}/My%20Game.app/My%20Game` },
    { processIdentifier: 3, executable: `${container}/My%20Game.app/PlugIns/Widget.appex/Widget` },
    { processIdentifier: 4, executable: "file:///Applications/MobileSafari.app/MobileSafari" },
    { processIdentifier: 5 },
  ]).map(({ name, pid }) => [name, pid]), [["My Game", 2], ["MobileSafari", 4]]);
});

test("only new crash logs of our app, WebKit or a memory kill are copied, never another app's", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ipad-logs-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const contents = {
    "JetsamEvent-2026-12-25-110000.ips": "{}", "JetsamEvent-2026-12-01-110000.ips": "{}", "com.apple.WebKit.WebContent-2026-12-25-110000.ips": "{}",
    "App-2026-12-25-110000.ips": '{"bundleID":"our.app"}', "App-2026-12-25-120000.ips": '{"bundleID":"other.app"}', "Notes-2026-12-25-110000.ips": "{}",
  };
  const copied = [];
  const run = async (args) => {
    let result = {};
    if (args[0] === "list") result = { devices: [device("One")] };
    else if (args.includes("files")) {
      result = { files: Object.keys(contents).map((name) => ({ name, relativePath: name, metadata: { lastModDate: `${/2026-12-\d\d/.exec(name)[0]}T11:00:00.000Z` } })) };
    } else {
      const source = args[args.indexOf("--source") + 1];
      copied.push(source);
      await writeFile(args[args.indexOf("--destination") + 1], contents[source]);
    }
    await writeFile(args[args.indexOf("--json-output") + 1], JSON.stringify({ result }));
    return { failed: false, stderr: "" };
  };
  const ipad = await connectIPad(undefined, { run });
  const names = await ipad.copyCrashLogs("our.app", Date.parse("2026-12-25T10:00:00.000Z"), directory);
  assert.deepEqual(names, ["JetsamEvent-2026-12-25-110000.ips", "com.apple.WebKit.WebContent-2026-12-25-110000.ips", "App-2026-12-25-110000.ips"]);
  assert.deepEqual((await readdir(directory)).sort(), [...names].sort());
  assert.ok(!copied.includes("Notes-2026-12-25-110000.ips"));
});

test("a devicectl that hangs past its own limit is killed and reads as a failure", async () => {
  const started = Date.now();
  const { failed } = await runDevicectl(["-e", "setInterval(() => {}, 1000)"], process.env, { limitMs: 200, command: [process.execPath] });
  assert.equal(failed, true);
  assert.ok(Date.now() - started < 5_000);
});

test("a command that dies without a JSON document is an error, never an empty result", async () => {
  await assert.rejects(connectIPad(undefined, { run: async () => ({ failed: true, stderr: "xcrun: error: no tool\n" }) }), { kind: "device", message: /no tool/ });
});
