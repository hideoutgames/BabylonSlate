import { normalizeParticleParameterValues, type ParticleSystemParameter } from "@haptic/assets";
import type { SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { jsonEqual } from "./component-overrides";
import { rowId, type ComponentPropertyUpdate } from "./component-property-row-helpers";
import { particleParameterValueRow } from "./particle-parameter-rows";

/**
 * Particle component **Parameters**: one row per parameter its Particle System declares, showing
 * this component's override or, without one, the value it follows: its Class's (`template`), else the
 * System's default. Editing a value overrides it (`parameterOverrides`); Reset goes back to following. Overrides
 * for names the System no longer declares are kept, so switching the System back restores them.
 */
export function particleParameterOverrideRows(
  actorId: string,
  component: SerializedComponent,
  parameters: readonly ParticleSystemParameter[],
  update: ComponentPropertyUpdate,
  template?: SerializedComponent,
): PropertyRow[] {
  const overrides = normalizeParticleParameterValues(component.properties.parameterOverrides);
  const shared = normalizeParticleParameterValues(template?.properties.parameterOverrides);
  // Overrides as the Class has them are stored as the Class stores them, so later Class changes still reach them.
  const write = (next: Record<string, number[]>) =>
    update("parameterOverrides", template && jsonEqual(next, shared) ? template.properties.parameterOverrides : next);
  return parameters.map((parameter) => {
    const followed = shared[parameter.name];
    const row = particleParameterValueRow({
      id: rowId(actorId, component.id, `parameter-${parameter.name}`),
      label: parameter.name,
      type: parameter.type,
      value: overrides[parameter.name] ?? parameter.defaultValue,
      defaultValue: followed ?? parameter.defaultValue,
      onChange: (value) => {
        const next = { ...overrides, [parameter.name]: value };
        // Back at the default the Class leaves in place, it is no override.
        if (template && !(parameter.name in shared) && jsonEqual(value, parameter.defaultValue)) delete next[parameter.name];
        write(next);
      },
    });
    return {
      ...row,
      inherits: true,
      overridden: !jsonEqual(overrides[parameter.name], followed),
      onReset: () => {
        const next = { ...overrides };
        if (followed) next[parameter.name] = [...followed];
        else delete next[parameter.name];
        write(next);
      },
    };
  });
}
