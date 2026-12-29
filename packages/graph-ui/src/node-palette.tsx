import { useCallback, useMemo, useState, type ReactNode, type RefObject } from "react";
import { CatalogMenu, useDocumentation, type DocumentationNodeGraph, type DocumentationTarget } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Checkbox } from "@haptic/ui/components/checkbox";
import { cn } from "@haptic/ui/lib/utils";
import type { PaletteNode, SerializedPin } from "./graph-types";
import {
  filterPaletteForPin,
  paletteClassMemberCategory,
  paletteWeight,
  type ClassRelationRule,
  type PinCompatibilityRule,
} from "./graph-connect";
import { headerContrastColor, nodeKind, nodeRoleClass, nodeVisualRole, type NodeKindInput } from "./node-theme";
import { NodeKindIcon } from "./node-icons";
import { betterPaletteMatch, searchPaletteNodes } from "./node-palette-search";

export interface NodePaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Escape goes back to what opened the menu, such as Connect to's list of pins, in place of closing it. */
  onBack?: () => void;
  paletteNodes?: PaletteNode[];
  /**
   * The node reference the rows belong to: a row without a `description` of its own shows its node page's
   * summary (and search matches it), and each row opens its page from its context menu or the Open Documentation
   * gesture.
   */
  documentationGraph?: DocumentationNodeGraph;
  /** A row's icon in place of its kind icon (`GraphEditor.nodeIcon`), given `nodeType ?? id` and `defaultData`. */
  nodeIcon?: (nodeType: string, data: Record<string, unknown>) => ReactNode | undefined;
  onAddNode: (node: PaletteNode) => void;
  /** When set, only nodes with a compatible opposite pin are listed. */
  filterPin?: SerializedPin | null;
  /** Pins on the node the dragged pin belongs to (sibling overlap ranking). */
  sourcePins?: SerializedPin[];
  /** Host connection rule (material numeric conversion). Defaults to exact kinds. */
  pinCompatibility?: PinCompatibilityRule;
  /**
   * Host class hierarchy: with a dragged object or class reference under
   * Context Sensitive, a Cast to row is listed only for a related class.
   */
  classesRelated?: ClassRelationRule;
  /** Reorders the pin-compatible rows (Add Node history). */
  rankPinSuggestions?: (suggested: PaletteNode[]) => PaletteNode[];
  /**
   * Learned Add Node history scores by row id for this opening's contexts:
   * they lead the **Suggested** category (score 0.5 or more: two picks without a pin) and break ties
   * within a search tier. Unset when history is off.
   */
  learnedScores?: ReadonlyMap<string, number>;
  /**
   * Viewport point the menu opens from (pointer, double tap, or under the Add
   * Node button). Without one the menu is centered.
   */
  anchor?: { x: number; y: number } | null;
  /** `panel` fills `container` (the graph area beside its tool column) and ignores `anchor`. */
  presentation?: "popup" | "panel";
  container?: RefObject<HTMLElement | null>;
  /** The canvas: it takes the focus back as the menu closes, unless a control had it (`CatalogMenu` `focusHost`). */
  focusHost?: RefObject<HTMLElement | null>;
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
    role: data?.__role,
  };
}

/** The row's kind icon in a chip of the node's header colour, so the list matches the canvas. */
function NodeKindChip({ node, nodeIcon }: { node: PaletteNode; nodeIcon?: NodePaletteProps["nodeIcon"] }) {
  const input = paletteVisualInput(node);
  const hostIcon = nodeIcon?.(node.nodeType ?? node.id, node.defaultData ?? {});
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
      {hostIcon != null ? (
        <span data-node-icon="" className="inline-flex size-3 shrink-0 items-center justify-center [&>svg]:size-full">{hostIcon}</span>
      ) : (
        <NodeKindIcon kind={nodeKind(input)} className="size-3" decorative />
      )}
    </span>
  );
}

