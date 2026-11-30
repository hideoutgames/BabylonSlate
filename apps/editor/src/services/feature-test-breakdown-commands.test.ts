import { describe, expect, it } from "vitest";
import { normalizeRenderSettings, ScalabilitySession, type QualityGroup } from "@haptic/core";
import { createCommandRegistry, type ConsoleCommandHost } from "@haptic/debugger";
import {
  FEATURE_TEST_BENCHMARK_PROFILES, FEATURE_TEST_BREAKDOWN_BASES, FEATURE_TEST_BREAKDOWN_METHODS, FEATURE_TEST_BREAKDOWN_SCENES,
  featureTestBreakdownPlan, featureTestProfileSequence, possessProfileView, PROFILE_CONTROL_VIEW,
} from "./feature-test-check";
import { FEATURE_TEST_MAIN_CAMERA } from "../lib/feature-test/layout";

/** Every console line a Benchmark, Breakdown or Profile sends to Play, with where it comes from. */
function measuredCommands(): { source: string; line: string }[] {
  const lines: { source: string; line: string }[] = [];
  for (const profile of FEATURE_TEST_BENCHMARK_PROFILES)
    for (const line of profile.commands) lines.push({ source: `benchmark ${profile.label}`, line });
  // Each method's base, then its plan per scene.
  for (const method of FEATURE_TEST_BREAKDOWN_METHODS) {
    const base = FEATURE_TEST_BREAKDOWN_BASES[method];
    for (const line of base.commands) lines.push({ source: `${method} base`, line });
    for (const scene of FEATURE_TEST_BREAKDOWN_SCENES) {
      const plan = featureTestBreakdownPlan(scene.name, method);
      for (const view of plan.views) {
        for (const line of view.enter ?? []) lines.push({ source: `${method} ${scene.name} enter`, line });
        for (const step of view.steps)
          for (const line of [...step.commands, ...(step.restore ?? [])]) lines.push({ source: `${method} ${scene.name} ${step.label}`, line });
      }
    }
  }
  // A Profile's control view, its steps (each view's first baseline holds its camera) and restores, for each state
  // they toggle back to, and the tour camera it ends on.
  lines.push({ source: "profile warm-up", line: possessProfileView(PROFILE_CONTROL_VIEW) }, { source: "profile base", line: "quality resolution scale 0.75" });
  for (const state of [
    { postProcessing: true, captures: true, discard: false, layers: true, framesInFlight: 2, frameCap: 60 } as const,
    { postProcessing: false, captures: false, discard: true, layers: false, framesInFlight: "off", frameCap: 30 } as const,
  ]) {
    for (const step of featureTestProfileSequence(state))
      for (const line of [...step.commands, ...(step.restore ?? [])]) lines.push({ source: `profile ${step.label}`, line });
  }
  lines.push({ source: "profile end", line: `possess "${FEATURE_TEST_MAIN_CAMERA.name}"` });
  // Play's measurement, in every mode: the frame-end fence off for a sample, then the session's mode again.
  for (const line of ["framesinflight off", "framesinflight 2", "framesinflight 3"]) lines.push({ source: "play frame-end fence", line });
  return lines;
}

/** A console host whose `quality` and `antialiasing method` are a real session; every other host call succeeds. */
function host(session: ScalabilitySession): ConsoleCommandHost {
  const succeed = () => ({ success: true, output: "" });
  return new Proxy({} as ConsoleCommandHost, {
    get: (_, key) => key === "quality"
      ? (group?: QualityGroup, choice?: string, value?: string) => session.executeQuality(group, choice, value)
      : key === "antiAliasingMethod" ? (method?: string) => session.executeAntiAliasingMethod(method)
      : succeed,
  });
}

describe("Feature Test measurement commands", () => {
  it("are console commands Play parses and runs, quality settings included", () => {
    const registry = createCommandRegistry({ includeDebug: true });
    const commands = measuredCommands();
    expect(commands.some(({ line }) => line.startsWith("quality postprocessing antialiasing"))).toBe(true);
    expect(commands.some(({ line }) => line === "antialiasing method off")).toBe(true);
    expect(commands.some(({ source, line }) => source === "profile heavy geometry effects off" && line === "quality postprocessing ambientOcclusion off")).toBe(true);
    for (const line of ["shadowdebug sunpasses off", "shadowdebug localpasses on", "shadowdebug fulltiles off", "worlddebug geometryonce off", "worlddebug geometryoncescissor on"])
      expect(commands.some((command) => command.line === line), line).toBe(true);
    expect(commands.some(({ line }) => line === "worlddebug world off")).toBe(true);
    expect(commands.some(({ line }) => line === "shadowdebug passes off")).toBe(true);
    expect(commands.filter(({ line }) => line.startsWith("worlddebug ")).length).toBeGreaterThan(4);
    expect(commands.some(({ line }) => line === 'possess "Profile Mirror Camera"')).toBe(true);
    for (const { source, line } of commands) {
      const session = new ScalabilitySession(normalizeRenderSettings({}), 0);
      const result = registry.execute(line, host(session));
      expect(result, `${source}: ${line}`).toMatchObject({ success: true });
    }
  });
});
