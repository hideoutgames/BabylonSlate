// Every use of Apple's `devicectl` goes through this module, so a test can stand in for the device.
//
// Never pass `--remove-existing-content` to `device copy to`: it empties the app's whole data container, not only the
// destination folder. devicectl has no command that deletes one file.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { readWebFootprints } from "./ios-memory.mjs";
import { basename, join } from "node:path";

/** `kind`: no-device, locked, not-installed, missing-file, or device for anything else (a dropped connection included). */
export class DeviceError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

/** Reads the error of a `--json-output` document: its codes, and the texts nested in it. */
export function classifyDeviceError(error) {
  const codes = [];
  const texts = [];
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (typeof value.domain === "string" && typeof value.code === "number") codes.push(`${value.domain}:${value.code}`);
    for (const child of Object.values(value)) {
      if (typeof child === "string") texts.push(child);
      else visit(child);
    }
  };
  visit(error);
  const has = (code) => codes.includes(code);
  const info = error?.userInfo ?? {};
  const message = [info.NSLocalizedDescription?.string, info.NSLocalizedFailureReason?.string].filter(Boolean).join(" ")
    || "devicectl failed without a message.";
  let kind = "device";
  if (has("com.apple.dt.CoreDeviceError:1000")) kind = "no-device";
  else if (has("NSOSStatusErrorDomain:-10814") || has("ContainerLookupErrorDomain:-1")) kind = "not-installed";
  else if (has("com.apple.dt.CoreDeviceError:7005")) kind = "missing-file";
  else if (has("FBSOpenApplicationErrorDomain:7") || texts.some((text) => /device (?:is|was) (?:not, or could not be, unlocked|locked)/i.test(text))) kind = "locked";
  return new DeviceError(kind, message);
}

/**
 * The physical iPad to use: the one `wanted` names (its name or any identifier), else the only one in reach. Only
 * iPads count, so a paired iPhone or Apple TV is never chosen, not even by name.
 */
export function selectIPad(devices, wanted) {
  const ipads = devices.filter(({ hardwareProperties: hardware, connectionProperties: connection }) =>
    hardware?.reality === "physical" && hardware.deviceType === "iPad" && connection?.pairingState === "paired");
  if (wanted) {
    const named = ipads.filter((device) =>
      [device.identifier, device.hardwareProperties.udid, device.hardwareProperties.serialNumber, device.deviceProperties?.name].includes(wanted));
    if (named.length === 1) return named[0];
    throw new DeviceError("no-device", named.length ? "Several paired iPads have that name; pass an identifier." : "No paired iPad has the name or identifier given.");
  }
  const reachable = ipads.filter((device) => device.connectionProperties.tunnelState !== "unavailable");
  if (reachable.length === 1) return reachable[0];
  throw new DeviceError("no-device", reachable.length
    ? "Several iPads are connected; choose one with --device <name or id> or HAPTIC_IOS_DEVICE."
    : "No paired iPad is connected. Connect it with the cable, unlock it and trust this Mac.");
}

/** devicectl has hung past its own `--timeout` beside an `xctrace` recording: it is killed this long after it. */
const HANG_MS = 15_000;

/** `command` stands in for `xcrun devicectl` in a test. */
export function runDevicectl(args, env, { limitMs = Infinity, command = ["xcrun", "devicectl"] } = {}) {
  return new Promise((resolve) => {
    execFile(command[0], [...command.slice(1), ...args], { env, maxBuffer: 64 * 1024 * 1024, killSignal: "SIGKILL", ...(Number.isFinite(limitMs) && { timeout: limitMs }) }, (error, _stdout, stderr) => resolve({ failed: Boolean(error), stderr }));
  });
}