/** The id a row's node page is filed under: Behaviour Tree rows are class ids, other rows name their node type. */
function paletteDocsNodeId(node: PaletteNode, graph: DocumentationNodeGraph): string {
  return graph === "behaviour-tree" ? node.id : node.nodeType ?? node.id;
}

/** The leading Add Node category of learned and staple rows, shown in the category tree. */
const SUGGESTED_CATEGORY = "Suggested";
/** Row id prefix of a Suggested copy; the copy adds the row it copies. */
const SUGGESTED_ID_PREFIX = "suggested:";
const SUGGESTED_LIMIT = 8;
/** Blended history score a row needs to be suggested as learned. */
const SUGGESTED_MIN_LEARNED = 0.5;
/** Weight a row needs to fill the Suggested category as a staple. */
const SUGGESTED_MIN_WEIGHT = 7;

/**
 * Up to `SUGGESTED_LIMIT` rows: learned ones first (best score first), then
 * the heaviest staples (weight, then the given order), each row once.
 */
function suggestedPaletteNodes(
  nodes: readonly PaletteNode[],
  learnedScores: ReadonlyMap<string, number> | undefined,
): PaletteNode[] {
  const learned = nodes
    .map((node, order) => ({ node, order, score: learnedScores?.get(node.id) ?? 0 }))
    .filter((entry) => entry.score >= SUGGESTED_MIN_LEARNED)
    .sort((a, b) => b.score - a.score || a.order - b.order);
  const staples = nodes
    .map((node, order) => ({ node, order, weight: paletteWeight(node) }))
    .filter((entry) => entry.weight >= SUGGESTED_MIN_WEIGHT)
    .sort((a, b) => b.weight - a.weight || a.order - b.order);
  const seen = new Set<string>();
  const suggested: PaletteNode[] = [];
  for (const { node } of [...learned, ...staples]) {
    if (suggested.length >= SUGGESTED_LIMIT) break;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    suggested.push(node);
  }
  return suggested;
}

/**
 * Unreal-style Add Node menu: a pointer-anchored popup with search, a
 * collapsible category tree, and Context Sensitive filtering. With a dragged
 * pin the list is pin-compatible rows, and a row whose Target must be wired
 * only when the drag reaches that Target (`targetPinId`); without one it hides
 * `outOfContext` rows (members reached only through a Target on another object).
 * From a dragged pin, rows of its own type read `Class Variables` / `Class Functions`.
 * The category tree leads with **Suggested**: copies of learned rows and
 * staples (`weight`), left out of typed search; picking a copy adds its row.
 */
