import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { BREAKPOINT_PAUSE_CODE, type SessionPauseCause } from "@haptic/bridge";
import { useBreakpointStop } from "./breakpoint-stop";

const path = "assets/Level_c477a4.class.hasset";
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  assetRegistry: { getByGuid: () => undefined, getByPath: (asked: string) => asked === path ? { path, header: { type: "Class", name: "日本 Level", guid: "level" } } : undefined },
})));

it("names a stop in a Class by the Class's name, and by its id once its asset is gone", () => {
  const at = (assetGuid: string) => renderHook(() => useBreakpointStop({
    code: BREAKPOINT_PAUSE_CODE, message: "", assetGuid, graphId: "event-graph", nodeId: "print",
  } as SessionPauseCause)).result.current?.className;
  expect([at(path), at("assets/Gone_2.class.hasset")]).toEqual(["日本 Level", "Gone_2"]);
});
