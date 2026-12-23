import {
  PARTICLE_BASIC_BINDINGS_MAX,
  PARTICLE_BASIC_BINDING_TARGETS,
  PARTICLE_BASIC_BINDING_TARGET_IDS,
  type ParticleBasicBinding,
  type ParticleBasicBindingTarget,
} from "@haptic/assets";
import { EntryListEditor, PropertyGrid, type PropertyRow } from "@haptic/editor-kit";
import { normalizeParticleParameterName, uniqueParticleParameterName } from "@haptic/particle-graph";
import { particleParameterValueRow } from "../lib/particle-parameter-rows";

/** `name`, or a free name like it when one of `bindings` has it. */
function uniqueName(bindings: readonly ParticleBasicBinding[], name: string): string {
  return uniqueParticleParameterName(bindings.map((binding) => ({ id: binding.target, name: binding.parameterName })), name);
}

/**
 * Basic emitter **Parameters**: each row binds one fixed target to a parameter name, with the
 * default the emitter uses when nothing sets it. One binding per target.
 */
export function ParticleBasicBindingsEditor({
  bindings,
  onChange,
}: {
  bindings: readonly ParticleBasicBinding[];
  onChange: (bindings: ParticleBasicBinding[]) => void;
}) {
  const used = new Set(bindings.map((binding) => binding.target));
  /** `name` for a binding of `target`: a free one when another binding gives it another type, which would drop this one. */
  const nameFor = (binding: ParticleBasicBinding, target: ParticleBasicBindingTarget, name: string): string => {
    const others = bindings.filter((entry) => entry.target !== binding.target);
    const type = PARTICLE_BASIC_BINDING_TARGETS[target].type;
    const conflicts = others.some((entry) => entry.parameterName === name && PARTICLE_BASIC_BINDING_TARGETS[entry.target].type !== type);
    return conflicts ? uniqueName(others, name) : name;
  };
  const rows = (binding: ParticleBasicBinding, update: (value: ParticleBasicBinding) => void): PropertyRow[] => {
    const spec = PARTICLE_BASIC_BINDING_TARGETS[binding.target];
    return [
      {
        id: `binding-${binding.target}-target`,
        kind: "enum",
        label: "Target",
        value: binding.target,
        options: PARTICLE_BASIC_BINDING_TARGET_IDS.map((target) => ({
          value: target,
          label: PARTICLE_BASIC_BINDING_TARGETS[target].label,
          disabled: target !== binding.target && used.has(target),
        })),
        onChange: (value) => {
          const target = value as ParticleBasicBindingTarget;
          const next = PARTICLE_BASIC_BINDING_TARGETS[target];
          update({ ...binding, target, parameterName: nameFor(binding, target, binding.parameterName),
            defaultValue: next.type === spec.type ? binding.defaultValue : [...next.defaultValue] });
        },
      },
      {
        id: `binding-${binding.target}-name`,
        kind: "text",
        label: "Parameter Name",
        value: binding.parameterName,
        onChange: () => undefined,
        onCommit: (text) => {
          const name = normalizeParticleParameterName(text);
          if (name) update({ ...binding, parameterName: nameFor(binding, binding.target, name) });
        },
      },
      particleParameterValueRow({
        id: `binding-${binding.target}-default`,
        label: "Default",
        type: spec.type,
        value: binding.defaultValue,
        defaultValue: spec.defaultValue,
        onChange: (defaultValue) => update({ ...binding, defaultValue }),
      }),
    ];
  };
  return (
    <EntryListEditor<ParticleBasicBinding>
      items={bindings}
      getItemKey={(binding) => binding.target}
      onChange={onChange}
      onCreate={() => {
        const target = PARTICLE_BASIC_BINDING_TARGET_IDS.find((entry) => !used.has(entry)) ?? "spawn.rateScale";
        return { target, parameterName: uniqueName(bindings, "Intensity"),
          defaultValue: [...PARTICLE_BASIC_BINDING_TARGETS[target].defaultValue] };
      }}
      maxItems={Math.min(PARTICLE_BASIC_BINDINGS_MAX, PARTICLE_BASIC_BINDING_TARGET_IDS.length)}
      addLabel="Add Binding"
      countNoun={{ one: "binding", other: "bindings" }}
      renderItem={({ item, onChange: update }) => <PropertyGrid density="compact" rows={rows(item, update)} />}
      data-testid="particle-emitter-bindings"
    />
  );
}