export function NodePalette({
  open,
  onOpenChange,
  onBack,
  paletteNodes: hostPaletteNodes,
  documentationGraph,
  nodeIcon,
  onAddNode,
  filterPin = null,
  sourcePins,
  pinCompatibility,
  classesRelated,
  rankPinSuggestions,
  learnedScores,
  anchor,
  presentation = "popup",
  container,
  focusHost,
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
  // The tree (not the flat pin list) leads with Suggested copies under their own ids.
  const { items, originalOf, suggestedCopies } = useMemo(() => {
    const originals = new Map<PaletteNode, PaletteNode>();
    const shown = filterPin
      ? allNodes.map((node) => {
          const category = paletteClassMemberCategory(node, filterPin, pinCompatibility);
          if (!category) return node;
          const relabelled = { ...node, category };
          originals.set(relabelled, node);
          return relabelled;
        })
      : allNodes;
    const copies = new Set<PaletteNode>();
    if (!pinFiltered) {
      for (const node of suggestedPaletteNodes(allNodes, learnedScores)) {
        const copy = { ...node, id: `${SUGGESTED_ID_PREFIX}${node.id}`, category: SUGGESTED_CATEGORY };
        originals.set(copy, node);
        copies.add(copy);
      }
    }
    return { items: copies.size ? [...copies, ...shown] : shown, originalOf: originals, suggestedCopies: copies };
  }, [allNodes, filterPin, learnedScores, pinCompatibility, pinFiltered]);
  const leadingCategories = useMemo(() => {
    const classCategories = [...new Set(
      [...originalOf.keys()].filter((node) => !suggestedCopies.has(node)).map((node) => node.category),
    )].sort();
    return suggestedCopies.size ? [SUGGESTED_CATEGORY, ...classCategories] : classCategories;
  }, [originalOf, suggestedCopies]);

  // A typed query searches the rows themselves, never their Suggested copies.
  const filterItems = useCallback(
    (nodes: readonly PaletteNode[], query: string) =>
      query.trim()
        ? searchPaletteNodes(nodes.filter((node) => !suggestedCopies.has(node)), query, learnedScores)
        : [...nodes],
    [learnedScores, suggestedCopies],
  );

  const turnOffButton = (label: string, focusSearch: () => void) => (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-label="Turn Off Context Sensitive"
      // A press keeps the focus where it is, so a touch opens no keyboard; the button goes away with the hint.
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        setContextSensitive(false);
        if (event.detail === 0) focusSearch();
      }}
    >
      {label}
    </Button>
  );

  /** A hidden node that matches the search better than every listed one, such as the exact title typed, is named above the list. */
  const renderNotice = ({ query, category, focusSearch }: { query: string; category: string | null; focusSearch: () => void }) => {
    if (!contextSensitive || !query.trim()) return undefined;
    const listed = new Set(allNodes);
    const inCategory = (node: PaletteNode) => category === null || node.category === category;
    const hidden = betterPaletteMatch(
      (paletteNodes ?? []).filter((node) => !listed.has(node) && inCategory(node)), items.filter(inCategory), query);
    if (!hidden) return undefined;
    return (
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs text-muted-foreground" data-testid="node-palette-better-hidden">
        <p className="min-w-0 flex-1">
          Context Sensitive hides <span className="text-foreground">{hidden.title}</span>.
        </p>
        {turnOffButton("Turn Off", focusSearch)}
      </div>
    );
  };

  /** A search that finds nothing here but would without Context Sensitive says so, and offers to turn it off. */
  const renderEmpty = ({ query, category, focusSearch }: { query: string; category: string | null; focusSearch: () => void }) => {
    if (!contextSensitive || !query.trim()) return undefined;
    // A chosen category hides nodes too: only those that would show without Context Sensitive count.
    const hidden = searchPaletteNodes(paletteNodes ?? [], query, learnedScores)
      .filter((node) => !allNodes.includes(node) && (category === null || node.category === category));
    if (hidden.length === 0) return undefined;
    const others = hidden.length === 1 ? "" : hidden.length === 2 ? " and 1 other node" : ` and ${hidden.length - 1} other nodes`;
    return (
      <div className="flex flex-col items-start gap-2 px-2 py-3 text-sm text-muted-foreground" data-testid="node-palette-hidden">
        <p>
          Context Sensitive hides <span className="text-foreground">{hidden[0]!.title}</span>{others}.
        </p>
        {turnOffButton("Turn Off Context Sensitive", focusSearch)}
      </div>
    );
  };

  if (!paletteNodes?.length) return null;

  return (
    <CatalogMenu
      open={open}
      onOpenChange={onOpenChange}
      onBack={onBack}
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
      focusHost={focusHost}
      filterItems={filterItems}
      rankedSearch
      flat={pinFiltered}
      leadingCategories={leadingCategories}
      // A Suggested copy's icon is its row's: the kind reads the category, which the copy replaces.
      renderLeading={(node) => <NodeKindChip node={suggestedCopies.has(node) ? originalOf.get(node)! : node} nodeIcon={nodeIcon} />}
      itemDocumentation={itemDocumentation && ((node) => itemDocumentation(originalOf.get(node) ?? node))}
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
      renderEmpty={renderEmpty}
      renderNotice={renderNotice}
      searchLabel="Search Nodes"
      searchPlaceholder="Search nodes"
      treeLabel={pinFiltered ? "Suggested Nodes" : "Nodes"}
      listKey={String(contextSensitive)}
      data-testid="node-palette"
    />
  );
}
