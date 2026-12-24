import { isAssignable, type PinType } from "@haptic/scripting";
import { afterEach, describe, expect, it } from "vitest";
import type { PaletteNode, SerializedPin } from "./graph-types";
import {
  CONNECT_END_CANCEL_PX,
  collectSafeConnectPins,
  containerPointerToClient,
  displayNodeTitle,
  edgesAfterConnect,
  edgesTouchingNodes,
  edgeTouchesPin,
  filterPaletteForPin,
  isClientPointOverGraphNode,
  isClientPointOverHandle,
  isNearSourcePin,
  nodePinLists,
  pinAllowsMultipleIncoming,
  pinRefusalReason,
  pinTypeDisplayName,
  pinsAreCompatible,
  replacesExecOutputWire,
  screenCentersForSafePins,
  connectEndAction,
  nearestSnapConnectPin,
  shouldBreakPinConnectionsOnConnectEnd,
  shouldOpenAddNodeOnConnectEnd,
  connectEventPointerId,
  shouldCancelConnectOnSecondaryPointer,
  shouldCancelConnectionOnSecondaryPointer,
  firstCompatiblePin,
  oppositeSideHandleId,
  orientConnectionByPins,
  finalizeOrientedConnection,
  paletteClassMemberCategory,
  paletteConnectPin,
  pinWithDisplayType,
  type PinCompatibilityRule,
} from "./graph-connect";
import { displayPinTypesForGraph, pinTypeKey } from "./wildcard-display";

const execOut: SerializedPin = {
  id: "execOut",
  name: "then",
  kind: "exec",
  direction: "out",
  type: { kind: "exec" },
};

const execIn: SerializedPin = {
  id: "execIn",
  name: "exec",
  kind: "exec",
  direction: "in",
  type: { kind: "exec" },
};

const stringOut: SerializedPin = {
  id: "value",
  name: "value",
  kind: "data",
  direction: "out",
  type: { kind: "string" },
};

const stringIn: SerializedPin = {
  id: "message",
  name: "message",
  kind: "data",
  direction: "in",
  type: { kind: "string" },
};

const floatIn: SerializedPin = {
  id: "a",
  name: "a",
  kind: "data",
  direction: "in",
  type: { kind: "float" },
};

describe("displayNodeTitle", () => {
  it("keeps an explicit title", () => {
    expect(displayNodeTitle("flow.event.beginPlay", "Event Begin Play")).toBe(
      "Event Begin Play",
    );
  });

  it("formats flow.event types as Event … instead of flow event …", () => {
    expect(displayNodeTitle("flow.event.beginPlay")).toBe("Event Begin Play");
    expect(displayNodeTitle("flow.event.tick")).toBe("Event Tick");
    expect(displayNodeTitle("flow.event.custom")).toBe("Event Custom");
    expect(displayNodeTitle("flow.event.camera2D")).toBe("Event Camera 2D");
  });

  it("does not Event-prefix Call Custom Event titles", () => {
    expect(displayNodeTitle("flow.event.call", "Call Test")).toBe("Call Test");
    expect(displayNodeTitle("flow.event.call", "Call Event Test")).toBe(
      "Call Event Test",
    );
    expect(displayNodeTitle("flow.event.call")).toBe("Call Custom Event");
  });

  it("does not Event-prefix Call Parent Event titles", () => {
    expect(
      displayNodeTitle("flow.event.callParent", "Call Begin Play Parent"),
    ).toBe("Call Begin Play Parent");
    expect(displayNodeTitle("flow.event.callParent")).toBe("Call Parent Event");
  });

  it("appends a qualifier for component and inherited event titles", () => {
    expect(
      displayNodeTitle(
        "flow.event.beginOverlap",
        "Event On Begin Overlap",
        "Collider",
      ),
    ).toBe("Event On Begin Overlap (Collider)");
    expect(displayNodeTitle("flow.event.custom", "On Foo", "Inherited")).toBe(
      "Event On Foo (Inherited)",
    );
    expect(displayNodeTitle("flow.event.beginPlay", "Event Begin Play")).toBe(
      "Event Begin Play",
    );
  });
});

describe("pinsAreCompatible", () => {
  it("connects exec out to exec in", () => {
    expect(pinsAreCompatible(execOut, execIn)).toBe(true);
  });

  it("rejects same-direction or mismatched kinds", () => {
    expect(pinsAreCompatible(execOut, execOut)).toBe(false);
    expect(pinsAreCompatible(execOut, stringIn)).toBe(false);
    expect(pinsAreCompatible(stringOut, floatIn)).toBe(false);
  });

  it("connects matching data types", () => {
    expect(pinsAreCompatible(stringOut, stringIn)).toBe(true);
  });

  it("uses a host rule so unrelated object class ids do not connect", () => {
    const heroOut: SerializedPin = {
      id: "value",
      name: "value",
      kind: "data",
      direction: "out",
      type: { kind: "objectRef", classId: "Hero" },
    };
    const pawnIn: SerializedPin = {
      id: "target",
      name: "target",
      kind: "data",
      direction: "in",
      type: { kind: "objectRef", classId: "Pawn" },
    };
    expect(pinsAreCompatible(heroOut, pawnIn)).toBe(true);
    expect(
      pinsAreCompatible(heroOut, pawnIn, (outgoing, incoming) => {
        return (
          outgoing.type.kind === incoming.type.kind &&
          "classId" in outgoing.type &&
          "classId" in incoming.type &&
          outgoing.type.classId === incoming.type.classId
        );
      }),
    ).toBe(false);
  });
});

describe("pinRefusalReason", () => {
  const vec3In: SerializedPin = { ...floatIn, id: "v", type: { kind: "vec3" } };
  const floatOut: SerializedPin = { ...stringOut, id: "f", type: { kind: "float" } };

  it("names both types, output first, when data types differ", () => {
    expect(pinRefusalReason(floatOut, vec3In)).toBe("Float does not connect to Vector3");
    // Dragging from the input names the output first as well.
    expect(pinRefusalReason(vec3In, floatOut)).toBe("Float does not connect to Vector3");
  });

  it("explains exec against data and output against output", () => {
    expect(pinRefusalReason(execOut, stringIn)).toBe("Exec does not connect to String");
    expect(pinRefusalReason(stringOut, stringOut)).toBe("Connect an output to an input");
  });

  it("is silent for a connection the rule accepts", () => {
    expect(pinRefusalReason(execOut, execIn)).toBeNull();
    expect(pinRefusalReason(floatOut, vec3In, () => true)).toBeNull();
  });

  it("names the classes a host rule keeps apart and the Structures it knows", () => {
    const heroOut: SerializedPin = { ...stringOut, type: { kind: "objectRef", classId: "Hero" } };
    const pawnIn: SerializedPin = { ...stringIn, type: { kind: "objectRef", classId: "Pawn" } };
    expect(pinRefusalReason(heroOut, pawnIn, () => false)).toBe(
      "Hero does not connect to Pawn",
    );
    const pointOut: SerializedPin = { ...stringOut, type: { kind: "structRef", guid: "g-1" } };
    expect(pinRefusalReason(pointOut, stringIn, undefined, { "g-1": "Hit Result" })).toBe(
      "Hit Result does not connect to String",
    );
  });

  it("says a reference input takes a variable's Get when the value's type is right", () => {
    const floatArray = { kind: "array", element: { kind: "float" } } as const;
    const scores: SerializedPin = { ...stringOut, id: "value", type: floatArray };
    const target: SerializedPin = { ...stringIn, id: "target", name: "Target Array", reference: "required", type: floatArray };
    // As the Class graph's rule: a reference input takes a writable variable of its type.
    const rule = (outgoing: SerializedPin, incoming: SerializedPin) =>
      outgoing.reference === "writable" && pinTypeDisplayName(outgoing.type) === pinTypeDisplayName(incoming.type);
    expect(pinRefusalReason(scores, target, rule)).toBe("Target Array changes a variable, so wire the Get of one you can set");
    expect(pinRefusalReason({ ...scores, type: { kind: "float" } }, target, rule)).toBe("Float does not connect to Float Array");
    expect(pinRefusalReason({ ...scores, reference: "writable" }, target, rule)).toBeNull();
  });

  it("does not repeat one type name when only a host rule refuses", () => {
    expect(pinRefusalReason(stringOut, stringIn, () => false)).toBe("These pins can't connect");
  });
});

describe("pinTypeDisplayName", () => {
  it("reads like the pin type picker and describes containers", () => {
    expect(pinTypeDisplayName({ kind: "quat" })).toBe("Quaternion");
    expect(pinTypeDisplayName({ kind: "array", element: { kind: "vec2" } })).toBe("Vector2 Array");
    expect(
      pinTypeDisplayName({ kind: "map", key: { kind: "string" }, value: { kind: "float" } }),
    ).toBe("String to Float Map");
    expect(pinTypeDisplayName({ kind: "objectRef", classId: "" })).toBe("Object");
    expect(pinTypeDisplayName({ kind: "objectRef", classId: "Door" })).toBe("Door");
    expect(pinTypeDisplayName({ kind: "classRef", classId: "Door" })).toBe("Class (Door)");
    expect(pinTypeDisplayName({ kind: "assetRef", assetType: "Texture" })).toBe("Texture");
    expect(pinTypeDisplayName({ kind: "assetRef", assetType: "MaterialInstance" })).toBe("Material Instance");
    expect(pinTypeDisplayName({ kind: "array", element: { kind: "assetRef", assetType: "RenderTargetTexture" } })).toBe("Render Target Texture Array");
    expect(pinTypeDisplayName({ kind: "structRef", guid: "engine:TagContainer" })).toBe("TagContainer");
    expect(pinTypeDisplayName({ kind: "boxedWildcard" })).toBe("Wildcard");
  });

  it("names a delegate by the types it takes", () => {
    expect(pinTypeDisplayName({ kind: "delegate", inputs: [], outputs: [] })).toBe("Delegate (No Inputs)");
    expect(
      pinTypeDisplayName({ kind: "delegate", inputs: [{ kind: "float" }, { kind: "objectRef", classId: "Actor" }], outputs: [] }),
    ).toBe("Delegate (Float, Actor)");
  });
});

describe("replacesExecOutputWire", () => {
  const lookup = (nodeId: string, pinId: string) =>
    nodeId === "a" && pinId === "execOut" ? execOut : nodeId === "a" ? stringOut : undefined;
  const existing = [
    { id: "e1", source: "a", sourceHandle: "execOut", target: "b", targetHandle: "execIn" },
  ];

  it("flags a second wire from an exec output to a different input", () => {
    expect(
      replacesExecOutputWire(existing, { source: "a", sourceHandle: "execOut", target: "c", targetHandle: "execIn" }, lookup),
    ).toBe(true);
  });

  it("ignores the same wire, a free exec output and data outputs", () => {
    expect(
      replacesExecOutputWire(existing, { source: "a", sourceHandle: "execOut", target: "b", targetHandle: "execIn" }, lookup),
    ).toBe(false);
    expect(replacesExecOutputWire([], { source: "a", sourceHandle: "execOut", target: "c", targetHandle: "execIn" }, lookup)).toBe(false);
    expect(
      replacesExecOutputWire(
        [{ id: "d", source: "a", sourceHandle: "value", target: "b", targetHandle: "message" }],
        { source: "a", sourceHandle: "value", target: "c", targetHandle: "message" },
        lookup,
      ),
    ).toBe(false);
  });
});

