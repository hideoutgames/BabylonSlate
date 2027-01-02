import { describe, expect, it } from "vitest";
import { parseAutomationRequest } from "./feature-test-automation-request";

const parse = (value: unknown) => parseAutomationRequest(JSON.stringify(value));

describe("parseAutomationRequest", () => {
  it("takes a request with every field, and one with only what it needs", () => {
    const full = {
      id: "run-7", check: "soak",
      options: { breakdownMethod: "water", allScenes: true, soak: { scene: "FT_World", minutes: 20, rowSeconds: 10, quality: "high", probes: false, restartPlayAtMinutes: 11 } },
      waitForThermal: { state: "fair", maxMinutes: 5 },
    };
    expect(parse(full)).toEqual({ request: full });
    const narrow = { id: "n", check: "benchmark", options: { scenes: ["FT_World"], tiers: ["low", "medium"], commands: ["discardsamples off"], dropEditorWorldDuringPlay: true } };
    expect(parse(narrow)).toEqual({ request: narrow });
    expect(parse({ id: "a", check: "quick" })).toEqual({ request: { id: "a", check: "quick" } });
  });

  it.each<[string, unknown, string]>([
    ["an unknown check", { id: "a", check: "stress" }, "check is not one of quick, full, benchmark, breakdown, profile, soak"],
    ["no id", { check: "quick" }, "id is not 1 to 40 characters of a-z, 0-9 and -"],
    ["an id that leaves the folder", { id: "../a", check: "quick" }, "id is not 1 to 40 characters of a-z, 0-9 and -"],
    ["an id too long", { id: "a".repeat(41), check: "quick" }, "id is not 1 to 40 characters of a-z, 0-9 and -"],
    ["the reserved id", { id: "invalid", check: "quick" }, 'id "invalid" is reserved'],
    ["an array", [], "the request is not an object"],
    ["a misspelt field", { id: "a", check: "quick", option: {} }, 'the request has an unknown field "option"'],
    ["an unknown method", { id: "a", check: "breakdown", options: { breakdownMethod: "all" } }, "options.breakdownMethod is not one of add-one, remove-one, water, shadows"],
    ["a text flag", { id: "a", check: "breakdown", options: { allScenes: "true" } }, "options.allScenes is not true or false"],
    ["a text setting", { id: "a", check: "soak", options: { dropEditorWorldDuringPlay: "on" } }, "options.dropEditorWorldDuringPlay is not true or false"],
    ["an unknown scene", { id: "a", check: "soak", options: { soak: { scene: "Main" } } }, "options.soak.scene is not one of main, FT_World, FT_Lights, FT_Occlusion, FT_Portals, FT_Navigation, FT_2D, FT_Sprites, FT_Animation, FT_Stress"],
    ["tiers of a check without them", { id: "a", check: "full", options: { tiers: ["low"] } }, "options.tiers applies to a benchmark"],
    ["scenes of a check without them", { id: "a", check: "soak", options: { scenes: ["main"] } }, "options.scenes applies to a benchmark or a full check"],
    ["no scene in the list", { id: "a", check: "benchmark", options: { scenes: [] } }, "options.scenes is not a list of 1 to 32 entries"],
    ["two lines in a command", { id: "a", check: "quick", options: { commands: ["a\nb"] } }, "options.commands[0] is not a console line of 1 to 200 characters"],
    ["a soak too long", { id: "a", check: "soak", options: { soak: { minutes: 61 } } }, "options.soak.minutes is not a number from 1 to 60"],
    ["a text switch", { id: "a", check: "soak", options: { soak: { probes: "off" } } }, "options.soak.probes is not true or false"],
    ["rows too close", { id: "a", check: "soak", options: { soak: { rowSeconds: 9 } } }, "options.soak.rowSeconds is not a number from 10 to 3600"],
    ["a hot target", { id: "a", check: "quick", waitForThermal: { state: "serious", maxMinutes: 5 } }, "waitForThermal.state is not one of nominal, fair"],
    ["no limit to the wait", { id: "a", check: "quick", waitForThermal: { state: "fair" } }, "waitForThermal.maxMinutes is not a number of at least 0"],
  ])("refuses %s", (_, request, error) => {
    expect(parse(request)).toEqual({ error });
  });

  it("refuses text that is not JSON", () => {
    expect(parseAutomationRequest('{ "id": "a", ')).toEqual({ error: "the request is not JSON" });
  });
});
