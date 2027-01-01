import type { MaterialGraphNode } from "./document";
import { STATIC_SWITCH_PARAMETER_TYPE } from "./static-switch";
import type { MaterialDiagnostic } from "./validate";

/** The nodes with a parameter name: those a script or an Instance sets while the game runs, and Static Switch Parameter, which only an Instance does. */
export function isMaterialParameterNode(type: string): boolean {
  return (
    type === STATIC_SWITCH_PARAMETER_TYPE ||
    type === "param.float" ||
    type === "param.vec2" ||
    type === "param.vec3" ||
    type === "param.vec4" ||
    type === "param.color" ||
    isMaterialTextureParameter(type)
  );
}

/** A Texture Parameter or a Cube Texture Parameter. */
export function isMaterialTextureParameter(type: string): boolean {
  return type === "param.texture" || type === "param.textureCube";
}

/** The kind of value a parameter node holds, as an Instance and a script give it: a Texture for both texture parameters. */
export function materialParameterKind(type: string): string | null {
  if (!isMaterialParameterNode(type)) return null;
  return isMaterialTextureParameter(type) ? "texture" : type.slice("param.".length);
}

/**
 * Whether a Float or Color parameter is marked Per Instance (`properties.perInstance`): each mesh drawn with the
 * Material can carry its own value, read from an instanced attribute, so actors that vary it still draw together.
 */
export function isPerInstanceParameter(type: string, properties: Readonly<Record<string, unknown>>): boolean {
  return (type === "param.float" || type === "param.color") && properties.perInstance === true;
}

export function materialParameterName(node: Pick<MaterialGraphNode, "properties">): string {
  return typeof node.properties.name === "string"
    ? node.properties.name.trim()
    : "";
}

/** Names share one namespace across every parameter type. */
export function validateMaterialParameterNames(
  graph: { nodes: readonly MaterialGraphNode[] },
): MaterialDiagnostic[] {
  const parameters = graph.nodes.filter((node) =>
    isMaterialParameterNode(node.type),
  );
  const counts = new Map<string, number>();
  for (const node of parameters) {
    const name = materialParameterName(node);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return parameters.flatMap((node): MaterialDiagnostic[] => {
    const name = materialParameterName(node);
    if (!name) {
      return [{
        code: "material.parameter.missingName",
        message: "A Parameter has no name. Name it in the Inspector.",
        severity: "error",
        nodeId: node.id,
      }];
    }
    if ((counts.get(name) ?? 0) > 1) {
      return [{
        code: "material.parameter.duplicateName",
        message: `Parameter name "${name}" is already used. Choose a unique name.`,
        severity: "error",
        nodeId: node.id,
      }];
    }
    return [];
  });
}