const assignable: PinCompatibilityRule = (outgoing, incoming) =>
  isAssignable(outgoing.type as PinType, incoming.type as PinType);

const resolvingElementOut: SerializedPin = {
  id: "element",
  name: "element",
  kind: "data",
  direction: "out",
  type: { kind: "resolvingWildcard" },
};

const boxedValueIn: SerializedPin = {
  id: "value",
  name: "value",
  kind: "data",
  direction: "in",
  type: { kind: "boxedWildcard" },
};

describe("pinWithDisplayType", () => {
  it("overlays a display type without mutating the declared pin", () => {
    const overlaid = pinWithDisplayType(resolvingElementOut, { kind: "float" });
    expect(overlaid.type).toEqual({ kind: "float" });
    expect(overlaid.id).toBe("element");
    expect(resolvingElementOut.type).toEqual({ kind: "resolvingWildcard" });
  });

  it("returns the declared pin when no display type is provided", () => {
    expect(pinWithDisplayType(resolvingElementOut, undefined)).toBe(
      resolvingElementOut,
    );
  });

  it("keeps a wired boxed wildcard accepting every type", () => {
    // A Print value wired to a Float displays Float, but still takes a String.
    const wiredBoxed = pinWithDisplayType(boxedValueIn, { kind: "float" });
    expect(wiredBoxed.type).toEqual({ kind: "boxedWildcard" });
    expect(pinsAreCompatible(stringOut, wiredBoxed, assignable)).toBe(true);
    const makeString: PaletteNode = {
      id: "string.make",
      title: "Make String",
      category: "String",
      pins: [stringOut],
    };
    expect(
      filterPaletteForPin([makeString], wiredBoxed, assignable).map(
        (node) => node.id,
      ),
    ).toEqual(["string.make"]);
  });
});

describe("resolved ForEach Element connections", () => {
  it("rejects declared resolvingWildcard into Print until the display type is overlaid", () => {
    expect(
      pinsAreCompatible(resolvingElementOut, boxedValueIn, assignable),
    ).toBe(false);
    expect(
      pinsAreCompatible(
        pinWithDisplayType(resolvingElementOut, { kind: "float" }),
        boxedValueIn,
        assignable,
      ),
    ).toBe(true);
    expect(
      pinsAreCompatible(
        pinWithDisplayType(resolvingElementOut, { kind: "float" }),
        floatIn,
        assignable,
      ),
    ).toBe(true);
    expect(
      pinsAreCompatible(
        pinWithDisplayType(resolvingElementOut, { kind: "float" }),
        stringIn,
        assignable,
      ),
    ).toBe(false);
  });

  it("includes Print in Add Node after overlaying the resolved Element type", () => {
    const print: PaletteNode = {
      id: "debug.print",
      title: "Print",
      category: "Debug",
      pins: [boxedValueIn],
    };
    const add: PaletteNode = {
      id: "math.add",
      title: "Add",
      category: "Math",
      pins: [floatIn],
    };
    const log: PaletteNode = {
      id: "debug.log",
      title: "Log",
      category: "Debug",
      pins: [stringIn],
    };
    expect(
      filterPaletteForPin(
        [print, add, log],
        resolvingElementOut,
        assignable,
      ).map((node) => node.id),
    ).toEqual(["math.add", "debug.log"]);
    expect(
      filterPaletteForPin(
        [print, add, log],
        pinWithDisplayType(resolvingElementOut, { kind: "float" }),
        assignable,
      ).map((node) => node.id),
    ).toEqual(["math.add", "debug.print"]);
  });
});

