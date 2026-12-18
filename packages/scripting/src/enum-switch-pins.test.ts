import { describe, expect, it } from "vitest";
import {
  ENUM_SWITCH_CASE_PREFIX,
  enumSwitchCasePinId,
  enumSwitchMemberIdFromPinId,
} from "./enum-switch-pins";

describe("enum switch pin ids", () => {
  it("stores the member id after a stable prefix", () => {
    expect(ENUM_SWITCH_CASE_PREFIX).toBe("case:");
    expect(enumSwitchCasePinId("m-idle")).toBe("case:m-idle");
  });

  it("reads the member id back from a case pin id", () => {
    expect(enumSwitchMemberIdFromPinId("case:m-idle")).toBe("m-idle");
    expect(enumSwitchMemberIdFromPinId("case:Red")).toBe("Red");
    expect(enumSwitchMemberIdFromPinId("default")).toBeUndefined();
    expect(enumSwitchMemberIdFromPinId("value")).toBeUndefined();
  });
});
