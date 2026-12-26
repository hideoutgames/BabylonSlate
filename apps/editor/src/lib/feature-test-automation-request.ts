import type { QualityLevel } from "@haptic/core";
import type { ThermalState } from "@haptic/vfs";
import { FEATURE_TEST_CHECK_SCENES } from "../services/feature-test-check-scenes";
import {
  FEATURE_TEST_BREAKDOWN_METHODS, FEATURE_TEST_CHECK_MODES, type FeatureTestBreakdownMethod, type FeatureTestCheckMode,
} from "../services/feature-test-check";
import { INVALID_RUN } from "./feature-test-automation-gate";
import { SOAK_MAX_MINUTES, SOAK_MIN_MINUTES, SOAK_MIN_ROW_SECONDS } from "../services/feature-test-soak";

/** An automated check as a computer asks for it (`request.json`; the contract is in `.agents/reference/development.md`). */
export interface AutomationRequest {
  id: string;
  check: FeatureTestCheckMode;
  options?: {
    breakdownMethod?: FeatureTestBreakdownMethod;
    allScenes?: boolean;
    /** Narrows or changes a check (`FeatureTestCheckNarrowing`): `scenes` a Benchmark's or Full's, `tiers` a Benchmark's. */
    scenes?: string[];
    tiers?: QualityLevel[];
    commands?: string[];
    /** Engine Settings' Drop Editor World During Simulation and Play for this run; the app's own value without it. */
    dropEditorWorldDuringPlay?: boolean;
    soak?: { scene?: string; minutes?: number; rowSeconds?: number; quality?: QualityLevel; probes?: boolean; restartPlayAtMinutes?: number };
  };
  waitForThermal?: { state: Extract<ThermalState, "nominal" | "fair">; maxMinutes: number };
}

const ID = /^[a-z0-9-]{1,40}$/;
const QUALITIES: readonly QualityLevel[] = ["low", "medium", "high", "ultra"];

class RequestError extends Error {}

type Fields = Record<string, unknown>;

/** `value` as an object holding no field but `known`: a misspelt option would otherwise measure something else unnoticed. */
function fields(value: unknown, name: string, known: readonly string[]): Fields {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new RequestError(`${name} is not an object`);
  const unknown = Object.keys(value).find((key) => !known.includes(key));
  if (unknown !== undefined) throw new RequestError(`${name} has an unknown field "${unknown}"`);
  return value as Fields;
}

function oneOf<T extends string>(value: unknown, name: string, allowed: readonly T[]): T {
  const match = allowed.find((entry) => entry === value);
  if (match === undefined) throw new RequestError(`${name} is not one of ${allowed.join(", ")}`);
  return match;
}

function number(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new RequestError(`${name} is not a number ${max === Number.MAX_VALUE ? `of at least ${min}` : `from ${min} to ${max}`}`);
  }
  return value;
}

/** Longest console line, and most entries of a list. */
const MAX_COMMAND = 200;
const MAX_LIST = 32;

function list<T>(value: unknown, name: string, read: (entry: unknown, name: string) => T): T[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_LIST) throw new RequestError(`${name} is not a list of 1 to ${MAX_LIST} entries`);
  return value.map((entry, index) => read(entry, `${name}[${index}]`));
}

/** Reads an optional field with `read`, absent when missing. */
function optional<K extends string, T>(source: Fields, key: K, read: (value: unknown) => T): { [P in K]?: T } {
  return source[key] === undefined ? {} : { [key]: read(source[key]) } as { [P in K]?: T };
}

/** The request in `text`, checked in every field, or why it is refused. */
export function parseAutomationRequest(text: string): { request: AutomationRequest } | { error: string } {
  try {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new RequestError("the request is not JSON");
    }
    const root = fields(value, "the request", ["id", "check", "options", "waitForThermal"]);
    const { id } = root;
    if (typeof id !== "string" || !ID.test(id)) throw new RequestError("id is not 1 to 40 characters of a-z, 0-9 and -");
    if (id === INVALID_RUN) throw new RequestError(`id "${INVALID_RUN}" is reserved`);
    return {
      request: {
        id,
        check: oneOf(root.check, "check", FEATURE_TEST_CHECK_MODES),
        ...optional(root, "options", (value) => {
          const options = fields(value, "options", ["breakdownMethod", "allScenes", "scenes", "tiers", "commands", "dropEditorWorldDuringPlay", "soak"]);
          const check = root.check as FeatureTestCheckMode;
          if (options.scenes !== undefined && check !== "benchmark" && check !== "full") throw new RequestError("options.scenes applies to a benchmark or a full check");
          if (options.tiers !== undefined && check !== "benchmark") throw new RequestError("options.tiers applies to a benchmark");
          return {
            ...optional(options, "breakdownMethod", (method) => oneOf(method, "options.breakdownMethod", FEATURE_TEST_BREAKDOWN_METHODS)),
            ...optional(options, "allScenes", (all) => {
              if (typeof all !== "boolean") throw new RequestError("options.allScenes is not true or false");
              return all;
            }),
            ...optional(options, "dropEditorWorldDuringPlay", (drop) => {
              if (typeof drop !== "boolean") throw new RequestError("options.dropEditorWorldDuringPlay is not true or false");
              return drop;
            }),
            ...optional(options, "scenes", (value) => list(value, "options.scenes", (scene, name) => oneOf(scene, name, FEATURE_TEST_CHECK_SCENES.map((entry) => entry.name)))),
            ...optional(options, "tiers", (value) => list(value, "options.tiers", (tier, name) => oneOf(tier, name, QUALITIES))),
            ...optional(options, "commands", (value) => list(value, "options.commands", (line, name) => {
              if (typeof line !== "string" || !line.trim() || line.length > MAX_COMMAND || /[\r\n]/.test(line)) throw new RequestError(`${name} is not a console line of 1 to ${MAX_COMMAND} characters`);
              return line.trim();
            })),
            ...optional(options, "soak", (value) => {
              const soak = fields(value, "options.soak", ["scene", "minutes", "rowSeconds", "quality", "probes", "restartPlayAtMinutes"]);
              return {
                ...optional(soak, "scene", (scene) => oneOf(scene, "options.soak.scene", FEATURE_TEST_CHECK_SCENES.map((entry) => entry.name))),
                ...optional(soak, "minutes", (minutes) => number(minutes, "options.soak.minutes", SOAK_MIN_MINUTES, SOAK_MAX_MINUTES)),
                ...optional(soak, "rowSeconds", (seconds) => number(seconds, "options.soak.rowSeconds", SOAK_MIN_ROW_SECONDS, SOAK_MAX_MINUTES * 60)),
                ...optional(soak, "probes", (on) => {
                  if (typeof on !== "boolean") throw new RequestError("options.soak.probes is not true or false");
                  return on;
                }),
                ...optional(soak, "restartPlayAtMinutes", (minutes) => number(minutes, "options.soak.restartPlayAtMinutes", SOAK_MIN_MINUTES, SOAK_MAX_MINUTES)),
                ...optional(soak, "quality", (quality) => oneOf(quality, "options.soak.quality", QUALITIES)),
              };
            }),
          };
        }),
        ...optional(root, "waitForThermal", (value) => {
          const wait = fields(value, "waitForThermal", ["state", "maxMinutes"]);
          return {
            state: oneOf(wait.state, "waitForThermal.state", ["nominal", "fair"] as const),
            maxMinutes: number(wait.maxMinutes, "waitForThermal.maxMinutes", 0, Number.MAX_VALUE),
          };
        }),
      },
    };
  } catch (error) {
    if (error instanceof RequestError) return { error: error.message };
    throw error;
  }
}