describe("filterPaletteForPin", () => {
  const log: PaletteNode = {
    id: "debug.log",
    title: "Log",
    category: "Debug",
    pins: [execIn, execOut, stringIn],
  };
  const begin: PaletteNode = {
    id: "flow.event.beginPlay",
    title: "Event Begin Play",
    category: "Flow",
    pins: [execOut],
  };

  it("keeps nodes that expose a compatible opposite pin", () => {
    expect(filterPaletteForPin([log, begin], execOut).map((n) => n.id)).toEqual([
      "debug.log",
    ]);
    expect(filterPaletteForPin([log, begin], stringOut).map((n) => n.id)).toEqual(
      ["debug.log"],
    );
  });

  it("prefers matching Make/Break Structure and Switch/Equal Enum rows", () => {
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType);
    const statsOut: SerializedPin = {
      id: "value",
      name: "Stats",
      kind: "data",
      direction: "out",
      type: { kind: "structRef", guid: "struct-stats" },
    };
    const teamOut: SerializedPin = {
      id: "value",
      name: "Team",
      kind: "data",
      direction: "out",
      type: { kind: "enumRef", guid: "enum-team" },
    };
    const structIn: SerializedPin = {
      id: "in",
      name: "In",
      kind: "data",
      direction: "in",
      type: { kind: "structRef", guid: "struct-stats" },
    };
    const enumIn: SerializedPin = {
      id: "value",
      name: "Value",
      kind: "data",
      direction: "in",
      type: { kind: "enumRef", guid: "enum-team" },
    };
    const setStats: PaletteNode = {
      id: "variables.set:Hero:Stats",
      title: "Set Stats",
      category: "variables",
      pins: [execIn, structIn],
    };
    const breakStats: PaletteNode = {
      id: "struct.break:struct-stats",
      title: "Break Stats",
      category: "struct",
      pins: [structIn],
    };
    const setTeam: PaletteNode = {
      id: "variables.set:Hero:Team",
      title: "Set Team",
      category: "variables",
      pins: [execIn, enumIn],
    };
    const switchTeam: PaletteNode = {
      id: "enum.switch:enum-team",
      title: "Switch on Team",
      category: "enum",
      pins: [execIn, enumIn],
    };
    const equalTeam: PaletteNode = {
      id: "enum.equals:enum-team",
      title: "Equal Team",
      category: "enum",
      pins: [enumIn],
    };
    expect(
      filterPaletteForPin([setStats, log, breakStats], statsOut, assignable).map(
        (node) => node.id,
      ),
    ).toEqual(["struct.break:struct-stats", "variables.set:Hero:Stats"]);
    expect(
      filterPaletteForPin(
        [setTeam, switchTeam, equalTeam],
        teamOut,
        assignable,
      ).map((node) => node.id),
    ).toEqual([
      "enum.switch:enum-team",
      "enum.equals:enum-team",
      "variables.set:Hero:Team",
    ]);
    const selectTeam: PaletteNode = {
      id: "enum.select:enum-team",
      title: "Select Team",
      category: "enum",
      pins: [enumIn],
      defaultData: { enumGuid: "enum-team" },
    };
    expect(
      filterPaletteForPin(
        [setTeam, selectTeam, equalTeam],
        teamOut,
        assignable,
      ).map((node) => node.id),
    ).toEqual([
      "enum.select:enum-team",
      "enum.equals:enum-team",
      "variables.set:Hero:Team",
    ]);
  });

  it("prefers Make String and Make Int for matching literal pins", () => {
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType);
    const makeString: PaletteNode = {
      id: "literal.makeString",
      title: "Make String",
      category: "literal",
      pins: [stringIn, stringOut],
    };
    const makeInt: PaletteNode = {
      id: "literal.makeInt",
      title: "Make Int",
      category: "literal",
      pins: [
        {
          id: "in",
          name: "In",
          kind: "data",
          direction: "in",
          type: { kind: "int" },
        },
        {
          id: "out",
          name: "Out",
          kind: "data",
          direction: "out",
          type: { kind: "int" },
        },
      ],
    };
    const intOut: SerializedPin = {
      id: "value",
      name: "Value",
      kind: "data",
      direction: "out",
      type: { kind: "int" },
    };
    expect(
      filterPaletteForPin([log, makeString], stringOut, assignable).map(
        (entry) => entry.id,
      ),
    ).toEqual(["literal.makeString", "debug.log"]);
    expect(
      filterPaletteForPin([log, makeInt], intOut, assignable).map(
        (entry) => entry.id,
      ),
    ).toEqual(["literal.makeInt"]);
  });

  it("prefers Switch on Int and Switch on String for matching selector pins", () => {
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType);
    const switchInt: PaletteNode = {
      id: "flow.switchInt",
      title: "Switch on Int",
      category: "flow",
      pins: [
        {
          id: "execIn",
          name: "exec",
          kind: "exec",
          direction: "in",
          type: { kind: "exec" },
        },
        {
          id: "value",
          name: "value",
          kind: "data",
          direction: "in",
          type: { kind: "int" },
        },
        {
          id: "default",
          name: "Default",
          kind: "exec",
          direction: "out",
          type: { kind: "exec" },
        },
      ],
    };
    const switchString: PaletteNode = {
      id: "flow.switchString",
      title: "Switch on String",
      category: "flow",
      pins: [
        {
          id: "execIn",
          name: "exec",
          kind: "exec",
          direction: "in",
          type: { kind: "exec" },
        },
        {
          id: "value",
          name: "value",
          kind: "data",
          direction: "in",
          type: { kind: "string" },
        },
        {
          id: "default",
          name: "Default",
          kind: "exec",
          direction: "out",
          type: { kind: "exec" },
        },
      ],
    };
    const intOut: SerializedPin = {
      id: "out",
      name: "Out",
      kind: "data",
      direction: "out",
      type: { kind: "int" },
    };
    expect(
      filterPaletteForPin([log, switchInt, switchString], intOut, assignable).map(
        (entry) => entry.id,
      ),
    ).toEqual(["flow.switchInt"]);
    expect(
      filterPaletteForPin(
        [log, switchInt, switchString],
        stringOut,
        assignable,
      ).map((entry) => entry.id),
    ).toEqual(["flow.switchString", "debug.log"]);
  });

  it("prefers Make Asset, Make Quaternion, and Make/Break Quaternion", () => {
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType);
    const assetOut: SerializedPin = {
      id: "value",
      name: "Value",
      kind: "data",
      direction: "out",
      type: { kind: "assetRef", assetType: "Audio" },
    };
    const quatOut: SerializedPin = {
      id: "value",
      name: "Value",
      kind: "data",
      direction: "out",
      type: { kind: "quat" },
    };
    const quatIn: SerializedPin = {
      id: "in",
      name: "In",
      kind: "data",
      direction: "in",
      type: { kind: "quat" },
    };
    const makeAsset: PaletteNode = {
      id: "literal.makeAsset",
      title: "Make Asset",
      category: "literal",
      pins: [
        {
          id: "in",
          name: "In",
          kind: "data",
          direction: "in",
          type: { kind: "assetRef", assetType: "" },
        },
        {
          id: "out",
          name: "Out",
          kind: "data",
          direction: "out",
          type: { kind: "assetRef", assetType: "" },
        },
      ],
    };
    const makeQuatLiteral: PaletteNode = {
      id: "literal.makeQuat",
      title: "Make Quaternion",
      category: "literal",
      pins: [quatIn, quatOut],
    };
    const makeQuat: PaletteNode = {
      id: "quat.make",
      title: "Make Quaternion",
      category: "quaternion",
      pins: [quatOut],
    };
    const breakQuat: PaletteNode = {
      id: "quat.break",
      title: "Break Quaternion",
      category: "quaternion",
      pins: [quatIn],
    };
    expect(
      filterPaletteForPin([log, makeAsset], assetOut, assignable).map(
        (entry) => entry.id,
      ),
    ).toEqual(["literal.makeAsset"]);
    expect(
      filterPaletteForPin([log, breakQuat, makeQuatLiteral], quatOut, assignable).map(
        (entry) => entry.id,
      ),
    ).toEqual(["quat.break", "literal.makeQuat"]);
    expect(
      filterPaletteForPin([log, makeQuat, makeQuatLiteral], quatIn, assignable).map(
        (entry) => entry.id,
      ),
    ).toEqual(["quat.make", "literal.makeQuat"]);
  });

  it("prefers an exact Bool pin over a boxed wildcard", () => {
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType);
    const boolOut: SerializedPin = {
      id: "value",
      name: "value",
      kind: "data",
      direction: "out",
      type: { kind: "bool" },
    };
    const boolIn: SerializedPin = {
      id: "condition",
      name: "condition",
      kind: "data",
      direction: "in",
      type: { kind: "bool" },
    };
    const wildcardIn: SerializedPin = {
      id: "message",
      name: "message",
      kind: "data",
      direction: "in",
      type: { kind: "boxedWildcard" },
    };
    const print: PaletteNode = {
      id: "debug.print",
      title: "Print",
      category: "Debug",
      pins: [execIn, wildcardIn],
    };
    const branch: PaletteNode = {
      id: "flow.branch",
      title: "Branch",
      category: "flow",
      pins: [execIn, boolIn],
    };
    expect(
      filterPaletteForPin([print, branch], boolOut, assignable).map(
        (node) => node.id,
      ),
    ).toEqual(["flow.branch", "debug.print"]);
  });

  it("ranks Branch above AND and Print when the source node has Exec and Bool", () => {
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType);
    const boolOut: SerializedPin = {
      id: "value",
      name: "value",
      kind: "data",
      direction: "out",
      type: { kind: "bool" },
    };
    const boolIn: SerializedPin = {
      id: "condition",
      name: "condition",
      kind: "data",
      direction: "in",
      type: { kind: "bool" },
    };
    const wildcardIn: SerializedPin = {
      id: "message",
      name: "message",
      kind: "data",
      direction: "in",
      type: { kind: "boxedWildcard" },
    };
    const sourcePins = [execOut, boolOut];
    const print: PaletteNode = {
      id: "debug.print",
      title: "Print",
      category: "Debug",
      pins: [execIn, wildcardIn],
    };
    const and: PaletteNode = {
      id: "logic.and",
      title: "AND",
      category: "logic",
      pins: [
        {
          id: "a",
          name: "A",
          kind: "data",
          direction: "in",
          type: { kind: "bool" },
        },
        {
          id: "b",
          name: "B",
          kind: "data",
          direction: "in",
          type: { kind: "bool" },
        },
        {
          id: "out",
          name: "Result",
          kind: "data",
          direction: "out",
          type: { kind: "bool" },
        },
      ],
    };
    const branch: PaletteNode = {
      id: "flow.branch",
      title: "Branch",
      category: "flow",
      pins: [
        execIn,
        boolIn,
        {
          id: "true",
          name: "True",
          kind: "exec",
          direction: "out",
          type: { kind: "exec" },
        },
        {
          id: "false",
          name: "False",
          kind: "exec",
          direction: "out",
          type: { kind: "exec" },
        },
      ],
    };
    expect(
      filterPaletteForPin(
        [print, and, branch],
        boolOut,
        assignable,
        sourcePins,
      ).map((node) => node.id),
    ).toEqual(["flow.branch", "logic.and", "debug.print"]);
  });

  it("ranks the Object Class's own members, then inherited Target rows, above Cast to and wildcards", () => {
    const hierarchy = {
      isSubclassOf(child: string, parent: string) {
        if (child === parent) return true;
        if (child === "Hero" && (parent === "Actor" || parent === "Object")) {
          return true;
        }
        if (child === "Actor" && parent === "Object") return true;
        return false;
      },
    };
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType, {
        hierarchy,
      });
    const heroOut: SerializedPin = {
      id: "value",
      name: "Hero",
      kind: "data",
      direction: "out",
      type: { kind: "objectRef", classId: "Hero" },
    };
    const targetHero: SerializedPin = {
      id: "target",
      name: "Target",
      kind: "data",
      direction: "in",
      type: { kind: "objectRef", classId: "Hero" },
    };
    const targetActor: SerializedPin = {
      id: "target",
      name: "Target",
      kind: "data",
      direction: "in",
      type: { kind: "objectRef", classId: "Actor" },
    };
    const objectIn: SerializedPin = {
      id: "object",
      name: "Object",
      kind: "data",
      direction: "in",
      type: { kind: "objectRef", classId: "Object" },
    };
    const asHero: SerializedPin = {
      id: "as",
      name: "As Hero",
      kind: "data",
      direction: "out",
      type: { kind: "objectRef", classId: "Hero" },
    };
    const wildcardIn: SerializedPin = {
      id: "message",
      name: "message",
      kind: "data",
      direction: "in",
      type: { kind: "boxedWildcard" },
    };
    const print: PaletteNode = {
      id: "debug.print",
      title: "Print",
      category: "Debug",
      pins: [execIn, wildcardIn],
    };
    const actorCall: PaletteNode = {
      id: "functions.call:Actor:GetActorLocation",
      nodeType: "functions.call",
      title: "Get Actor Location",
      category: "functions",
      pins: [execIn, targetActor],
      targetPinId: "target",
      defaultData: { classId: "Actor", functionName: "GetActorLocation" },
    };
    const heroCall: PaletteNode = {
      id: "functions.call:Hero:Jump",
      nodeType: "functions.call",
      title: "Jump",
      category: "functions",
      pins: [execIn, targetHero],
      targetPinId: "target",
      defaultData: { classId: "Hero", functionName: "Jump" },
    };
    const heroGet: PaletteNode = {
      id: "variables.get:Hero:Health",
      nodeType: "variables.get",
      title: "Get Health",
      category: "variables",
      pins: [targetHero],
      targetPinId: "target",
      defaultData: { classId: "Hero", variableName: "Health" },
    };
    const castHero: PaletteNode = {
      id: "casting.cast:Hero",
      nodeType: "casting.cast",
      title: "Cast to Hero",
      category: "casting",
      pins: [execIn, objectIn, asHero],
      defaultData: { "default:class": "Hero" },
    };
    expect(
      filterPaletteForPin(
        [print, actorCall, heroCall, heroGet, castHero],
        heroOut,
        assignable,
      ).map((node) => node.id),
    ).toEqual([
      "functions.call:Hero:Jump",
      "variables.get:Hero:Health",
      "functions.call:Actor:GetActorLocation",
      "casting.cast:Hero",
      "debug.print",
    ]);
  });

  describe("rows with a Target", () => {
    const hierarchy = {
      isSubclassOf: (child: string, parent: string) => child === parent || parent === "Object",
    };
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType, { hierarchy });
    const dataPin = (id: string, direction: "in" | "out", type: SerializedPin["type"], extra: Partial<SerializedPin> = {}): SerializedPin =>
      ({ id, name: id, kind: "data", direction, type, ...extra });
    const material = { kind: "assetRef", assetType: "Material" };
    const cableOut = dataPin("out", "out", { kind: "objectRef", classId: "Cable" });
    const materialOut = dataPin("out", "out", material);
    // Set Material on a Cable: the Cable must be wired.
    const setCableMaterial: PaletteNode = {
      id: "variables.set:Cable:Material",
      title: "Set Material",
      category: "variables",
      pins: [execIn, execOut, dataPin("target", "in", { kind: "objectRef", classId: "Cable" }), dataPin("value", "in", material)],
      targetPinId: "target",
    };
    // A member of the graph's own class: its Target reads Self while unwired.
    const setOwnMaterial: PaletteNode = {
      id: "functions.call:Door:Paint",
      title: "Paint",
      category: "functions",
      pins: [execIn, execOut, dataPin("target", "in", { kind: "objectRef", classId: "Door" }, { optional: true, selfWhenUnwired: true }), dataPin("value", "in", material)],
      targetPinId: "target",
    };

    it("lists a row whose Target must be wired only from a pin that connects to that Target", () => {
      const ids = (dragged: SerializedPin) =>
        filterPaletteForPin([setCableMaterial, setOwnMaterial], dragged, assignable).map((node) => node.id);
      expect(ids(materialOut)).toEqual(["functions.call:Door:Paint"]);
      expect(ids(execOut)).toEqual(["functions.call:Door:Paint"]);
      expect(ids(cableOut)).toEqual(["variables.set:Cable:Material"]);
      // An unresolved wildcard names no object, so it never supplies a Target.
      expect(ids(dataPin("out", "out", { kind: "resolvingWildcard" }))).toEqual(["functions.call:Door:Paint"]);
    });

    it("wires a new row to its Target when the drag reaches it, else to the first compatible pin", () => {
      const anyObject = dataPin("other", "in", { kind: "objectRef", classId: "Object" });
      const attach: PaletteNode = { ...setCableMaterial, pins: [anyObject, ...setCableMaterial.pins!] };
      expect(paletteConnectPin(attach, cableOut, assignable)?.id).toBe("target");
      expect(paletteConnectPin(attach, execOut, assignable)?.id).toBe("execIn");
      expect(paletteConnectPin({ ...attach, targetPinId: undefined }, cableOut, assignable)?.id).toBe("other");
    });
  });

  it("gives a dragged input the output named as it is, whatever its unit, among outputs of the type it would take", () => {
    const vec2 = (id: string, name: string, direction: "in" | "out"): SerializedPin => ({ id, name, kind: "data", direction, type: { kind: "vec2" } });
    const elementInput: PaletteNode = {
      id: "input.ui", title: "User Interface Input", category: "ui",
      pins: [vec2("uv", "Element UV", "out"), vec2("size", "Element Size (Pixels)", "out"), vec2("position", "Element Position (Pixels)", "out"),
        { id: "depth", name: "Depth Position", kind: "data", direction: "out", type: { kind: "vec3" } }],
    };
    const from = (name: string) => paletteConnectPin(elementInput, vec2("dragged", name, "in"))?.id;
    expect(from("Position (Pixels)")).toBe("position");
    expect(from("Size (Pixels)")).toBe("size");
    expect(from("UV")).toBe("uv");
    // No name in common: the first pin that fits. Part of a word is no name.
    expect(from("Offset")).toBe("uv");
    expect(from("ion")).toBe("uv");
    const channels: PaletteNode = {
      id: "break.color", title: "Break Color", category: "math",
      pins: ["r", "a"].map((id) => ({ id, name: id.toUpperCase(), kind: "data", direction: "out", type: { kind: "float" } })),
    };
    // Add's operand A asks for a number, not for alpha.
    expect(paletteConnectPin(channels, { id: "a", name: "A", kind: "data", direction: "in", type: { kind: "float" } })?.id).toBe("r");
  });

  it("wires a dragged value to a new row's main input, whichever option or operand shares its name", () => {
    const input = (id: string, name: string, kind: "string" | "float"): SerializedPin => ({ id, name, kind: "data", direction: "in", type: { kind } });
    const value = (name: string, kind: "string" | "float"): SerializedPin => ({ id: "value", name, kind: "data", direction: "out", type: { kind } });
    const print: PaletteNode = { id: "debug.printString", title: "Print String", category: "debug", pins: [input("text", "In String", "string"), input("key", "Key", "string")] };
    const subtract: PaletteNode = { id: "math.subtract", title: "Subtract", category: "math", pins: [input("a", "A", "float"), input("b", "B", "float")] };
    expect(paletteConnectPin(print, value("Key", "string"))?.id).toBe("text");
    expect(paletteConnectPin(subtract, value("B", "float"))?.id).toBe("a");
    expect(paletteConnectPin(subtract, value("Team B", "float"))?.id).toBe("a");
  });

  it("wires a row dragged from an Any input by the value it gives, never past it to a status Bool", () => {
    const dataPin = (id: string, direction: "in" | "out", type: SerializedPin["type"]): SerializedPin =>
      ({ id, name: id, kind: "data", direction, type });
    const getItem: PaletteNode = {
      id: "array.get", title: "Get Array Item", category: "array",
      pins: [dataPin("array", "in", { kind: "array", element: { kind: "resolvingWildcard" } }),
        dataPin("out", "out", { kind: "resolvingWildcard" }), dataPin("success", "out", { kind: "bool" })],
    };
    const assignable: PinCompatibilityRule = (outgoing, incoming) => isAssignable(outgoing.type as PinType, incoming.type as PinType);
    const pick = (pins: SerializedPin[], type: SerializedPin["type"]) =>
      paletteConnectPin({ ...getItem, pins }, dataPin("value", "in", type), assignable)?.id;
    expect(pick(getItem.pins!, { kind: "boxedWildcard" })).toBe("out");
    expect(pick(getItem.pins!, { kind: "float" })).toBe("out");
    expect(pick(getItem.pins!, { kind: "bool" })).toBe("out");
    // A value that fits as it is stays first.
    expect(pick([dataPin("index", "out", { kind: "int" }), ...getItem.pins!], { kind: "boxedWildcard" })).toBe("index");
  });

  describe("rows naming the pins a drag connects to", () => {
    const dataPin = (id: string, direction: "in" | "out", type: SerializedPin["type"]): SerializedPin =>
      ({ id, name: id, kind: "data", direction, type });
    const delegate = { kind: "delegate", inputs: [{ kind: "float" }], outputs: [] };
    // Create Event for a dispatcher: an Object input that takes any object, and its Event output.
    const createFor: PaletteNode = {
      id: "flow.delegate.create:for:Hero:On Hit",
      title: "Create Event for On Hit",
      category: "eventDispatchers",
      pins: [dataPin("object", "in", { kind: "objectRef", classId: "Object" }), dataPin("event", "out", delegate)],
      dragConnectPinIds: ["event"],
    };
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType);
    const heroOut = dataPin("out", "out", { kind: "objectRef", classId: "Hero" });
    const bindEvent = dataPin("event", "in", delegate);

    it("lists the row only for a drag that connects to one of those pins, and wires it there", () => {
      expect(filterPaletteForPin([createFor], heroOut, assignable)).toEqual([]);
      expect(filterPaletteForPin([createFor], bindEvent, assignable).map((node) => node.id)).toEqual([createFor.id]);
      expect(paletteConnectPin(createFor, bindEvent, assignable)?.id).toBe("event");
      expect(paletteConnectPin(createFor, heroOut, assignable)).toBeUndefined();
    });

    it("lets any compatible pin count without them", () => {
      const generic = { ...createFor, dragConnectPinIds: undefined };
      expect(filterPaletteForPin([generic], heroOut, assignable).map((node) => node.id)).toEqual([createFor.id]);
      expect(paletteConnectPin(generic, heroOut, assignable)?.id).toBe("object");
    });
  });

  describe("paletteClassMemberCategory", () => {
    // Hero inherits Actor.
    const hierarchy = {
      isSubclassOf: (child: string, parent: string) =>
        child === parent || parent === "Object" || (child === "Hero" && parent === "Actor"),
    };
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType, { hierarchy });
    const objectPin = (direction: "in" | "out", classId: string): SerializedPin =>
      ({ id: "target", name: "Target", kind: "data", direction, type: { kind: "objectRef", classId } });
    const row = (category: string, targetClass: string, memberOfClassId?: string): PaletteNode => ({
      id: `${category}:${targetClass}:${memberOfClassId ?? "none"}`,
      title: "Row",
      category,
      pins: [objectPin("in", targetClass)],
      targetPinId: "target",
      ...(memberOfClassId ? { memberOfClassId } : {}),
    });
    const heroOut = objectPin("out", "Hero");

    it.each([
      ["a member of the dragged class", row("eventDispatchers", "Hero", "Hero"), "Class Event Dispatchers"],
      ["an inherited engine member", row("functions", "Actor", "Actor"), "Class Functions"],
      ["a row taking any object (Create Event)", row("eventDispatchers", "Object"), undefined],
      ["a member whose Target is typed broader than its owner", row("functions", "Object", "Lamp"), undefined],
      ["an unrelated class's member", row("variables", "Lamp", "Lamp"), undefined],
      ["a non-member category", row("transform", "Actor", "Actor"), undefined],
    ])("labels %s", (_, node, expected) => {
      expect(paletteClassMemberCategory(node, heroOut, assignable)).toBe(expected);
    });

    it("never labels a member for an input-side drag", () => {
      expect(paletteClassMemberCategory(row("variables", "Hero", "Hero"), objectPin("in", "Hero"), assignable)).toBeUndefined();
    });
  });

  describe("Cast to rows with a class relation", () => {
    // Object > ActorComponent > Joystick > TwinJoystick; ActorComponent > Anchor (a sibling of Joystick).
    const parents: Record<string, string> = {
      ActorComponent: "Object",
      Joystick: "ActorComponent",
      TwinJoystick: "Joystick",
      Anchor: "ActorComponent",
    };
    const hierarchy = {
      isSubclassOf(child: string, parent: string) {
        for (let id: string | undefined = child; id; id = parents[id]) if (id === parent) return true;
        return false;
      },
    };
    const assignable: PinCompatibilityRule = (outgoing, incoming) =>
      isAssignable(outgoing.type as PinType, incoming.type as PinType, { hierarchy });
    const related = (a: string, b: string) => hierarchy.isSubclassOf(a, b) || hierarchy.isSubclassOf(b, a);
    const dataPin = (id: string, direction: "in" | "out", type: SerializedPin["type"]): SerializedPin =>
      ({ id, name: id, kind: "data", direction, type });
    const cast = (classId: string): PaletteNode => ({
      id: `casting.cast:${classId}`,
      nodeType: "casting.cast",
      title: `Cast to ${classId}`,
      category: "casting",
      pins: [
        execIn,
        execOut,
        dataPin("object", "in", { kind: "objectRef", classId: "Object" }),
        dataPin("class", "in", { kind: "classRef", classId: "Object" }),
        dataPin("result", "out", { kind: "objectRef", classId }),
      ],
      defaultData: { "default:class": classId },
    });
    const casts = ["Object", "ActorComponent", "Joystick", "TwinJoystick", "Anchor"].map(cast);
    const ids = (dragged: SerializedPin, classesRelated?: (a: string, b: string) => boolean) =>
      filterPaletteForPin(casts, dragged, assignable, undefined, classesRelated)
        .map((node) => node.id)
        .sort();

    it("lists the dragged object's own class, its ancestors and descendants, never a sibling or Object", () => {
      expect(ids(dataPin("out", "out", { kind: "objectRef", classId: "Joystick" }), related)).toEqual([
        "casting.cast:ActorComponent",
        "casting.cast:Joystick",
        "casting.cast:TwinJoystick",
      ]);
    });

    it("relates a dragged class reference the same way", () => {
      expect(ids(dataPin("out", "out", { kind: "classRef", classId: "Anchor" }), related)).toEqual([
        "casting.cast:ActorComponent",
        "casting.cast:Anchor",
      ]);
    });

    it("lists every cast but Cast to Object from a plain Object, including a cast row with no class", () => {
      const unset: PaletteNode = { ...cast("Object"), id: "casting.cast", defaultData: {} };
      const fromObject = filterPaletteForPin([...casts, unset], dataPin("out", "out", { kind: "objectRef", classId: "Object" }), assignable, undefined, related)
        .map((node) => node.id)
        .sort();
      expect(fromObject).toEqual([
        "casting.cast:ActorComponent",
        "casting.cast:Anchor",
        "casting.cast:Joystick",
        "casting.cast:TwinJoystick",
      ]);
    });

    it("keeps an input-side drag to casts whose Result fits the input", () => {
      expect(ids(dataPin("in", "in", { kind: "objectRef", classId: "Joystick" }), related)).toEqual([
        "casting.cast:Joystick",
        "casting.cast:TwinJoystick",
      ]);
    });

    it("lists every cast without a host class relation", () => {
      expect(ids(dataPin("out", "out", { kind: "objectRef", classId: "Joystick" }))).toHaveLength(5);
    });
  });
});

