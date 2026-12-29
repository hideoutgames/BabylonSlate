import { useEffect, useMemo, type RefObject } from "react";
import { PlusIcon, UnlinkIcon } from "lucide-react";
import { CatalogMenu, type CatalogMenuItem } from "@haptic/editor-kit";
import { PinListGlyph } from "./graph-nodes";
import type { SerializedPin } from "./graph-types";
import {
  connectTargets,
  filterByWords,
  linkCountText,
  nodeLinkGroups,
  nodeLinks,
  nodeNames,
  pinChoices,
  PIN_SECTION_NAMES,
  PIN_SECTIONS,
  readingOrder,
  type LinkEdge,
  type LinkNode,
  type ProposedConnection,
} from "./graph-keyboard-links";

type PinRef = { nodeId: string; pinId: string };

/**
 * What the keyboard's link menu shows: Connect to for a node (its pin list while `pin` is null, then the pins
 * that pin connects to) or Disconnect (the node's links).
 */
export type GraphLinkMenuRequest =
  | { command: "connect"; nodeId: string; pin: { id: string; direction: SerializedPin["direction"] } | null }
  | { command: "disconnect"; nodeId: string };

export interface GraphLinkMenuProps {
  request: GraphLinkMenuRequest | null;
  onRequestChange: (request: GraphLinkMenuRequest | null) => void;
  /** The graph as the lists read it; needed only while a request is shown. */
  nodes: readonly LinkNode[];
  edges: readonly LinkEdge[];
  /** The rule a dragged wire follows (`ReactFlow.isValidConnection`): the list holds exactly the pins it accepts. */
  accepts: (connection: ProposedConnection) => boolean;
  /** What a dragged wire's end shows over a pin it reaches through a node the host inserts. */
  conversionLabel?: (from: PinRef, to: PinRef) => string | null;
  /** Whether Disconnect also offers every link of the node or of a pin at once, as Break Links does. */
  groups?: boolean;
  /** Connects two pins as a released wire does. `message` says what was connected, for the canvas to announce. */
  onConnect: (from: PinRef, to: PinRef, message: string) => void;
  /** Opens Add Node for a pin, as a wire dropped from it on the empty canvas does. Unset, the row for it is left out. */
  onAddNode?: (from: PinRef) => void;
  /** Removes links: the listed ones, or every link of `pinId` as that pin's Break Links does. */
  onDisconnect: (links: { edgeIds: readonly string[]; pinId: string | null }, message: string) => void;
  anchor?: { x: number; y: number } | null;
  /** The node the command started from, which takes the focus back as the menu closes. */
  focusHost?: RefObject<HTMLElement | null>;
}

type Row = CatalogMenuItem & {
  /** The pin whose glyph leads the row; none for a row that removes several links. */
  pin?: SerializedPin;
  linked?: boolean;
  run: () => void;
};

const BREAK_LINKS = "breakLinks";
const ADD_NODE = "add-node";
const SECTION_NAMES: Record<string, string> = { ...PIN_SECTION_NAMES, [BREAK_LINKS]: "Break Links" };
const pinOf = (node: LinkNode, pinId: string, direction: SerializedPin["direction"]) =>
  node.pins.find((entry) => entry.pin.id === pinId && entry.pin.direction === direction);

/**
 * The lists behind a node's **Connect to…** and **Disconnect…**, for wiring a graph without a pointer, on the Add
 * Node menu's popup (`CatalogMenu`): type to filter, arrow keys to move, Enter to take the highlighted row, Escape
 * to go back a step and then close. Rows show each pin's glyph as the canvas draws it.
 */
