import type { ExtensionField } from "./extension-fields";

/** A data pin type a graph type adds beside the primitives; wires join only pins of one type. */
export interface ExtensionGraphPinType {
  id: string;
  displayName: string;
  /** `#rgb` or `#rrggbb`. */
  color: string;
}

export interface ExtensionGraphExecPin {
  id: string;
  name: string;
}

export interface ExtensionGraphDataPin {
  id: string;
  name: string;
  /** An EXTENSION_NODE_PIN_TYPES name, "asset", or a pin type id of this graph type. */
  type: string;
  /** Header types an `asset` pin accepts. */
  assetTypes?: string[];
  /** Primitive inputs only: the literal used while the pin is not wired. */
  default?: string | number | boolean;
}

/** A node of an extension graph type; its game function is the library export `call`. */
export interface ExtensionGraphNodeContribution {
  id: string;
  displayName: string;
  category: string;
  description?: string;
  keywords: string[];
  /** Header colour, `#rgb` or `#rrggbb`. */
  color?: string;
  iconKey?: string;
  /** Add Node search weight, 0..9. */
  weight: number;
  /** A run starts here; a graph holds at most one node of each entry type. */
  entry: boolean;
  /** No exec pins; evaluated where its outputs are read. */
  pure: boolean;
  /** Drawn as waiting; every exec call is awaited either way. */
  latent: boolean;
  /** The game library export it calls; optional only when `entry`. */
  call?: string;
  /** Default `[{ id: "then", name: "" }]`; `[]` ends the run. */
  execOutputs: ExtensionGraphExecPin[];
  /** One exec output per item of a struct list field of this node. */
  dynamicExecOutputs?: { field: string };
  inputs: ExtensionGraphDataPin[];
  outputs: ExtensionGraphDataPin[];
  fields: ExtensionField[];
  /** Field whose value is the node's title. */
  titleField?: string;
  /** Id of a node body the extension registers with `api.ui.registerNodeBody`. */
  body?: string;
}

/** A graph type an extension declares in `contributes.graphTypes`. */
export interface ExtensionGraphTypeContribution {
  id: string;
  displayName: string;
  pinTypes: ExtensionGraphPinType[];
  nodes: ExtensionGraphNodeContribution[];
}

/** Validates `contributes.graphTypes`. */
export function normalizeExtensionGraphTypes(value: unknown): ExtensionGraphTypeContribution[] | undefined {
  // WP C implements.
  void value;
  return undefined;
}
