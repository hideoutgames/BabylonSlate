import { useMemo, type ReactNode } from "react";
import type { SerializedGraph } from "@haptic/core";
import { ClassMaterialsContext } from "../context/class-materials-context";
import { ClassParticleSystemsContext } from "../context/class-particle-systems-context";
import { meshMaterialGuidsOf } from "../lib/use-material-parameter-names";
import { particleSystemGuidsOf } from "../lib/use-particle-system-parameters";

/**
 * The Particle Systems and Materials of a Class's own and inherited components, for the Name pins of its graph nodes:
 * around the graph canvas and around the Inspector.
 */
export function ClassEffectSources({ graph, parentClass, parentOf, otherClassGraphs, children }: {
  graph: SerializedGraph | null | undefined;
  parentClass: string | null | undefined;
  parentOf: (classId: string) => string | null | undefined;
  otherClassGraphs: Readonly<Record<string, SerializedGraph>>;
  children: ReactNode;
}) {
  const own = graph?.components;
  const components = useMemo(() => {
    const all = [...(own ?? [])];
    const seen = new Set<string>();
    for (let ancestor = parentClass; ancestor && !seen.has(ancestor); ancestor = parentOf(ancestor)) {
      seen.add(ancestor);
      all.push(...(otherClassGraphs[ancestor]?.components ?? []));
    }
    return all;
  }, [otherClassGraphs, own, parentClass, parentOf]);
  const particleSystems = useMemo(() => particleSystemGuidsOf({ components }), [components]);
  const materials = useMemo(() => meshMaterialGuidsOf({ components }), [components]);
  return (
    <ClassParticleSystemsContext.Provider value={particleSystems}>
      <ClassMaterialsContext.Provider value={materials}>{children}</ClassMaterialsContext.Provider>
    </ClassParticleSystemsContext.Provider>
  );
}