export function GraphLinkMenu({
  request,
  onRequestChange,
  nodes,
  edges,
  accepts,
  conversionLabel,
  groups = true,
  onConnect,
  onAddNode,
  onDisconnect,
  anchor,
  focusHost,
}: GraphLinkMenuProps) {
  const view = useMemo(() => {
    const node = request ? nodes.find((entry) => entry.id === request.nodeId) : undefined;
    if (!request || !node) return null;
    const nodeName = nodeNames(readingOrder(nodes)).get(node.id) ?? node.title;

    if (request.command === "disconnect") {
      const links = nodeLinks(node, nodes, edges);
      const rows: Row[] = [
        ...links.map((link): Row => ({
          id: `link-${link.edgeId}-${link.direction}`,
          title: link.name,
          category: link.section,
          detail: link.type,
          pin: pinOf(node, link.pinId, link.direction)?.pin,
          linked: true,
          run: () => onDisconnect({ edgeIds: [link.edgeId], pinId: null }, `Removed the link ${link.name}.`),
        })),
        ...(groups ? nodeLinkGroups(links) : []).map((group): Row => ({
          id: group.pinId === null ? "all-links" : `all-links-${group.pinId}-${group.direction}`,
          title: group.name,
          category: BREAK_LINKS,
          detail: linkCountText(group.edgeIds.length),
          run: () => {
            const pin = links.find((link) => link.pinId === group.pinId && link.direction === group.direction)?.pin;
            onDisconnect(
              { edgeIds: group.edgeIds, pinId: group.pinId },
              `Removed ${linkCountText(group.edgeIds.length)} of ${pin === undefined ? nodeName : `${nodeName} › ${pin}`}.`,
            );
          },
        })),
      ];
      return {
        step: "disconnect",
        title: "Disconnect",
        subject: nodeName,
        rows,
        categories: [...PIN_SECTIONS, BREAK_LINKS],
        categoryName: (category: string) => SECTION_NAMES[category] ?? category,
        searchLabel: "Search Links",
        searchPlaceholder: "Search links",
        treeLabel: `Links of ${nodeName}`,
        empty: `${nodeName} has no links.`,
        back: undefined,
        last: undefined,
      };
    }

    const chosen = request.pin ? pinOf(node, request.pin.id, request.pin.direction) : undefined;
    if (!request.pin || !chosen) {
      const rows = pinChoices(node, edges).map((choice): Row => ({
        id: `pin-${choice.pinId}-${choice.direction}`,
        title: choice.name,
        category: choice.section,
        detail: `${choice.type}, ${linkCountText(choice.links)}`,
        keepOpen: true,
        pin: pinOf(node, choice.pinId, choice.direction)?.pin,
        linked: choice.links > 0,
        run: () => onRequestChange({ ...request, pin: { id: choice.pinId, direction: choice.direction } }),
      }));
      return {
        step: "connect",
        title: "Pin to Connect",
        subject: nodeName,
        rows,
        categories: [...PIN_SECTIONS],
        categoryName: (category: string) => SECTION_NAMES[category] ?? category,
        searchLabel: "Search Pins",
        searchPlaceholder: "Search pins",
        treeLabel: `Pins of ${nodeName}`,
        empty: `${nodeName} has no pins.`,
        back: undefined,
        last: undefined,
      };
    }

    const from = { nodeId: node.id, pinId: chosen.pin.id };
    const targets = connectTargets({ nodes, edges, from: { ...from, direction: chosen.pin.direction }, accepts, conversionLabel });
    const subject = `${nodeName} › ${chosen.name}`;
    const targetNodes = new Map(targets.map((target) => [target.nodeId, target.node]));
    const byId = new Map(nodes.map((entry) => [entry.id, entry]));
    const rows = targets.map((target): Row => ({
      id: `to-${target.nodeId}-${target.pinId}-${target.direction}`,
      title: target.name,
      category: target.nodeId,
      detail: [target.type, target.links > 0 ? linkCountText(target.links) : null, target.conversion].filter(Boolean).join(", "),
      pin: pinOf(byId.get(target.nodeId)!, target.pinId, target.direction)?.pin,
      linked: target.links > 0,
      run: () => onConnect(
        from,
        { nodeId: target.nodeId, pinId: target.pinId },
        `Connected ${subject} to ${target.node} › ${target.name}${target.conversion ? ` (${target.conversion})` : ""}.`,
      ),
    }));
    return {
      step: `connect:${chosen.pin.direction}:${chosen.pin.id}`,
      title: "Connect to",
      subject,
      rows,
      categories: [...targetNodes.keys()],
      categoryName: (category: string) => targetNodes.get(category) ?? category,
      searchLabel: "Search Pins",
      searchPlaceholder: "Search pins",
      treeLabel: `Pins That Connect to ${subject}`,
      empty: `No pin in this graph connects to ${subject}.`,
      back: () => onRequestChange({ ...request, pin: null }),
      last: onAddNode
        ? { id: ADD_NODE, title: "Add Node…", category: "", keepOpen: true, run: () => onAddNode(from) } satisfies Row
        : undefined,
    };
  }, [accepts, conversionLabel, edges, groups, nodes, onAddNode, onConnect, onDisconnect, onRequestChange, request]);

  // The node went while its list was open (the host replaced the graph): nothing is left to list.
  const stale = request !== null && view === null;
  useEffect(() => {
    if (stale) onRequestChange(null);
  }, [onRequestChange, stale]);

  if (!view) return null;
  const { categoryName, empty } = view;
  const filterRows = (rows: readonly Row[], query: string) =>
    filterByWords(rows, query, (row) => `${row.title} ${categoryName(row.category)} ${row.detail ?? ""}`);
  const nothing = (query: string) => (
    <p className="shrink-0 px-3 py-3 text-sm text-muted-foreground">{query.trim() ? "No matches" : empty}</p>
  );
  return (
    <CatalogMenu<Row>
      open
      onOpenChange={(open) => {
        if (!open) onRequestChange(null);
      }}
      title={view.title}
      items={view.rows}
      onSelect={(row) => row.run()}
      step={view.step}
      onBack={view.back}
      highlightFirst
      lastItem={view.last}
      anchor={anchor}
      focusHost={focusHost}
      leadingCategories={view.categories}
      formatCategory={categoryName}
      filterItems={filterRows}
      renderLeading={(row) =>
        row.pin
          ? <PinListGlyph pin={row.pin} connected={row.linked === true} />
          : row.id === ADD_NODE
          ? <PlusIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          : <UnlinkIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
      headerAccessory={
        <span className="min-w-0 truncate text-xs text-muted-foreground" data-testid="graph-link-menu-subject">
          {view.subject}
        </span>
      }
      renderEmpty={({ query }) => nothing(query)}
      // With Add Node… the list is never empty: the line over it says that no pin is listed.
      renderNotice={({ query }) => (view.last && filterRows(view.rows, query).length === 0 ? nothing(query) : undefined)}
      searchLabel={view.searchLabel}
      searchPlaceholder={view.searchPlaceholder}
      treeLabel={view.treeLabel}
      data-testid="graph-link-menu"
    />
  );
}
