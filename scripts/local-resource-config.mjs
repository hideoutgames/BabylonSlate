import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { hostedExecution } from "./execution-location.mjs";

export const DEFAULT_RESOURCE_CAPACITY = Object.freeze({
  workers: 3,
  browsers: 1,
  memoryGiB: 6,
  reserveGiB: 4,
});
/** Every local profile keeps at least this much host memory free. */
const MINIMUM_RESERVE_GIB = 2;
/** Jobs a standard host admits at once unless its file sets `maxJobs`. */
const DEFAULT_JOBS = 3;
const MAXIMUM_JOBS = 12;
const MAXIMUM_BROWSERS = 4;
const MEMORY_PER_JOB_GIB = 2;

/** Never below the defaults, which every workload needs: a build takes two worker slots, a fast coverage run 6 GiB. */
function capacityFor(maxJobs, maxBrowsers, reserveGiB) {
  return {
    workers: Math.max(DEFAULT_RESOURCE_CAPACITY.workers, maxJobs),
    browsers: maxBrowsers,
    memoryGiB: Math.max(
      DEFAULT_RESOURCE_CAPACITY.memoryGiB,
      maxJobs * MEMORY_PER_JOB_GIB,
    ),
    reserveGiB,
  };
}

function invalid(path, reason) {
  return new Error(
    `Invalid local resource configuration at ${path}: ${reason}`,
  );
}

function localResourceConfigPath(env = process.env) {
  if (hostedExecution(env)) return null;
  if (env.HAPTIC_LOCAL_RESOURCE_CONFIG === "")
    throw invalid(
      "HAPTIC_LOCAL_RESOURCE_CONFIG",
      "an empty override cannot disable the host policy; use an absolute path or unset the variable",
    );
  if (env.HAPTIC_LOCAL_RESOURCE_CONFIG !== undefined) {
    if (!isAbsolute(env.HAPTIC_LOCAL_RESOURCE_CONFIG))
      throw invalid(
        env.HAPTIC_LOCAL_RESOURCE_CONFIG,
        "the configuration path must be absolute",
      );
    return resolve(env.HAPTIC_LOCAL_RESOURCE_CONFIG);
  }
  return env.LOCALAPPDATA
    ? join(env.LOCALAPPDATA, "Haptic", "local-resources.json")
    : join(
        env.XDG_CONFIG_HOME || join(homedir(), ".config"),
        "haptic",
        "local-resources.json",
      );
}

function defaultCacheDirectory(env) {
  return env.LOCALAPPDATA
    ? join(env.LOCALAPPDATA, "Haptic", "build-cache")
    : join(
        env.XDG_CACHE_HOME || join(homedir(), ".cache"),
        "haptic",
        "build-cache",
      );
}