describe("oppositeSideHandleId", () => {
  it("maps a side handle to the facing pin on a spawned node", () => {
    expect(oppositeSideHandleId("right-out")).toBe("left-in");
    expect(oppositeSideHandleId("top-out")).toBe("bottom-in");
    expect(oppositeSideHandleId("left-in")).toBe("right-out");
    expect(oppositeSideHandleId("bottom-in")).toBe("top-out");
  });

  it("ignores pins that are not side handles", () => {
    expect(oppositeSideHandleId("execOut")).toBeUndefined();
  });
});

describe("firstCompatiblePin", () => {
  const sidePins: SerializedPin[] = [
    { id: "top-in", name: "in", kind: "exec", direction: "in", type: { kind: "exec" } },
    { id: "top-out", name: "out", kind: "exec", direction: "out", type: { kind: "exec" } },
    { id: "left-in", name: "in", kind: "exec", direction: "in", type: { kind: "exec" } },
    { id: "right-out", name: "out", kind: "exec", direction: "out", type: { kind: "exec" } },
  ];

  it("prefers the opposite side handle when spawning from a state pin", () => {
    const dragged: SerializedPin = {
      id: "right-out",
      name: "out",
      kind: "exec",
      direction: "out",
      type: { kind: "exec" },
    };
    expect(firstCompatiblePin(sidePins, dragged)?.id).toBe("left-in");
  });

  it("falls back to the first compatible pin for ordinary Blueprint handles", () => {
    expect(firstCompatiblePin([execIn, execOut], execOut)?.id).toBe("execIn");
  });
});

describe("isNearSourcePin", () => {
  it("cancels when the drop is close to the source pin", () => {
    expect(
      isNearSourcePin({ x: 10, y: 10 }, { x: 12, y: 11 }, CONNECT_END_CANCEL_PX),
    ).toBe(true);
    expect(
      isNearSourcePin({ x: 10, y: 10 }, { x: 200, y: 80 }, CONNECT_END_CANCEL_PX),
    ).toBe(false);
  });
});

