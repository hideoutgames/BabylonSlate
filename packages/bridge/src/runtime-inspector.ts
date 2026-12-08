import type { MaterialParameterValue, SerializedTransform } from "@haptic/core";

/** GUIDs locate candidates; lifetime tokens and scene identity authorize the exact object. */
export type RuntimeObjectIdentity = {
  sceneInstanceId: string;
  actorGuid: string;
  actorToken: number;
  componentGuid?: string;
  componentToken?: number;
};
/** A string key equal for two identities exactly when every field is equal. */
export const runtimeIdentityKey = (identity: RuntimeObjectIdentity): string => JSON.stringify([
  identity.sceneInstanceId, identity.actorGuid, identity.actorToken, identity.componentGuid ?? null, identity.componentToken ?? null,
]);
/** The type id of a Scene Layer element's Visibility: one of the core `OVERLAY_VISIBILITY_STATES` strings. */
export const RUNTIME_VISIBILITY_TYPE_ID = "overlayVisibility";
export type RuntimeInspectorValue = null | boolean | number | string | RuntimeInspectorValue[] | { [key: string]: RuntimeInspectorValue };
export type RuntimePropertyCapability = "live" | "rebuild" | "readOnly" | "restart";
export type RuntimePropertyDescriptor = {
  key: string; name: string; typeId: string; typeClassId?: string;
  container?: "single" | "array" | "map";
  capability: RuntimePropertyCapability; reason?: string;
  value: RuntimeInspectorValue;
};
export type RuntimeIdentityRow = {
  identity: RuntimeObjectIdentity; classId: string; name: string;
  renderSlotId?: number;
  kind: "actor" | "component"; parent: RuntimeObjectIdentity | null;
};
export type RuntimeIdentityCursor = { revision: number; actorIndex: number; componentIndex: number };
export type RuntimeInspectorAction =
  | { kind: "resolvePick"; actorGuid: string; slotId: number }
  | { kind: "identities"; knownRevision?: number; cursor?: RuntimeIdentityCursor }
  | { kind: "selection"; target: RuntimeObjectIdentity; offset?: number }
  | { kind: "value"; target: RuntimeObjectIdentity; property: string; offset?: number }
  | { kind: "setProperty"; target: RuntimeObjectIdentity; sequence: number; property: string; value: RuntimeInspectorValue }
  | { kind: "setTransform"; target: RuntimeObjectIdentity; sequence: number; transform: SerializedTransform; space?: "local" | "world" }
  | { kind: "setMaterialParameter"; target: RuntimeObjectIdentity; sequence: number; materialGuid: string; parameter: string; value: MaterialParameterValue };
export type RuntimeInspectorRequest = { sessionGeneration: number; requestId: number; action: RuntimeInspectorAction };
export type RuntimeInspectorPayload =
  | { kind: "identity"; row: RuntimeIdentityRow }
  | { kind: "identities"; rows: RuntimeIdentityRow[]; unchanged: boolean; nextCursor?: RuntimeIdentityCursor }
  | { kind: "selection"; target: RuntimeObjectIdentity; classId: string; transform: SerializedTransform; worldTransform?: SerializedTransform; renderSlotId?: number; materialGuid?: string | null; transformCapability: RuntimePropertyCapability; transformReason?: string;
      properties: RuntimePropertyDescriptor[]; nextOffset?: number }
  | { kind: "value"; property: string; value: RuntimeInspectorValue; nextOffset?: number }
  | { kind: "mutation"; target: RuntimeObjectIdentity; sequence: number; effectiveValue: RuntimeInspectorValue };
export type RuntimeInspectorResult = {
  sessionGeneration: number; requestId: number; success: boolean; reason?: string;
  tickIndex: number; frameId: number; commandRevision: number; identityRevision: number;
  /** True when a value/page exceeds a transport bound; never means a partial write. */
  truncated?: boolean; payload?: RuntimeInspectorPayload;
};