/** Per-user settings are read for each new acquisition, independently of its worktree. */
export async function readLocalResourceConfig(env = process.env) {
  const path = localResourceConfigPath(env);
  const defaults = {
    path,
    profile: path ? "low-memory" : "hosted-ci",
    capacity: {
      ...DEFAULT_RESOURCE_CAPACITY,
      reserveGiB: path ? MINIMUM_RESERVE_GIB : 4,
    },
    maxHeavy: path ? 1 : 3,
    maxRoots: path ? 1 : 3,
    maxBypasses: path ? 0 : 3,
    cacheDirectory: path ? defaultCacheDirectory(env) : null,
  };
  if (!path) return defaults;
  let source;
  try {
    source = await readFile(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return constrainByHost(defaults, env);
    throw invalid(path, `cannot read file (${error.code ?? "I/O error"})`);
  }
  let config;
  try {
    config = JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch {
    throw invalid(path, "expected valid JSON");
  }
  if (!config || typeof config !== "object" || Array.isArray(config))
    throw invalid(path, "expected an object");
  const allowed = new Set([
    "version",
    "profile",
    "reserveGiB",
    "maxJobs",
    "maxBrowsers",
    "maxHeavy",
    "maxBypasses",
    "cacheDirectory",
  ]);
  if (Object.keys(config).some((key) => !allowed.has(key)))
    throw invalid(path, "unknown setting; check the documented field names");
  if (config.version !== 1) throw invalid(path, "version must be 1");
  if (!["standard", "low-memory"].includes(config.profile))
    throw invalid(path, "profile must be standard or low-memory");

  const lowMemory = config.profile === "low-memory";
  for (const key of ["maxJobs", "maxBrowsers"])
    if (lowMemory && config[key] !== undefined)
      throw invalid(path, `${key} needs the standard profile`);
  const {
    maxJobs = DEFAULT_JOBS,
    maxBrowsers = DEFAULT_RESOURCE_CAPACITY.browsers,
  } = config;
  if (!Number.isInteger(maxJobs) || maxJobs < 1 || maxJobs > MAXIMUM_JOBS)
    throw invalid(
      path,
      `maxJobs must be an integer from 1 to ${MAXIMUM_JOBS}`,
    );
  if (
    !Number.isInteger(maxBrowsers) ||
    maxBrowsers < 1 ||
    maxBrowsers > Math.min(MAXIMUM_BROWSERS, maxJobs)
  )
    throw invalid(
      path,
      `maxBrowsers must be an integer from 1 to ${MAXIMUM_BROWSERS}, never above maxJobs (${maxJobs})`,
    );
  const reserveGiB =
    config.reserveGiB === undefined
      ? lowMemory
        ? MINIMUM_RESERVE_GIB
        : 4
      : config.reserveGiB;
  const maxHeavy =
    config.maxHeavy === undefined ? (lowMemory ? 1 : maxJobs) : config.maxHeavy;
  const maxBypasses = config.maxBypasses === undefined ? 3 : config.maxBypasses;
  if (!Number.isFinite(reserveGiB) || reserveGiB < 1 || reserveGiB > 64)
    throw invalid(path, "reserveGiB must be a number from 1 to 64");
  if (!Number.isInteger(maxHeavy) || maxHeavy < 1 || maxHeavy > maxJobs)
    throw invalid(path, `maxHeavy must be an integer from 1 to ${maxJobs}`);
  if (!Number.isInteger(maxBypasses) || maxBypasses < 0 || maxBypasses > 10)
    throw invalid(path, "maxBypasses must be an integer from 0 to 10");
  const cacheDirectory =
    config.cacheDirectory === undefined
      ? lowMemory
        ? defaultCacheDirectory(env)
        : null
      : config.cacheDirectory;
  if (
    cacheDirectory !== null &&
    (typeof cacheDirectory !== "string" || !isAbsolute(cacheDirectory))
  )
    throw invalid(path, "cacheDirectory must be an absolute path or null");
  const result = {
    path,
    profile: config.profile,
    capacity: capacityFor(
      maxJobs,
      maxBrowsers,
      Math.max(MINIMUM_RESERVE_GIB, reserveGiB),
    ),
    maxHeavy: lowMemory ? 1 : maxHeavy,
    maxRoots: lowMemory ? 1 : maxJobs,
    maxBypasses: lowMemory ? 0 : maxBypasses,
    cacheDirectory: cacheDirectory === null ? null : resolve(cacheDirectory),
  };
  return constrainByHost(result, env);
}

async function constrainByHost(result, env) {
  if (env.HAPTIC_LOCAL_RESOURCE_CONFIG !== undefined) {
    const hostEnv = { ...env };
    delete hostEnv.HAPTIC_LOCAL_RESOURCE_CONFIG;
    const hostPath = localResourceConfigPath(hostEnv);
    if (
      hostPath &&
      resolve(hostPath).toLowerCase() !== resolve(result.path).toLowerCase()
    ) {
      let exists = true;
      try {
        await readFile(hostPath, "utf8");
      } catch (error) {
        if (error.code === "ENOENT") exists = false;
        else throw invalid(hostPath, "cannot establish the host policy");
      }
      if (exists) {
        const host = await readLocalResourceConfig(hostEnv);
        result.hostPath = hostPath;
        result.profile =
          host.profile === "low-memory" ? "low-memory" : result.profile;
        for (const key of ["workers", "browsers", "memoryGiB"])
          result.capacity[key] = Math.min(
            host.capacity[key],
            result.capacity[key],
          );
        result.capacity.reserveGiB = Math.max(
          host.capacity.reserveGiB,
          result.capacity.reserveGiB,
        );
        result.maxRoots = Math.min(host.maxRoots, result.maxRoots);
        result.maxHeavy = Math.min(host.maxHeavy, result.maxHeavy);
        result.maxBypasses = Math.min(host.maxBypasses, result.maxBypasses);
      }
    }
  }
  return result;
}