/** Runs one devicectl command and returns the `result` of its JSON document. */
export async function devicectl(args, { timeoutSeconds = 60, env = process.env, run = runDevicectl } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "haptic-devicectl-"));
  try {
    const output = join(directory, "output.json");
    // devicectl's own options stand before a `--`, after which everything belongs to the launched app.
    const { failed, stderr } = await run([...args, "--quiet", "--timeout", String(timeoutSeconds), "--json-output", output], env, { limitMs: timeoutSeconds * 1000 + HANG_MS });
    const document = await readFile(output, "utf8").then(JSON.parse).catch(() => null);
    if (document?.error) throw classifyDeviceError(document.error);
    if (failed || !document) throw new DeviceError("device", stderr?.trim().split("\n")[0] || "devicectl gave no result.");
    return document.result ?? {};
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const APP_EXECUTABLE = /\/(?:Containers\/Bundle\/Application\/[^/]+|Applications)\/([^/]+)\.app\/[^/]+$/i;

/** The apps among devicectl's processes, by bundle folder name; not their extensions, nor the system's own daemons. */
export function appProcesses(processes) {
  return processes.flatMap(({ executable, processIdentifier }) => {
    const path = decodeURI(executable ?? "");
    const name = APP_EXECUTABLE.exec(path)?.[1];
    return name ? [{ name, path, pid: processIdentifier }] : [];
  });
}

/** Crash and memory logs that can concern our app: its own (`App`), WebKit's, and the system's memory kills. */
const CRASH_LOG = /^(?:JetsamEvent|com\.apple\.WebKit\.|(?:ExcUserFault_|ExcResource_)?App[-_.])/;

/** The device layer `ipad-check.mjs` and `ios-device.mjs` use. */
export async function connectIPad(wanted, options = {}) {
  const control = (args, extra = {}) => devicectl(args, { ...options, ...extra });
  const { devices = [] } = await control(["list", "devices"]);
  const ipad = selectIPad(devices, wanted);
  const id = ipad.hardwareProperties.udid;
  const container = (bundleId) => ["--device", id, "--domain-type", "appDataContainer", "--domain-identifier", bundleId];
  const copyFile = async (domain, source, destination) => {
    try {
      await control(["device", "copy", "from", ...domain, "--source", source, "--destination", destination]);
      return true;
    } catch (error) {
      if (error.kind === "missing-file") return false;
      throw error;
    }
  };
  const copyFrom = (bundleId, source, destination) => copyFile(container(bundleId), source, destination);
  const crashLogDomain = ["--device", id, "--domain-type", "systemCrashLogs"];
  const inTemporaryFile = async (use) => {
    const directory = await mkdtemp(join(tmpdir(), "haptic-ipad-file-"));
    try {
      return await use(join(directory, "file"));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  };
  return {
    id,
    model: ipad.hardwareProperties.marketingName ?? "iPad",
    developerMode: ipad.deviceProperties?.developerModeStatus === "enabled",
    locked: async () => (await control(["device", "info", "lockState", "--device", id])).passcodeRequired === true,
    /** The installed app with exactly this bundle id, or null. */
    app: async (bundleId) => {
      const { apps = [] } = await control(["device", "info", "apps", "--device", id, "--bundle-id", bundleId]);
      return apps.find((app) => app.bundleIdentifier === bundleId) ?? null;
    },
    install: (path) => control(["device", "install", "app", "--device", id, path], { timeoutSeconds: 600 }),
    launch: (bundleId) => control(["device", "process", "launch", "--device", id, "--terminate-existing", bundleId]),
    /** The apps running now, ours included. devicectl gives no start times. */
    appProcesses: async () => appProcesses((await control(["device", "info", "processes", "--device", id])).runningProcesses ?? []),
    /** The WebKit web content and GPU processes running now, of every app. */
    webProcessIds: async () => ((await control(["device", "info", "processes", "--device", id])).runningProcesses ?? [])
      .filter(({ executable }) => /com\.apple\.WebKit\.(?:WebContent|GPU)$/.test(executable ?? "")).map(({ processIdentifier }) => processIdentifier),
    /** Their memory footprints (`ios-memory.mjs`). */
    webFootprints: () => readWebFootprints(id),
    /**
     * Copies the crash logs written since `since` (ms) that concern `bundleId`, WebKit or a memory kill into
     * `directory`, and returns their names. Another app can be called App too: its log is read, then dropped.
     */
    copyCrashLogs: async (bundleId, since, directory) => {
      const { files = [] } = await control(["device", "info", "files", ...crashLogDomain]);
      const names = [];
      for (const { relativePath, name, metadata } of files) {
        const file = basename(relativePath ?? name);
        if (!CRASH_LOG.test(file) || !(Date.parse(metadata?.lastModDate) >= since)) continue;
        const text = await inTemporaryFile(async (path) => (await copyFile(crashLogDomain, relativePath ?? name, path)) ? readFile(path, "utf8") : null);
        if (text === null || (/App[-_.]/.test(file) && !text.includes(`"${bundleId}"`))) continue;
        await writeFile(join(directory, file), text);
        names.push(file);
      }
      return names;
    },
    /** Copies a file out of the app's container; false when it is not there. */
    copyFrom,
    readText: (bundleId, source) => inTemporaryFile(async (path) => (await copyFrom(bundleId, source, path)) ? readFile(path, "utf8") : null),
    writeText: (bundleId, destination, text) => inTemporaryFile(async (path) => {
      await writeFile(path, text);
      await control(["device", "copy", "to", ...container(bundleId), "--source", path, "--destination", destination]);
    }),
  };
}
