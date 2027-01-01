import { setOwnValue, type Guid } from "@haptic/core";

export type PinDefault = unknown;

export interface InterfaceMethodDef {
  name: string;
  /** Output pin defaults returned when the target has no handler. */
  outputs: Record<string, PinDefault>;
}

export interface ScriptInterfaceDef {
  guid: Guid;
  name: string;
  methods: InterfaceMethodDef[];
}

/** Runs an implementation: its outputs, or their wait. */
export type InterfaceHandler = (
  args: Record<string, unknown>,
) => Record<string, unknown> | PromiseLike<Record<string, unknown>>;

export interface InterfaceDispatchTarget {
  guid: Guid;
  classId: string;
  /** Interface guids this instance's class declares. */
  implementedInterfaces: readonly string[];
  /** Optional per-instance handlers keyed by `interfaceGuid:methodName`. */
  interfaceHandlers?: ReadonlyMap<string, InterfaceHandler> | null;
}

/** Deep copy of pin defaults, so no caller shares (or edits) a registered value. */
function copyPinDefaults(outputs: Record<string, PinDefault>): Record<string, PinDefault> {
  const copy: Record<string, PinDefault> = {};
  for (const [name, value] of Object.entries(outputs)) {
    setOwnValue(copy, name, value !== null && typeof value === "object" ? structuredClone(value) : value);
  }
  return copy;
}

export class InterfaceRegistry {
  private readonly interfaces = new Map<string, ScriptInterfaceDef>();

  register(def: ScriptInterfaceDef): void {
    this.interfaces.set(def.guid, {
      ...def,
      methods: def.methods.map((m) => ({
        ...m,
        outputs: copyPinDefaults(m.outputs),
      })),
    });
  }

  get(guid: string): ScriptInterfaceDef | undefined {
    return this.interfaces.get(guid);
  }
}

function handlerKey(interfaceGuid: string, method: string): string {
  return `${interfaceGuid}:${method}`;
}

/**
 * Dispatch an interface call. Missing implementations return pin defaults
 * (no-op) so interface functions are callable on every Object/Actor. An
 * implementation that waits gives a wait of its outputs.
 */
export function dispatchInterface(
  registry: InterfaceRegistry,
  target: InterfaceDispatchTarget,
  interfaceGuid: string,
  method: string,
  args: Record<string, unknown> = {},
): Record<string, unknown> | PromiseLike<Record<string, unknown>> {
  const def = registry.get(interfaceGuid);
  const methodDef = def?.methods.find((m) => m.name === method);
  const defaults = methodDef ? copyPinDefaults(methodDef.outputs) : {};

  if (!target.implementedInterfaces.includes(interfaceGuid)) {
    return defaults;
  }

  const handler = target.interfaceHandlers?.get(
    handlerKey(interfaceGuid, method),
  );
  if (!handler) {
    return defaults;
  }
  const outputs = handler(args);
  return typeof outputs.then === "function"
    ? (outputs as PromiseLike<Record<string, unknown>>).then((late) => ({ ...defaults, ...late }))
    : { ...defaults, ...outputs };
}

export { handlerKey as interfaceHandlerKey };
