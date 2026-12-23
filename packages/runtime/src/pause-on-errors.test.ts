import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import { createPlayBootCoordinator } from "./play-boot";
import type { CompiledScript } from "./script-host";

/** A class whose tick logs `message` at `severity`. */
function tickLogger(classId: string, severity: "log" | "error", message: string): CompiledScript {
  return {
    classId, parentClassId: "Actor", assetGuid: `${classId}.class`, anchors: [],
    source: `export function onTick(ctx) { ctx.log(${JSON.stringify(severity)}, "Probe", ${JSON.stringify(message)}); }`,
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  };
}

async function start(pauseOnErrors: boolean) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, pauseOnErrors,
    // The failing actor ticks first, so the logger shows whether the rest of its tick still ran.
    playScene: { ...createDefaultScene(), actors: [
      createActor("broken", "Broken", { classId: "Broken" }),
      createActor("logger", "Logger", { classId: "Logger" }),
    ] },
    onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts([tickLogger("Broken", "error", "boom"), tickLogger("Logger", "log", "tick")]);
  runtime.realizePlayWorld();
  runtime.start();
  const logs = () => commands.flatMap((command) => command.type === "log" && command.category === "Probe" ? [command.message] : []);
  const pauses = () => commands.filter((command) => command.type === "sessionPaused");
  return { runtime, logs, pauses };
}

describe("Pause on Errors", () => {
  it("pauses at the end of the tick of a source's first error and names it", async () => {
    const { runtime, logs, pauses } = await start(true);
    try {
      runtime.tick();
      expect(logs()).toEqual(["boom", "tick"]);
      expect(pauses()).toEqual([{ type: "sessionPaused", paused: true,
        cause: expect.objectContaining({ code: "runtime.log", message: "boom" }) }]);
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(1);

      // Resumed, the same source keeps reporting but never pauses again.
      runtime.resume();
      runtime.tick();
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(3);
      expect(pauses()).toHaveLength(1);
      expect(runtime.getDiagnostics().entries()).toEqual([expect.objectContaining({ code: "runtime.log", count: 3 })]);
    } finally { runtime.stop(); }
  });

  it("pauses again for a different error from the same script, and the report keeps both", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, pauseOnErrors: true,
      playScene: { ...createDefaultScene(), actors: [createActor("broken", "Broken", { classId: "Broken" })] },
      onCommand: (command) => commands.push(command),
    });
    // One script with no node: its first tick reports one error, every later tick another one.
    await runtime.loadScripts([{
      classId: "Broken", parentClassId: "Actor", assetGuid: "Broken.class", anchors: [],
      source: `let ticks = 0;\nexport function onTick(ctx) { ctx.log("error", "Probe", ticks++ === 0 ? "first" : "second"); }`,
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    }]);
    runtime.realizePlayWorld();
    runtime.start();
    try {
      runtime.tick();
      runtime.resume();
      runtime.tick();
      runtime.resume();
      runtime.tick();
      const paused = commands.flatMap((command) => command.type === "sessionPaused" && command.paused ? [command.cause?.message] : []);
      expect(paused).toEqual(["first", "second"]);
      expect(runtime.getDiagnostics().entries().map(({ message, count }) => ({ message, count })))
        .toEqual([{ message: "first", count: 1 }, { message: "second", count: 2 }]);
    } finally { runtime.stop(); }
  });

  it("names the Class whose module does not load, and its asset", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, pauseOnErrors: true, onCommand: (command) => commands.push(command),
    });
    try {
      const boot = createPlayBootCoordinator();
      const twice = { ...tickLogger("Door", "log", "tick"), className: "Front Door", assetGuid: "assets/Door.class.hasset" };
      twice.source += "\nconst helper = 1;\nconst helper = 2;";
      await expect(boot.queueScripts(runtime, [tickLogger("Logger", "log", "tick"), twice], [])).rejects.toThrow("Front Door");
      const message = "Front Door could not be loaded: Identifier 'helper' has already been declared";
      expect(commands).toContainEqual(expect.objectContaining({ type: "diagnostic", severity: "error", message, assetGuid: "assets/Door.class.hasset" }));
      expect(commands).toContainEqual({ type: "sessionPaused", paused: true,
        cause: expect.objectContaining({ message, assetGuid: "assets/Door.class.hasset" }) });
    } finally { runtime.stop(); }
  });

  it("keeps running on errors when it is off", async () => {
    const { runtime, pauses } = await start(false);
    try {
      runtime.tick();
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(2);
      expect(pauses()).toEqual([]);
    } finally { runtime.stop(); }
  });
});
