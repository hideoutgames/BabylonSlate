import { useCallback, useMemo, useState, type RefObject } from "react";
import { CatalogMenu, useDocumentation, type DocumentationNodeGraph, type DocumentationTarget } from "@haptic/editor-kit";
import { Checkbox } from "@haptic/ui/components/checkbox";
import { cn } from "@haptic/ui/lib/utils";
import type { PaletteNode, SerializedPin } from "./graph-types";
import {
  filterPaletteForPin,
  paletteClassMemberCategory,
  type ClassRelationRule,
  type PinCompatibilityRule,
} from "./graph-connect";
import { headerContrastColor, nodeKind, nodeRoleClass, nodeVisualRole, type NodeKindInput } from "./node-theme";
import { NodeKindIcon } from "./node-icons";
import { searchPaletteNodes } from "./node-palette-search";

export interface NodePaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  paletteNodes?: PaletteNode[];
  /**
   * The node reference the rows belong to: a row without a `description` of its own shows its node page's
   * summary (and search matches it), and each row opens its page from its context menu or the Open Documentation
   * gesture.
   */
  documentationGraph?: DocumentationNodeGraph;
  onAddNode: (node: PaletteNode) => void;
  /** When set, only nodes with a compatible opposite pin are listed. */
  filterPin?: SerializedPin | null;
  /** Pins on the node the dragged pin belongs to (sibling overlap ranking). */
  sourcePins?: SerializedPin[];
  /** Host connection rule (material numeric conversion). Defaults to exact kinds. */
  pinCompatibility?: PinCompatibilityRule;
  /**
   * Host class hierarchy: with a dragged object or class reference under
   * Context Sensitive, a Cast To row is listed only for a related class.
   */
  classesRelated?: ClassRelationRule;
  /** Reorders the pin-compatible rows (Add Node history); search keeps it within a tier. */
  rankPinSuggestions?: (suggested: PaletteNode[]) => PaletteNode[];
  /**
   * Viewport point the menu opens from (pointer, double tap, or under the Add
   * Node button). Without one the menu is centered.
   */
  anchor?: { x: number; y: number } | null;
  /** `panel` fills `container` (the graph area beside its tool column) and ignores `anchor`. */
  presentation?: "popup" | "panel";
  container?: RefObject<HTMLElement | null>;
}

function paletteVisualInput(node: PaletteNode): NodeKindInput {
  const data = node.defaultData;
  return {
    nodeType: node.nodeType ?? node.id,
    title: node.title,
    category: node.category,
    pure: node.pure,
    material: data?.__material === true,
    latent: node.latent,
    particleRole: typeof data?.__particleRole === "string" ? data.__particleRole : undefined,
    btKind: typeof data?.kind === "string" ? data.kind : undefined,
    reroute: data?.__reroute === true,
  };
}

/** The row's kind icon in a chip of the node's header colour, so the list matches the canvas. */
function NodeKindChip({ node }: { node: PaletteNode }) {
  const input = paletteVisualInput(node);
  const headerColor = node.headerColor || undefined;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-sm text-node-title",
        headerColor ? undefined : nodeRoleClass(nodeVisualRole(input)),
      )}
      style={headerColor ? { backgroundColor: headerColor, color: headerContrastColor(headerColor) } : undefined}
      data-header-color={headerColor ? "" : undefined}
    >
      <NodeKindIcon kind={nodeKind(input)} className="size-3" decorative />
    </span>
  );
}

/** The id a row's node page is filed under: Behaviour Tree rows are class ids, other rows name their node type. */
function paletteDocsNodeId(node: PaletteNode, graph: DocumentationNodeGraph): string {
  return graph === "behaviour-tree" ? node.id : node.nodeType ?? node.id;
}

/**
 * Unreal-style Add Node menu: a pointer-anchored popup with search, a
 * collapsible category tree, and Context Sensitive filtering. With a dragged
 * pin the list is pin-compatible rows, and a row whose Target must be wired
 * only when the drag reaches that Target (`targetPinId`); without one it hides
 * `outOfContext` rows (members reached only through a Target on another object).
 * From a dragged pin, rows of its own type read `Class Variables` / `Class Functions`.
 */
