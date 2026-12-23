import { describe, expect, it } from "vitest";
import type { Diagnostic } from "@haptic/scripting";
import { playBlockedWording } from "./play-asset-problems";

const row = (code: string): Diagnostic => ({ severity: "error", code, message: code, assetGuid: "assets/Arena.hasset", graphId: "scene:assets/Arena.hasset" });

describe("playBlockedWording", () => {
  const compile = row("type.mismatch");
  const content = row("timeline.event_name_collision");
  const warning: Diagnostic = { ...row("enum.missing_member"), severity: "warning" };

  it("names compile errors, content errors or both, by which rows stop Play", () => {
    expect(playBlockedWording([compile, warning], [warning]).title).toBe("Compile Errors");
    expect(playBlockedWording([content, warning], [content, warning])).toMatchObject({
      title: "Content Errors",
      description: "Fix these problems in the game's Scenes, Timeline Clips, Behaviour Trees or values before Play, or play anyway. Choose a row to go to it.",
      simulationLog: "Simulation could not start because the project has content errors.",
    });
    expect(playBlockedWording([compile, content], [content]).title).toBe("Compile and Content Errors");
  });

  it("counts only the errors that stop Play, so a wire to a missing pin beside content errors names content errors", () => {
    const missingPin = row("ref.missing_pin");
    expect(playBlockedWording([missingPin, content], [content]).title).toBe("Content Errors");
    expect(playBlockedWording([missingPin, compile], []).title).toBe("Compile Errors");
  });
});