describe("collectSafeConnectPins", () => {
  const nodes = [
    { id: "source", pins: [execOut, stringOut] },
    { id: "log", pins: [execIn, execOut, stringIn, floatIn] },
  ];

  it("includes the dragged source pin and compatible opposite pins", () => {
    expect(collectSafeConnectPins(nodes, "source", execOut)).toEqual([
      { nodeId: "source", pinId: "execOut" },
      { nodeId: "log", pinId: "execIn" },
    ]);
  });

  it("excludes incompatible pins", () => {
    const refs = collectSafeConnectPins(nodes, "source", stringOut);
    expect(refs).toEqual([
      { nodeId: "source", pinId: "value" },
      { nodeId: "log", pinId: "message" },
    ]);
    expect(refs.some((ref) => ref.pinId === "a")).toBe(false);
    expect(refs.some((ref) => ref.pinId === "execIn")).toBe(false);
  });

  it("uses overlaid display types so a float Element can snap to Print", () => {
    const element = pinWithDisplayType(resolvingElementOut, { kind: "float" });
    const refs = collectSafeConnectPins(
      [
        { id: "foreach", pins: [element] },
        { id: "print", pins: [boxedValueIn] },
        { id: "log", pins: [stringIn] },
      ],
      "foreach",
      element,
      assignable,
    );
    expect(refs).toEqual([
      { nodeId: "foreach", pinId: "element" },
      { nodeId: "print", pinId: "value" },
    ]);
  });
});

