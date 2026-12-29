import { writeFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { it } from "vitest";
import { Actor, ActorComponent } from "@haptic/object-model";
import { ScriptHost } from "./script-host";
it("profile", async () => {
  const actor = new Actor({ classId: "Hero" });
  const own = new ActorComponent({ classId: process.env.SWEEP_CLASS ?? "Lens" }); actor.attachComponent(own);
  const key = process.env.SWEEP_KEY ?? "power";
  const ctx = new ScriptHost({ log() {}, print() {}, destroyActor() {}, executeConsoleCommand: () => ({ success: true, output: "" }), delay: async () => {}, reportError() {} } as never).createContext(actor, 0, 0);
  const run = (n: number) => { for (let i = 0; i < n; i++) ctx.setVariableOn(own, key, 50); };
  run(500_000);
  const session = new Session(); session.connect();
  await session.post("Profiler.enable"); await session.post("Profiler.setSamplingInterval", { interval: 100 }); await session.post("Profiler.start");
  const start = performance.now(); run(10_000_000); const ms = performance.now() - start;
  const { profile } = await session.post("Profiler.stop");
  writeFileSync(process.env.SWEEP_OUT!, JSON.stringify({ ms, profile }));
}, 200_000);