export function NodePalette({
  open,
  onOpenChange,
  paletteNodes: hostPaletteNodes,
  documentationGraph,
  onAddNode,
  filterPin = null,
  sourcePins,
  pinCompatibility,
  classesRelated,
  rankPinSuggestions,
  anchor,
  presentation = "popup",
  container,
}: NodePaletteProps) {
  const docs = useDocumentation();
  // Rows the host left undescribed take their node page's summary; it loads with the docs index.
  // The host is handed back its own row when one is picked.
  const { paletteNodes, hostNodeOf } = useMemo(() => {
    const described = new Map<PaletteNode, PaletteNode>();
    if (!hostPaletteNodes || !docs || !documentationGraph) return { paletteNodes: hostPaletteNodes, hostNodeOf: described };
    const nodes = hostPaletteNodes.map((node) => {
      if (node.description) return node;
      const summary = docs.nodeSummary(documentationGraph, paletteDocsNodeId(node, documentationGraph));
      if (!summary) return node;
      const withSummary = { ...node, description: summary };
      described.set(withSummary, node);
      return withSummary;
    });
    return { paletteNodes: nodes, hostNodeOf: described };
  }, [docs, documentationGraph, hostPaletteNodes]);
  const itemDocumentation = useMemo(
    () => documentationGraph
      ? (node: PaletteNode): DocumentationTarget => ({
        kind: "node",
        graph: documentationGraph,
        nodeId: paletteDocsNodeId(node, documentationGraph),
      })
      : undefined,
    [documentationGraph],
  );
  const [contextSensitive, setContextSensitive] = useState(true);
  const pinFiltered = Boolean(filterPin && contextSensitive);

  const allNodes = useMemo(() => {
    const nodes = paletteNodes ?? [];
    if (pinFiltered) {
      const suggested = filterPaletteForPin(nodes, filterPin!, pinCompatibility, sourcePins, classesRelated);
      return rankPinSuggestions ? rankPinSuggestions(suggested) : suggested;
    }
    return contextSensitive
      ? nodes.filter((node) => node.outOfContext !== true)
      : nodes;
  }, [
    classesRelated,
    contextSensitive,
    filterPin,
    paletteNodes,
    pinCompatibility,
    pinFiltered,
    rankPinSuggestions,
    sourcePins,
  ]);

  // Rows of the dragged pin's own type read `Class Variables` / `Class Functions`
  // (their own groups, listed first in the tree); the picked row is still the original node.
  const { items, originalOf } = useMemo(() => {
    const originals = new Map<PaletteNode, PaletteNode>();
    if (!filterPin) return { items: allNodes, originalOf: originals };
    const shown = allNodes.map((node) => {
      const category = paletteClassMemberCategory(node, filterPin, pinCompatibility);
      if (!category) return node;
      const relabelled = { ...node, category };
      originals.set(relabelled, node);
      return relabelled;
    });
    return { items: shown, originalOf: originals };
  }, [allNodes, filterPin, pinCompatibility]);
  const classCategories = useMemo(
    () => [...new Set([...originalOf.keys()].map((node) => node.category))].sort(),
    [originalOf],
  );

  const filterItems = useCallback(
    (nodes: readonly PaletteNode[], query: string) => searchPaletteNodes(nodes, query),
    [],
  );

  if (!paletteNodes?.length) return null;

  return (
    <CatalogMenu
      open={open}
      onOpenChange={onOpenChange}
      title="Add Node"
      items={items}
      onSelect={(node) => {
        const picked = originalOf.get(node) ?? node;
        onAddNode(hostNodeOf.get(picked) ?? picked);
      }}
      anchor={anchor}
      // A wire from an input pin runs right of the release point, so the menu opens to its left.
      anchorAlign={filterPin?.direction === "in" ? "end" : "start"}
      presentation={presentation}
      container={container}
      filterItems={filterItems}
      rankedSearch
      flat={pinFiltered}
      leadingCategories={classCategories}
      renderLeading={(node) => <NodeKindChip node={node} />}
      itemDocumentation={itemDocumentation}
      headerAccessory={
        <label className="node-palette-context flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none">
          <Checkbox
            checked={contextSensitive}
            onCheckedChange={(checked) => setContextSensitive(checked === true)}
            data-testid="node-palette-context-sensitive"
          />
          Context Sensitive
        </label>
      }
      searchLabel="Search Nodes"
      searchPlaceholder="Search nodes"
      treeLabel={pinFiltered ? "Suggested Nodes" : "Nodes"}
      listKey={String(contextSensitive)}
      data-testid="node-palette"
    />
  );
}
