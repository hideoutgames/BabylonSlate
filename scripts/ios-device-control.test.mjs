import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { classifyDeviceError, connectIPad, selectIPad } from "./ios-device-control.mjs";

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

test("a command that dies without a JSON document is an error, never an empty result", async () => {
  await assert.rejects(connectIPad(undefined, { run: async () => ({ failed: true, stderr: "xcrun: error: no tool\n" }) }), { kind: "device", message: /no tool/ });
});