describe("shouldOpenAddNodeOnConnectEnd", () => {
  const source = { x: 0, y: 0 };

  it("cancels when the pointer is near the source pin", () => {
    expect(
      shouldOpenAddNodeOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: false,
        pointer: { x: 20, y: 0 },
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(false);
  });

  it("opens Add Node when the pointer is far from every safe pin", () => {
    expect(
      shouldOpenAddNodeOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: false,
        pointer: { x: 200, y: 0 },
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(true);
  });

  it("cancels when the pointer is near a compatible pin even if far from the source", () => {
    expect(
      shouldOpenAddNodeOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: false,
        pointer: { x: 225, y: 0 },
        safePins: [source, { x: 200, y: 0 }],
        zoom: 0.5,
      }),
    ).toBe(false);
  });

  it("opens Add Node when the pointer is near an incompatible pin only", () => {
    expect(
      shouldOpenAddNodeOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: false,
        pointer: { x: 200, y: 0 },
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(true);
  });

  it("cancels when React Flow already snapped to a target handle", () => {
    expect(
      shouldOpenAddNodeOnConnectEnd({
        hasTargetHandle: true,
        pointerOverNode: false,
        pointer: { x: 200, y: 0 },
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(false);
  });

  it("cancels when the pointer is over a node body", () => {
    expect(
      shouldOpenAddNodeOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: true,
        pointer: { x: 200, y: 0 },
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(false);
  });

  it("cancels strictly inside the threshold and opens at the boundary", () => {
    expect(
      shouldOpenAddNodeOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: false,
        pointer: { x: 39, y: 0 },
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(false);
    expect(
      shouldOpenAddNodeOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: false,
        pointer: { x: 40, y: 0 },
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(true);
  });

  it("scales the threshold with zoom, from half at the zoom floor to three times at the ceiling", () => {
    const at = (x: number, zoom: number) =>
      shouldOpenAddNodeOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: false,
        pointer: { x, y: 0 },
        safePins: [source],
        zoom,
      });
    expect(at(19, 0.1)).toBe(false);
    expect(at(20, 0.1)).toBe(true);
    expect(at(79, 1)).toBe(false);
    expect(at(80, 1)).toBe(true);
    expect(at(119, 1.5)).toBe(false);
    expect(at(120, 1.5)).toBe(true);
  });
});

describe("edgeTouchesPin", () => {
  const wired = {
    id: "e:begin:execOut:log:execIn",
    source: "begin",
    target: "log",
    sourceHandle: "execOut",
    targetHandle: "execIn",
  };

  it("matches the source pin and the target pin", () => {
    expect(edgeTouchesPin(wired, "begin", "execOut")).toBe(true);
    expect(edgeTouchesPin(wired, "log", "execIn")).toBe(true);
  });

  it("rejects other nodes or handles", () => {
    expect(edgeTouchesPin(wired, "begin", "execIn")).toBe(false);
    expect(edgeTouchesPin(wired, "other", "execOut")).toBe(false);
  });
});

describe("edgesTouchingNodes", () => {
  const exec = {
    id: "e:begin:execOut:log:execIn",
    source: "begin",
    target: "log",
    sourceHandle: "execOut",
    targetHandle: "execIn",
  };
  const data = {
    id: "e:begin:value:log:message",
    source: "begin",
    target: "log",
    sourceHandle: "value",
    targetHandle: "message",
  };
  const fanOut = {
    id: "e:begin:execOut:print:execIn",
    source: "begin",
    target: "print",
    sourceHandle: "execOut",
    targetHandle: "execIn",
  };
  const neighbor = {
    id: "e:log:execOut:print:execIn",
    source: "log",
    target: "print",
    sourceHandle: "execOut",
    targetHandle: "execIn",
  };

  it("returns every incident edge on a fan-out node", () => {
    expect(
      edgesTouchingNodes([exec, data, fanOut, neighbor], new Set(["begin"])),
    ).toEqual([exec, data, fanOut]);
  });

  it("returns the internal edge between two selected nodes", () => {
    expect(
      edgesTouchingNodes([exec, fanOut], new Set(["begin", "log"])),
    ).toEqual([exec, fanOut]);
  });

  it("keeps a neighbor wire when only one endpoint is selected", () => {
    expect(edgesTouchingNodes([exec, neighbor], new Set(["begin"]))).toEqual([
      exec,
    ]);
  });

  it("returns an empty list for an empty selection", () => {
    expect(edgesTouchingNodes([exec, data, fanOut], new Set())).toEqual([]);
  });
});

describe("shouldBreakPinConnectionsOnConnectEnd", () => {
  const source = { x: 0, y: 0 };
  const far = { x: 200, y: 0 };
  const near = { x: 20, y: 0 };

  it("does not break when React Flow snapped to a target handle", () => {
    expect(
      shouldBreakPinConnectionsOnConnectEnd({
        hasTargetHandle: true,
        pointerOverNode: false,
        pointerOverSourceHandle: false,
        pointer: far,
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(false);
  });

  it("does not break when the pointer is still over the source handle", () => {
    expect(
      shouldBreakPinConnectionsOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: true,
        pointerOverSourceHandle: true,
        pointer: { x: 0, y: 0 },
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(false);
  });

  it("does not break when Add Node should open", () => {
    expect(
      shouldBreakPinConnectionsOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: false,
        pointerOverSourceHandle: false,
        pointer: far,
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(false);
  });

  it("breaks in the source-pin safe zone after leaving the handle", () => {
    expect(
      shouldBreakPinConnectionsOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: false,
        pointerOverSourceHandle: false,
        pointer: near,
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(true);
  });

  it("breaks when the pointer is over a node body but not the source handle", () => {
    expect(
      shouldBreakPinConnectionsOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: true,
        pointerOverSourceHandle: false,
        pointer: far,
        safePins: [source],
        zoom: 0.5,
      }),
    ).toBe(true);
  });

  it("breaks when the pointer is near a compatible pin that did not snap", () => {
    expect(
      shouldBreakPinConnectionsOnConnectEnd({
        hasTargetHandle: false,
        pointerOverNode: false,
        pointerOverSourceHandle: false,
        pointer: { x: 225, y: 0 },
        safePins: [source, { x: 200, y: 0 }],
        zoom: 0.5,
      }),
    ).toBe(true);
  });
});

function mockRect(
  el: Element,
  rect: { left: number; top: number; width: number; height: number },
) {
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      x: rect.left,
      y: rect.top,
      left: rect.left,
      top: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      width: rect.width,
      height: rect.height,
      toJSON() {
        return {};
      },
    }),
  });
}

describe("nodePinLists", () => {
  it("reads __pins from canvas node data", () => {
    expect(
      nodePinLists([
        { id: "a", data: { __pins: [execOut] } },
        { id: "b", data: { message: "no pins" } },
      ]),
    ).toEqual([
      { id: "a", pins: [execOut] },
      { id: "b", pins: undefined },
    ]);
  });
});

describe("screen-space connect helpers", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("returns handle centers for safe pin refs", () => {
    const handle = document.createElement("div");
    handle.className = "react-flow__handle";
    handle.dataset.nodeid = "source";
    handle.dataset.handleid = "execOut";
    mockRect(handle, { left: 10, top: 20, width: 44, height: 44 });
    document.body.append(handle);

    expect(
      screenCentersForSafePins(document, [
        { nodeId: "source", pinId: "execOut" },
      ]),
    ).toEqual([{ x: 32, y: 42 }]);
  });

  it("detects a client point over a graph node body", () => {
    const node = document.createElement("div");
    node.className = "react-flow__node";
    mockRect(node, { left: 100, top: 100, width: 180, height: 80 });
    document.body.append(node);

    expect(isClientPointOverGraphNode({ x: 120, y: 110 }, document)).toBe(true);
    expect(isClientPointOverGraphNode({ x: 10, y: 10 }, document)).toBe(false);
  });

  it("converts a container-relative pointer to client coordinates", () => {
    const pane = document.createElement("div");
    mockRect(pane, { left: 50, top: 80, width: 400, height: 300 });
    expect(containerPointerToClient({ x: 10, y: 20 }, pane)).toEqual({
      x: 60,
      y: 100,
    });
  });

  it("detects a client point over a specific pin handle", () => {
    const handle = document.createElement("div");
    handle.className = "react-flow__handle";
    handle.dataset.nodeid = "source";
    handle.dataset.handleid = "execOut";
    mockRect(handle, { left: 10, top: 20, width: 44, height: 44 });
    document.body.append(handle);

    const other = document.createElement("div");
    other.className = "react-flow__handle";
    other.dataset.nodeid = "log";
    other.dataset.handleid = "execIn";
    mockRect(other, { left: 200, top: 20, width: 44, height: 44 });
    document.body.append(other);

    expect(
      isClientPointOverHandle({ x: 32, y: 42 }, "source", "execOut", document),
    ).toBe(true);
    expect(
      isClientPointOverHandle({ x: 32, y: 42 }, "log", "execIn", document),
    ).toBe(false);
    expect(
      isClientPointOverHandle({ x: 10, y: 10 }, "source", "execOut", document),
    ).toBe(false);
  });
});

describe("connectEndAction", () => {
  const far = {
    hasTargetHandle: false,
    pointerOverNode: false,
    pointerOverSourceHandle: false,
    pointer: { x: 200, y: 0 },
    safePins: [{ x: 0, y: 0 }],
    zoom: 0.5,
  };
  const near = {
    ...far,
    pointer: { x: 20, y: 0 },
  };

  it("opens Add Node on default far connect-end; near drags break wires", () => {
    expect(connectEndAction(far)).toBe("add-node");
    expect(connectEndAction(near)).toBe("break");
    expect(connectEndAction({ ...far, pointer: { x: 30, y: 0 } })).toBe("break");
    expect(connectEndAction({ ...far, pointer: { x: 50, y: 0 } })).toBe("add-node");
  });

  it("breaks wires farther out when zoomed in and nearer when zoomed out", () => {
    expect(connectEndAction({ ...far, pointer: { x: 100, y: 0 }, zoom: 1.5 })).toBe("break");
    expect(connectEndAction({ ...far, pointer: { x: 130, y: 0 }, zoom: 1.5 })).toBe("add-node");
    expect(connectEndAction({ ...far, pointer: { x: 19, y: 0 }, zoom: 0.1 })).toBe("break");
    expect(connectEndAction({ ...far, pointer: { x: 21, y: 0 }, zoom: 0.1 })).toBe("add-node");
  });

  it("opens Add Node from a short drag in add-node mode and never breaks wires", () => {
    expect(connectEndAction(near, "add-node")).toBe("add-node");
    expect(connectEndAction(far, "add-node")).toBe("add-node");
    expect(
      connectEndAction({ ...far, pointerOverNode: true }, "add-node"),
    ).toBe("none");
    expect(
      connectEndAction({ ...far, hasTargetHandle: true }, "add-node"),
    ).toBe("none");
  });

  it("opens Add Node from a far drop in zone-add-node mode; any other release breaks wires, as in the default mode", () => {
    expect(connectEndAction(far, "zone-add-node")).toBe("add-node");
    expect(connectEndAction(near, "zone-add-node")).toBe("break");
    expect(
      connectEndAction({ ...far, pointerOverNode: true }, "zone-add-node"),
    ).toBe("break");
    expect(
      connectEndAction({ ...near, pointerOverSourceHandle: true }, "zone-add-node"),
    ).toBe("none");
    expect(
      connectEndAction({ ...far, hasTargetHandle: true }, "zone-add-node"),
    ).toBe("none");
  });

  it("snap-connects in zone-add-node mode when the pointer is near a compatible pin", () => {
    const overOccupied = {
      ...far,
      pointer: { x: 200, y: 0 },
      snapPins: [{ x: 200, y: 0 }],
    };
    expect(connectEndAction(overOccupied, "zone-add-node")).toBe("connect");
    expect(
      connectEndAction(
        { ...overOccupied, pointerOverNode: true },
        "zone-add-node",
      ),
    ).toBe("connect");
    expect(
      connectEndAction(
        { ...overOccupied, hasTargetHandle: true },
        "zone-add-node",
      ),
    ).toBe("none");
  });

  it("snap-connects in zone-add-node mode beyond the cancel zone, and opens Add Node away from other pins", () => {
    // 90px from a compatible pin on another node: outside the cancel zone, inside the snap radius.
    expect(
      connectEndAction({ ...far, safePins: [{ x: 0, y: 0 }, { x: 290, y: 0 }], snapPins: [{ x: 290, y: 0 }] }, "zone-add-node"),
    ).toBe("connect");
    // 90px from the source pin with no other pin near: Add Node.
    expect(
      connectEndAction({ ...far, pointer: { x: 90, y: 0 }, snapPins: [{ x: 400, y: 0 }] }, "zone-add-node"),
    ).toBe("add-node");
    // Just beyond the snap radius of the other pin: Add Node.
    expect(
      connectEndAction({ ...far, snapPins: [{ x: 297, y: 0 }] }, "zone-add-node"),
    ).toBe("add-node");
  });

  it("scales the snap radius with zoom", () => {
    // 200px from the other pin: beyond the radius at the default zoom, inside it (288px) at the ceiling.
    const decision = { ...far, safePins: [{ x: 0, y: 0 }, { x: 400, y: 0 }], snapPins: [{ x: 400, y: 0 }] };
    expect(connectEndAction(decision, "zone-add-node")).toBe("add-node");
    expect(connectEndAction({ ...decision, zoom: 1.5 }, "zone-add-node")).toBe("connect");
  });
});

describe("nearestSnapConnectPin", () => {
  const source = { nodeId: "walk", pinId: "right-out" };
  const pins = [
    { nodeId: "walk", pinId: "right-out", x: 0, y: 0 },
    { nodeId: "idle", pinId: "left-in", x: 200, y: 0 },
    { nodeId: "run", pinId: "left-in", x: 400, y: 0 },
  ];

  it("returns the closest compatible pin within the snap radius", () => {
    expect(
      nearestSnapConnectPin({ x: 210, y: 8 }, source, pins, 0.5),
    ).toEqual({ nodeId: "idle", pinId: "left-in" });
    expect(
      nearestSnapConnectPin({ x: 200, y: 60 }, source, pins, 0.5),
    ).toEqual({ nodeId: "idle", pinId: "left-in" });
  });

  it("ignores every pin on the dragged node, including the source", () => {
    expect(nearestSnapConnectPin({ x: 0, y: 0 }, source, pins, 0.5)).toBeUndefined();
    expect(
      nearestSnapConnectPin({ x: 0, y: 0 }, source, [
        ...pins,
        { nodeId: "walk", pinId: "left-in", x: 0, y: 0 },
      ], 0.5),
    ).toBeUndefined();
  });

  it("returns undefined when every compatible pin is outside the radius", () => {
    expect(
      nearestSnapConnectPin({ x: 200, y: 96 }, source, pins, 0.5),
    ).toBeUndefined();
    expect(
      nearestSnapConnectPin({ x: 200, y: 96 }, source, pins, 1.5),
    ).toEqual({ nodeId: "idle", pinId: "left-in" });
    expect(
      nearestSnapConnectPin({ x: 200, y: 48 }, source, pins, 0.1),
    ).toBeUndefined();
  });
});

describe("connectEventPointerId", () => {
  it("reads pointerId from a pointer event", () => {
    const event = new MouseEvent("pointerdown");
    Object.defineProperty(event, "pointerId", { value: 7 });
    expect(connectEventPointerId(event)).toBe(7);
  });

  it("reads the changed touch identifier", () => {
    const event = {
      changedTouches: [{ identifier: 3, clientX: 10, clientY: 20 }],
    };
    expect(connectEventPointerId(event)).toBe(3);
  });

  it("falls back to 1 when the event has no pointer identity", () => {
    expect(connectEventPointerId({})).toBe(1);
    expect(connectEventPointerId({ pointerId: 0 })).toBe(1);
  });
});

describe("shouldCancelConnectOnSecondaryPointer", () => {
  const inZone = {
    connectionActive: true,
    dragPointerId: 1,
    eventPointerId: 2,
    inAddNodeZone: true,
  };

  it("cancels when a different pointer arrives in the Add Node zone", () => {
    expect(shouldCancelConnectOnSecondaryPointer(inZone)).toBe(true);
  });

  it("ignores the drag pointer itself", () => {
    expect(
      shouldCancelConnectOnSecondaryPointer({
        ...inZone,
        eventPointerId: 1,
      }),
    ).toBe(false);
  });

  it("ignores a second pointer outside the Add Node zone", () => {
    expect(
      shouldCancelConnectOnSecondaryPointer({
        ...inZone,
        inAddNodeZone: false,
      }),
    ).toBe(false);
  });

  it("ignores a second pointer when no connection drag is active", () => {
    expect(
      shouldCancelConnectOnSecondaryPointer({
        ...inZone,
        connectionActive: false,
      }),
    ).toBe(false);
  });

  it("ignores a second pointer when the drag pointer id is unknown", () => {
    expect(
      shouldCancelConnectOnSecondaryPointer({
        ...inZone,
        dragPointerId: null,
      }),
    ).toBe(false);
  });
});

describe("shouldCancelConnectionOnSecondaryPointer", () => {
  const active = {
    connectionActive: true,
    dragPointerId: 1,
    eventPointerId: 2,
    mode: "add-node" as const,
  };

  it("cancels a second pointer during an add-node connection drag", () => {
    expect(shouldCancelConnectionOnSecondaryPointer(active)).toBe(true);
  });

  it("does not cancel in default mode", () => {
    expect(
      shouldCancelConnectionOnSecondaryPointer({
        ...active,
        mode: "default",
      }),
    ).toBe(false);
  });

  it("ignores the drag pointer itself", () => {
    expect(
      shouldCancelConnectionOnSecondaryPointer({
        ...active,
        eventPointerId: 1,
      }),
    ).toBe(false);
  });

  it("ignores a second pointer when no connection drag is active", () => {
    expect(
      shouldCancelConnectionOnSecondaryPointer({
        ...active,
        connectionActive: false,
      }),
    ).toBe(false);
  });
});

describe("pinAllowsMultipleIncoming", () => {
  it("allows multiple wires into exec pins", () => {
    expect(pinAllowsMultipleIncoming(execIn)).toBe(true);
    expect(pinAllowsMultipleIncoming(execOut)).toBe(true);
  });

  it("rejects multiple wires into data inputs", () => {
    expect(pinAllowsMultipleIncoming(stringIn)).toBe(false);
  });

  it("does not strip when pin metadata is missing", () => {
    expect(pinAllowsMultipleIncoming(undefined)).toBe(true);
  });
});

describe("orientConnectionByPins", () => {
  const pins = new Map<string, SerializedPin>([
    ["get:value", stringOut],
    ["log:message", stringIn],
    ["a:execOut", execOut],
    ["b:execIn", execIn],
  ]);

  function pinFor(nodeId: string, pinId: string): SerializedPin | undefined {
    return pins.get(`${nodeId}:${pinId}`);
  }

  it("leaves an output-to-input connection in place", () => {
    expect(
      orientConnectionByPins(
        {
          source: "get",
          target: "log",
          sourceHandle: "value",
          targetHandle: "message",
        },
        pinFor,
      ),
    ).toEqual({
      source: "get",
      target: "log",
      sourceHandle: "value",
      targetHandle: "message",
    });
  });

  it("swaps an input-first drag so the output pin is the source", () => {
    expect(
      orientConnectionByPins(
        {
          source: "log",
          target: "get",
          sourceHandle: "message",
          targetHandle: "value",
        },
        pinFor,
      ),
    ).toEqual({
      source: "get",
      target: "log",
      sourceHandle: "value",
      targetHandle: "message",
    });
  });

  it("returns null when both pins face the same direction", () => {
    expect(
      orientConnectionByPins(
        {
          source: "log",
          target: "b",
          sourceHandle: "message",
          targetHandle: "execIn",
        },
        pinFor,
      ),
    ).toBeNull();
  });
});

describe("finalizeOrientedConnection", () => {
  const animPins = new Map<string, SerializedPin>([
    [
      "idle:right-out",
      {
        id: "right-out",
        name: "out",
        kind: "exec",
        direction: "out",
        type: { kind: "exec" },
      },
    ],
    [
      "idle:left-in",
      {
        id: "left-in",
        name: "in",
        kind: "exec",
        direction: "in",
        type: { kind: "exec" },
      },
    ],
    [
      "run:left-in",
      {
        id: "left-in",
        name: "in",
        kind: "exec",
        direction: "in",
        type: { kind: "exec" },
      },
    ],
    [
      "run:left-out",
      {
        id: "left-out",
        name: "out",
        kind: "exec",
        direction: "out",
        type: { kind: "exec" },
      },
    ],
    ["get:value", stringOut],
    ["log:message", stringIn],
  ]);

  function pinFor(nodeId: string, pinId: string): SerializedPin | undefined {
    return animPins.get(`${nodeId}:${pinId}`);
  }

  function migrateAnimHandles(connection: {
    source: string;
    target: string;
    sourceHandle: string;
    targetHandle: string;
  }): { source: string; target: string; sourceHandle: string; targetHandle: string } | null {
    const side = (handle: string, direction: "in" | "out") => {
      const token = handle.split("-")[0];
      if (
        token === "top" ||
        token === "right" ||
        token === "bottom" ||
        token === "left"
      ) {
        return `${token}-${direction}`;
      }
      return handle;
    };
    if (connection.source === connection.target) return null;
    return {
      source: connection.source,
      target: connection.target,
      sourceHandle: side(connection.sourceHandle, "out"),
      targetHandle: side(connection.targetHandle, "in"),
    };
  }

  it("keeps an output-to-input connection", () => {
    expect(
      finalizeOrientedConnection(
        {
          source: "idle",
          target: "run",
          sourceHandle: "right-out",
          targetHandle: "left-in",
        },
        pinFor,
      ),
    ).toEqual({
      source: "idle",
      target: "run",
      sourceHandle: "right-out",
      targetHandle: "left-in",
    });
  });

  it("still rejects same-direction pins when there is no host normalizer", () => {
    expect(
      finalizeOrientedConnection(
        {
          source: "idle",
          target: "run",
          sourceHandle: "right-out",
          targetHandle: "left-out",
        },
        pinFor,
      ),
    ).toBeNull();
  });

  it("lets host handle migration rewrite a stacked same-side drop to out→in", () => {
    expect(
      finalizeOrientedConnection(
        {
          source: "idle",
          target: "run",
          sourceHandle: "right-out",
          targetHandle: "left-out",
        },
        pinFor,
        migrateAnimHandles,
      ),
    ).toEqual({
      source: "idle",
      target: "run",
      sourceHandle: "right-out",
      targetHandle: "left-in",
    });
  });

  it("orients an input-first drag before host handle migration", () => {
    expect(
      finalizeOrientedConnection(
        {
          source: "log",
          target: "get",
          sourceHandle: "message",
          targetHandle: "value",
        },
        pinFor,
        migrateAnimHandles,
      ),
    ).toEqual({
      source: "get",
      target: "log",
      sourceHandle: "value",
      targetHandle: "message",
    });
  });
});

describe("edgesAfterConnect", () => {
  const existing = {
    id: "e:root:children:old:parent",
    source: "root",
    target: "old",
    sourceHandle: "children",
    targetHandle: "parent",
  };
  const next = {
    id: "e:sequence:children:old:parent",
    source: "sequence",
    target: "old",
    sourceHandle: "children",
    targetHandle: "parent",
  };
  const unknownPin = () => undefined;

  it("appends a second incoming edge by default", () => {
    const edges = edgesAfterConnect([existing], next, unknownPin);
    expect(edges).toHaveLength(2);
    expect(edges[1]?.source).toBe("sequence");
  });

  it("replaces the existing incoming edge on the same target handle", () => {
    const edges = edgesAfterConnect([existing], next, unknownPin, {
      replaceIncoming: true,
    });
    expect(edges).toEqual([next]);
  });

  const pins = new Map<string, SerializedPin>([
    ["src-a:value", stringOut],
    ["src-b:value", { ...stringOut, id: "value" }],
    ["log:message", stringIn],
    ["log-b:message", { ...stringIn, id: "message" }],
    ["a:execOut", execOut],
    ["b:execOut", { ...execOut, id: "execOut" }],
    ["b:execIn", execIn],
    ["c:execIn", { ...execIn, id: "execIn" }],
  ]);

  function pinFor(nodeId: string, pinId: string): SerializedPin | undefined {
    return pins.get(`${nodeId}:${pinId}`);
  }

  it("keeps exec fan-out from one output to two inputs", () => {
    const existingExec = [
      {
        id: "e:a:execOut:b:execIn",
        source: "a",
        target: "b",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      },
    ];
    const connected = edgesAfterConnect(
      existingExec,
      {
        id: "e:a:execOut:c:execIn",
        source: "a",
        target: "c",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      },
      pinFor,
    );
    expect(connected).toHaveLength(2);
  });

  it("replaces an exec output's wire when the host allows one wire per exec output", () => {
    const existingExec = [
      {
        id: "e:a:execOut:b:execIn",
        source: "a",
        target: "b",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      },
      {
        id: "e:b:execOut:c:execIn",
        source: "b",
        target: "c",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      },
    ];
    const connected = edgesAfterConnect(
      existingExec,
      {
        id: "e:a:execOut:c:execIn",
        source: "a",
        target: "c",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      },
      pinFor,
      { singleExecOutput: true },
    );
    // a's old wire is replaced; c keeps its other incoming wire (fan-in).
    expect(connected.map((edge) => edge.id)).toEqual([
      "e:b:execOut:c:execIn",
      "e:a:execOut:c:execIn",
    ]);
  });

  it("keeps exec fan-in from two outputs onto one input", () => {
    const existingExec = [
      {
        id: "e:a:execOut:c:execIn",
        source: "a",
        target: "c",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      },
    ];
    const connected = edgesAfterConnect(
      existingExec,
      {
        id: "e:b:execOut:c:execIn",
        source: "b",
        target: "c",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      },
      pinFor,
    );
    expect(connected).toHaveLength(2);
  });

  it("replaces an existing data wire on the same input", () => {
    const existingData = [
      {
        id: "e:src-a:value:log:message",
        source: "src-a",
        target: "log",
        sourceHandle: "value",
        targetHandle: "message",
      },
    ];
    const connected = edgesAfterConnect(
      existingData,
      {
        id: "e:src-b:value:log:message",
        source: "src-b",
        target: "log",
        sourceHandle: "value",
        targetHandle: "message",
      },
      pinFor,
    );
    expect(connected).toEqual([
      {
        id: "e:src-b:value:log:message",
        source: "src-b",
        target: "log",
        sourceHandle: "value",
        targetHandle: "message",
      },
    ]);
  });

  it("keeps data fan-out from one output to two inputs", () => {
    const existingData = [
      {
        id: "e:src-a:value:log:message",
        source: "src-a",
        target: "log",
        sourceHandle: "value",
        targetHandle: "message",
      },
    ];
    const connected = edgesAfterConnect(
      existingData,
      {
        id: "e:src-a:value:log-b:message",
        source: "src-a",
        target: "log-b",
        sourceHandle: "value",
        targetHandle: "message",
      },
      pinFor,
    );
    expect(connected).toHaveLength(2);
  });

  it("moves a pose output's wire to the new input: a pose feeds one input", () => {
    const poseOut: SerializedPin = { id: "pose", name: "Pose", kind: "data", direction: "out", type: { kind: "pose" } };
    const poseIn = (id: string): SerializedPin => ({ id, name: id, kind: "data", direction: "in", type: { kind: "pose" } });
    const posePinFor = (nodeId: string, pinId: string) => (nodeId === "walk" ? poseOut : poseIn(pinId));
    const wire = (target: string, targetHandle: string) => ({ id: `walk-${target}`, source: "walk", target, sourceHandle: "pose", targetHandle });
    expect(edgesAfterConnect([wire("blend", "a")], wire("layers", "basePose"), posePinFor)).toEqual([wire("layers", "basePose")]);
  });

  describe("single-link outputs", () => {
    const spineOut: SerializedPin = {
      id: "out",
      name: "Particle",
      kind: "data",
      direction: "out",
      type: { kind: "particle" },
      singleLink: true,
    };
    const spineIn: SerializedPin = {
      id: "particle",
      name: "Particle",
      kind: "data",
      direction: "in",
      type: { kind: "particle" },
    };
    const spinePinFor = (_nodeId: string, pinId: string) =>
      pinId === "out" ? spineOut : pinId === "particle" ? spineIn : undefined;
    const link = (source: string, target: string) => ({
      id: `${source}-${target}`,
      source,
      target,
      sourceHandle: "out",
      targetHandle: "particle",
    });

    it("moves a linked output's wire to the new input", () => {
      const connected = edgesAfterConnect(
        [link("velocity", "color"), link("color", "output")],
        link("velocity", "size"),
        spinePinFor,
      );
      expect(connected).toEqual([
        link("color", "output"),
        link("velocity", "size"),
      ]);
    });

    it("drops the output's and the input's old wires on an input-first connect", () => {
      // Skipping Shape: create → shape → velocity becomes create → velocity.
      const connected = edgesAfterConnect(
        [link("create", "shape"), link("shape", "velocity")],
        {
          id: "e:velocity:particle:create:out",
          source: "velocity",
          target: "create",
          sourceHandle: "particle",
          targetHandle: "out",
        },
        spinePinFor,
      );
      expect(connected).toEqual([
        {
          id: "e:create:out:velocity:particle",
          source: "create",
          target: "velocity",
          sourceHandle: "out",
          targetHandle: "particle",
        },
      ]);
    });
  });

  it("does not strip existing wires when the target pin is unknown", () => {
    const existingUnknown = [
      {
        id: "e:mystery:out:unknown:in",
        source: "mystery",
        target: "unknown",
        sourceHandle: "out",
        targetHandle: "in",
      },
    ];
    const connected = edgesAfterConnect(
      existingUnknown,
      {
        id: "e:other:out:unknown:in",
        source: "other",
        target: "unknown",
        sourceHandle: "out",
        targetHandle: "in",
      },
      pinFor,
    );
    expect(connected).toHaveLength(2);
  });

  it("is a no-op when the same edge id already exists", () => {
    const existingData = [
      {
        id: "e:src-a:value:log:message",
        source: "src-a",
        target: "log",
        sourceHandle: "value",
        targetHandle: "message",
      },
    ];
    const connected = edgesAfterConnect(existingData, existingData[0]!, pinFor);
    expect(connected).toEqual(existingData);
  });

  it("is a no-op when the same topology already exists under a different id", () => {
    const existingAnim = [
      {
        id: "idle-to-run",
        source: "idle",
        target: "run",
        sourceHandle: "right-out",
        targetHandle: "left-in",
      },
    ];
    const connected = edgesAfterConnect(
      existingAnim,
      {
        id: "e:idle:right-out:run:left-in",
        source: "idle",
        target: "run",
        sourceHandle: "right-out",
        targetHandle: "left-in",
      },
      unknownPin,
    );
    expect(connected).toEqual(existingAnim);
  });

  it("updates handles on an existing directed pair instead of adding a second edge", () => {
    const existingAnim = [
      {
        id: "idle-to-run",
        source: "idle",
        target: "run",
        sourceHandle: "right-out",
        targetHandle: "left-in",
      },
    ];
    const connected = edgesAfterConnect(
      existingAnim,
      {
        id: "e:idle:bottom-out:run:top-in",
        source: "idle",
        target: "run",
        sourceHandle: "bottom-out",
        targetHandle: "top-in",
      },
      unknownPin,
      { uniqueDirectedPair: true },
    );
    expect(connected).toEqual([
      {
        id: "idle-to-run",
        source: "idle",
        target: "run",
        sourceHandle: "bottom-out",
        targetHandle: "top-in",
      },
    ]);
  });

  it("orients an input-first connect and keeps one output-to-input wire", () => {
    const connected = edgesAfterConnect(
      [],
      {
        id: "e:log:message:src-a:value",
        source: "log",
        target: "src-a",
        sourceHandle: "message",
        targetHandle: "value",
      },
      pinFor,
    );
    expect(connected).toEqual([
      {
        id: "e:src-a:value:log:message",
        source: "src-a",
        target: "log",
        sourceHandle: "value",
        targetHandle: "message",
      },
    ]);
  });

  it("does not keep a reverse duplicate of an existing output-to-input wire", () => {
    const existingData = [
      {
        id: "e:src-a:value:log:message",
        source: "src-a",
        target: "log",
        sourceHandle: "value",
        targetHandle: "message",
      },
    ];
    const connected = edgesAfterConnect(
      existingData,
      {
        id: "e:log:message:src-a:value",
        source: "log",
        target: "src-a",
        sourceHandle: "message",
        targetHandle: "value",
      },
      pinFor,
    );
    expect(connected).toEqual(existingData);
  });

  it("still allows a second source into the same occupied target when pairs differ", () => {
    const existingAnim = [
      {
        id: "idle-to-run",
        source: "idle",
        target: "run",
        sourceHandle: "right-out",
        targetHandle: "left-in",
      },
    ];
    const connected = edgesAfterConnect(
      existingAnim,
      {
        id: "e:walk:right-out:run:left-in",
        source: "walk",
        target: "run",
        sourceHandle: "right-out",
        targetHandle: "left-in",
      },
      unknownPin,
      { uniqueDirectedPair: true },
    );
    expect(connected).toHaveLength(2);
    expect(connected[1]?.source).toBe("walk");
  });
});

describe("any-kind Reroute pins", () => {
  const wildcard = { kind: "resolvingWildcard" };
  const knotIn: SerializedPin = { id: "in", name: "In", kind: "data", direction: "in", type: wildcard, anyKind: true };
  const knotOut: SerializedPin = { id: "out", name: "Out", kind: "data", direction: "out", type: wildcard, anyKind: true };
  const floatOut: SerializedPin = { id: "f", name: "F", kind: "data", direction: "out", type: { kind: "float" } };
  const floatIn: SerializedPin = { id: "f", name: "F", kind: "data", direction: "in", type: { kind: "float" } };
  const poseOut: SerializedPin = { id: "pose", name: "Pose", kind: "data", direction: "out", type: { kind: "pose" } };
  const strictRule: PinCompatibilityRule = (outgoing, incoming) => outgoing.type.kind === incoming.type.kind;

  it("connect unbound to exec and to any data, never to a Pose, whatever the host rule", () => {
    expect(pinsAreCompatible(execOut, knotIn)).toBe(true);
    expect(pinsAreCompatible(knotOut, execIn)).toBe(true);
    expect(pinsAreCompatible(floatOut, knotIn, strictRule)).toBe(true);
    expect(pinsAreCompatible(knotOut, knotIn, strictRule)).toBe(true);
    expect(pinsAreCompatible(poseOut, knotIn)).toBe(false);
  });

  it("connect as the kind and type a wire bound them to", () => {
    const execBound = pinWithDisplayType(knotOut, { kind: "exec" });
    expect(execBound.kind).toBe("exec");
    expect(pinsAreCompatible(execBound, execIn)).toBe(true);
    expect(pinsAreCompatible(execBound, floatIn)).toBe(false);
    const floatBound = pinWithDisplayType(knotIn, { kind: "float" });
    expect(floatBound.kind).toBe("data");
    expect(pinsAreCompatible(execOut, floatBound)).toBe(false);
    expect(pinsAreCompatible(floatOut, floatBound, strictRule)).toBe(true);
    // A plain wildcard never turns into exec.
    expect(pinWithDisplayType({ ...knotIn, anyKind: undefined }, { kind: "exec" }).kind).toBe("data");
  });

  it("list a Reroute row for a dragged exec pin but not for a dragged Pose", () => {
    const row: PaletteNode = { id: "flow.reroute", title: "Reroute", category: "flow", pins: [knotIn, knotOut] };
    expect(filterPaletteForPin([row], execOut).map((node) => node.id)).toEqual(["flow.reroute"]);
    expect(paletteConnectPin(row, execOut)?.id).toBe("in");
    expect(filterPaletteForPin([row], poseOut)).toEqual([]);
  });

  type Wire = { id: string; source: string; sourceHandle: string; target: string; targetHandle: string };
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string): Wire => ({
    id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle,
  });
  const ids = (edges: Wire[]) => edges.map((edge) => edge.id).sort();

  it("fan exec into a knot input bound to exec, but keep one wire into one bound to data", () => {
    const execPins = (nodeId: string, pinId: string) =>
      nodeId === "knot" ? pinWithDisplayType(pinId === "in" ? knotIn : knotOut, { kind: "exec" }) : pinId === "then" ? execOut : undefined;
    const execEdges = edgesAfterConnect([wire("a", "then", "knot", "in")], wire("b", "then", "knot", "in"), execPins);
    expect(ids(execEdges)).toEqual(["a.then>knot.in", "b.then>knot.in"]);

    const dataPins = (nodeId: string, pinId: string) =>
      nodeId === "knot" ? (pinId === "in" ? knotIn : knotOut) : pinId === "f" ? floatOut : undefined;
    const dataEdges = edgesAfterConnect([wire("a", "f", "knot", "in")], wire("b", "f", "knot", "in"), dataPins);
    expect(ids(dataEdges)).toEqual(["b.f>knot.in"]);
  });

  it("let a knot output carrying exec drive one wire where exec outputs do", () => {
    const pins = (nodeId: string, pinId: string) =>
      nodeId === "knot" ? (pinId === "in" ? knotIn : knotOut) : pinId === "execIn" ? execIn : undefined;
    const existing = [wire("knot", "out", "x", "execIn")];
    const next = wire("knot", "out", "y", "execIn");
    expect(ids(edgesAfterConnect(existing, next, pins, { singleExecOutput: true }))).toEqual(["knot.out>y.execIn"]);
    expect(ids(edgesAfterConnect(existing, next, pins))).toEqual(["knot.out>x.execIn", "knot.out>y.execIn"]);
    expect(replacesExecOutputWire(existing, { source: "knot", sourceHandle: "out", target: "y", targetHandle: "execIn" }, pins)).toBe(true);
  });
});

describe("any-kind Reroute chains held to one kind", () => {
  const wildcard = { kind: "resolvingWildcard" };
  const knotPins: SerializedPin[] = [
    { id: "in", name: "In", kind: "data", direction: "in", type: wildcard, anyKind: true },
    { id: "out", name: "Out", kind: "data", direction: "out", type: wildcard, anyKind: true },
  ];
  const pinsOf: Record<string, SerializedPin[]> = {
    a: [execOut, { id: "f", name: "F", kind: "data", direction: "out", type: { kind: "float" } }],
    y: [{ id: "y", name: "Y", kind: "data", direction: "in", type: wildcard }],
    x: [execIn, { id: "fIn", name: "F", kind: "data", direction: "in", type: { kind: "float" } }],
    k1: knotPins,
    k2: knotPins,
  };
  type Wire = { source: string; sourceHandle: string; target: string; targetHandle: string };
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string): Wire => ({ source, sourceHandle, target, targetHandle });
  /** Whether `from` → `to` connects on the graph `edges` make, judged by display types as the canvas does. */
  function connects(edges: Wire[], from: [string, string], to: [string, string]): boolean {
    const nodes = Object.entries(pinsOf).map(([id, pins]) => ({ id, data: { __pins: pins } }));
    const display = displayPinTypesForGraph(nodes, edges);
    const pin = ([nodeId, pinId]: [string, string]) =>
      pinWithDisplayType(pinsOf[nodeId]!.find((entry) => entry.id === pinId)!, display.get(pinTypeKey(nodeId, pinId)));
    return pinsAreCompatible(pin(from), pin(to));
  }

  it("refuse exec into a knot already feeding a data-only pin, and keep taking data", () => {
    const edges = [wire("k1", "out", "y", "y")];
    expect(connects(edges, ["a", "execOut"], ["k1", "in"])).toBe(false);
    expect(connects(edges, ["a", "f"], ["k1", "in"])).toBe(true);
    expect(connects([], ["a", "execOut"], ["k1", "in"])).toBe(true);
  });

  it("refuse exec at either end of a two-knot chain held to data", () => {
    const edges = [wire("k1", "out", "k2", "in"), wire("k2", "out", "y", "y")];
    expect(connects(edges, ["a", "execOut"], ["k1", "in"])).toBe(false);
    const fedFromData = [wire("a", "f", "k1", "in"), wire("k1", "out", "k2", "in")];
    expect(connects(fedFromData, ["k2", "out"], ["x", "execIn"])).toBe(false);
  });

  it("refuse data out of a chain already carrying exec", () => {
    const edges = [wire("a", "execOut", "k1", "in"), wire("k1", "out", "k2", "in")];
    expect(connects(edges, ["k2", "out"], ["x", "fIn"])).toBe(false);
    expect(connects(edges, ["k2", "out"], ["x", "execIn"])).toBe(true);
  });
});

describe("filterPaletteForPin row weights", () => {
  // A Material-like rule: every numeric pin, generic or sized, connects to every other.
  const numericKinds = ["float", "vec2", "generic"];
  const numeric: PinCompatibilityRule = (outgoing, incoming) =>
    numericKinds.includes(outgoing.type.kind) && numericKinds.includes(incoming.type.kind);
  const pin = (id: string, direction: "in" | "out", kind: string): SerializedPin =>
    ({ id, name: id, kind: "data", direction, type: { kind } });
  const row = (id: string, kind: string, weight?: number): PaletteNode => ({
    id,
    title: id,
    category: "Math",
    pins: [pin("a", "in", kind), pin("out", "out", kind)],
    ...(weight === undefined ? {} : { weight }),
  });
  const floatOut = pin("value", "out", "float");
  const ranked = (rows: PaletteNode[]) => filterPaletteForPin(rows, floatOut, numeric).map((node) => node.id);

  it("ranks heavier rows above exact-type rows, and the exact type first among equal weights", () => {
    const rows = [
      row("rounded", "float", 0),
      row("perlin", "float", 6),
      row("multiply", "generic", 9),
      row("clamp", "generic", 7),
      row("combine", "float", 7),
    ];
    expect(ranked(rows)).toEqual(["multiply", "combine", "clamp", "perlin", "rounded"]);
  });

  it("keeps type match quality, then catalog order, for rows without a weight", () => {
    const rows = [row("rounded", "float"), row("perlin", "float"), row("multiply", "generic"), row("clamp", "generic"), row("combine", "float")];
    expect(ranked(rows)).toEqual(["rounded", "perlin", "combine", "multiply", "clamp"]);
  });
});
