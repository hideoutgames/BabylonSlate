import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo, useCallback, useRef, type MouseEvent } from "react";
import {
  ContextMenuOverlay,
  doubleTapWindowMs,
  humanizePropertyLabel,
  useContextMenu,
  type NestedMenuItem,
} from "@haptic/editor-kit";
import { cn } from "@haptic/ui/lib/utils";
import { BlueprintNodeShell, type CanvasNode } from "./graph-nodes";
import { useGraphEditorContext } from "./graph-editor-context";
import { nodeKind, nodeRoleClass, type NodeVisualRole } from "./node-theme";
import { NodeKindIcon } from "./node-icons";
import { useRunNodeStatus } from "./use-run-node-status";
import { NodeRenameField, useNodeTitleGestures, useRenameValue } from "./node-title";
import { useNodeRename, usePendingPinId, usePinWired } from "./graph-node-state";


type AttachedRow = { id: string; classId: string; title?: string };

function asRows(value: unknown): AttachedRow[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is AttachedRow => {
    if (!entry || typeof entry !== "object") return false;
    const row = entry as Record<string, unknown>;
    return typeof row.id === "string" && typeof row.classId === "string";
  });
}

function attachmentTitle(row: AttachedRow): string {
  if (typeof row.title === "string" && row.title !== "") return row.title;
  const last = row.classId.includes(".")
    ? row.classId.slice(row.classId.lastIndexOf(".") + 1)
    : row.classId;
  return humanizePropertyLabel(last);
}

function treeRole(
  kind: string,
  protectedNode: boolean,
): NodeVisualRole {
  if (protectedNode) return "bt-root";
  if (kind === "task") return "bt-task";
  return "bt-composite";
}

/** `running`, `success` or `failure` from the run trace; anything else, or none, is idle. */
function treeState(status: string | undefined): "running" | "success" | "failure" | "idle" {
  return status === "running" || status === "success" || status === "failure" ? status : "idle";
}

const TreePinHandle = memo(function TreePinHandle({
  nodeId,
  pinId,
  direction,
  position,
  label,
}: {
  nodeId: string;
  pinId: string;
  direction: "in" | "out";
  position: Position;
  label: string;
}) {
  const { onPinTap } = useGraphEditorContext();
  const pending = usePendingPinId(nodeId) === pinId;
  const connected = usePinWired(nodeId, direction, pinId);

  return (
    <Handle
      id={pinId}
      type={direction === "out" ? "source" : "target"}
      position={position}
      role="img"
      aria-label={label}
      data-pin-type="exec"
      className={cn(
        "bt-pin !flex !size-[var(--bt-pin-hit,1.5rem)] !min-h-[var(--bt-pin-hit,1.5rem)] !min-w-[var(--bt-pin-hit,1.5rem)] items-center justify-center rounded-full",
        "!border-0 !bg-transparent touch-manipulation",
        pending && "ring-2 ring-primary",
      )}
      onClick={(event) => {
        event.stopPropagation();
        onPinTap(nodeId, pinId, direction);
      }}
    >
      <span
        className="graph-pin-visual bt-pin-visual block size-[calc(0.625rem*var(--graph-pin-scale,1))] rotate-45 rounded-[2px] border-[1.5px]"
        data-pin-shape="diamond"
        data-pin-connected={connected ? "true" : "false"}
        aria-hidden="true"
      />
    </Handle>
  );
});

export const TreeNode = memo(function TreeNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const {
    onNavigateRequest,
    selectedAttachmentId,
    onAttachmentSelect,
    onAttachmentDoubleClick,
    contextMenuItemsForNode,
    refreshNodeMenuItems,
    contextMenuItemsForAttachment,
    onNodeRenameCommit,
    onNodeRenameCancel,
  } = useGraphEditorContext();
  const lastTap = useRef(-Infinity);
  const lastAttachmentTap = useRef({ id: "", at: -Infinity });
  const title = typeof data.title === "string" ? data.title : id;
  // The title text takes the rename gestures; the rest of the header keeps its double-tap.
  const titleGestures = useNodeTitleGestures(id);
  const renameValue = useRenameValue(id, title);
  const renaming = useNodeRename(id).renaming;
  const kind = typeof data.kind === "string" ? data.kind : "task";
  const sortIndex = typeof data.sortIndex === "number" ? data.sortIndex : 0;
  const protectedNode = data.__protected === true;
  const decorators = asRows(data.decorators);
  const services = asRows(data.services);
  const showChildren = kind !== "task";
  // Only this node renders when its status changes; a run never re-renders the canvas.
  const state = treeState(useRunNodeStatus(id));
  const running = state === "running";
  // Built when the menu opens, so items that read host state (a breakpoint's) are current. The canvas's
  // own Refresh Node follows the host's items.
  const nodeMenu = useContextMenu({
    items: () => {
      const host = contextMenuItemsForNode?.(id) ?? [];
      const refresh = refreshNodeMenuItems?.(id) ?? [];
      return host.length > 0 && refresh.length > 0
        ? [...host, { type: "separator", id: "refresh-node-separator" }, ...refresh]
        : [...host, ...refresh];
    },
    enabled: Boolean(contextMenuItemsForNode) || Boolean(refreshNodeMenuItems),
  });

  const handleHeaderClick = useCallback(
    (event: MouseEvent) => {
      const now = event.timeStamp;
      if (now - lastTap.current < doubleTapWindowMs()) {
        event.stopPropagation();
        onNavigateRequest?.({ nodeId: id });
      }
      lastTap.current = now;
      // The node itself is chosen now, not a decorator or service of it.
      onAttachmentSelect?.(null);
    },
    [id, onAttachmentSelect, onNavigateRequest],
  );

  const handleAttachmentClick = useCallback(
    (event: MouseEvent, attachmentId: string) => {
      event.stopPropagation();
      const now = event.timeStamp;
      const prev = lastAttachmentTap.current;
      if (prev.id === attachmentId && now - prev.at < doubleTapWindowMs()) {
        onAttachmentDoubleClick?.(id, attachmentId);
      }
      lastAttachmentTap.current = { id: attachmentId, at: now };
      onAttachmentSelect?.(attachmentId);
    },
    [id, onAttachmentDoubleClick, onAttachmentSelect],
  );

  const role = treeRole(kind, protectedNode);
  // An input cannot sit in a button, so the header is a plain element while its title is renamed.
  const HeaderElement = renaming ? "div" : "button";
  const kindLabel = protectedNode
    ? `Root ${humanizePropertyLabel(kind)}`
    : humanizePropertyLabel(kind);
  const stateLabel = state === "idle" ? "" : humanizePropertyLabel(state);

  return (
    <BlueprintNodeShell
      nodeId={id}
      title={title}
      role={role}
      selected={selected}
      data={data}
      card
    >
      {protectedNode ? null : (
        <TreePinHandle
          nodeId={id}
          pinId="parent"
          direction="in"
          position={Position.Top}
          label="Parent"
        />
      )}
      <HeaderElement
        type={renaming ? undefined : "button"}
        className="bt-node-drag-handle flex h-12 w-full items-center gap-2.5 px-2.5 text-left"
        data-testid={`bt-node-${id}`}
        data-bt-state={state}
        data-run-status-tip=""
        aria-label={`${title}, ${humanizePropertyLabel(kind)}, priority ${sortIndex}, ${state}`}
        onClick={handleHeaderClick}
        onContextMenu={(event) => {
          event.stopPropagation();
          nodeMenu.bind.onContextMenu(event);
        }}
        onPointerDown={nodeMenu.bind.onPointerDown}
        onPointerMove={nodeMenu.bind.onPointerMove}
        onPointerUp={nodeMenu.bind.onPointerUp}
        onPointerCancel={nodeMenu.bind.onPointerCancel}
      >
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded text-node-title",
            nodeRoleClass(role),
          )}
          aria-hidden="true"
        >
          <NodeKindIcon kind={nodeKind({ nodeType: "bt.node", btKind: kind })} className="size-3.5" decorative />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          {renaming ? (
            <NodeRenameField
              title={renameValue}
              className="h-6 min-h-6 text-sm md:text-sm"
              onDone={(name) => {
                if (name === null) onNodeRenameCancel?.();
                else onNodeRenameCommit?.(id, name);
              }}
            />
          ) : (
            <span className="truncate text-sm font-medium leading-5 text-foreground" title={title} data-node-title="" {...titleGestures}>
              {title}
            </span>
          )}
          <span className="flex min-w-0 items-center gap-1 text-xs leading-4 text-muted-foreground">
            <span className="truncate">{kindLabel}</span>
            <span
              className="bt-state flex shrink-0 items-center gap-1"
              data-testid={`bt-result-${id}`}
              data-state={state}
              aria-live="polite"
            >
              {stateLabel ? (
                <>
                  <span
                    className={cn(
                      "bt-state-dot size-1.5 rounded-full",
                      running && "motion-safe:animate-pulse",
                    )}
                    aria-hidden="true"
                  />
                  {stateLabel}
                </>
              ) : null}
            </span>
          </span>
        </span>
        <span
          className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-muted text-[10px] font-medium tabular-nums text-muted-foreground"
          title="Priority"
          data-testid={`bt-sort-${id}`}
        >
          {sortIndex}
        </span>
      </HeaderElement>
      {decorators.length + services.length > 0 ? (
        <div className="flex flex-col border-t border-border py-1">
          {decorators.map((row) => (
        <AttachmentRow
          key={row.id}
          prefix="Decorator"
          testId={`bt-decorator-${row.id}`}
          label={attachmentTitle(row)}
          tone="decorator"
          selected={selectedAttachmentId === row.id}
          items={contextMenuItemsForAttachment?.(id, row.id) ?? []}
          onClick={(event) => handleAttachmentClick(event, row.id)}
        />
      ))}
      {services.map((row) => (
        <AttachmentRow
          key={row.id}
          prefix="Service"
          testId={`bt-service-${row.id}`}
          label={attachmentTitle(row)}
          tone="service"
          selected={selectedAttachmentId === row.id}
          items={contextMenuItemsForAttachment?.(id, row.id) ?? []}
          onClick={(event) => handleAttachmentClick(event, row.id)}
        />
          ))}
        </div>
      ) : null}
      {showChildren ? (
        <TreePinHandle
          nodeId={id}
          pinId="children"
          direction="out"
          position={Position.Bottom}
          label="Children"
        />
      ) : null}
      <ContextMenuOverlay menu={nodeMenu.menu} onClose={nodeMenu.closeMenu} />
    </BlueprintNodeShell>
  );
}, (prev, next) => prev.id === next.id && prev.data === next.data && prev.selected === next.selected);

function AttachmentRow({
  prefix,
  testId,
  label,
  tone,
  selected,
  items,
  onClick,
}: {
  prefix: string;
  testId: string;
  label: string;
  tone: "decorator" | "service";
  selected: boolean;
  items: NestedMenuItem[];
  onClick: (event: MouseEvent) => void;
}) {
  const menu = useContextMenu({ items, enabled: items.length > 0 });
  return (
    <>
      <button
        type="button"
        className={cn(
          "nodrag nopan flex min-h-7 w-full items-center gap-2 px-2.5 text-left text-xs pointer-coarse:min-h-[var(--touch-control)]",
          "hover:bg-accent/50",
          selected && "bg-accent hover:bg-accent",
        )}
        data-testid={testId}
        data-selected={selected ? "true" : "false"}
        onClick={onClick}
        {...menu.bind}
      >
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            tone === "decorator" ? "bg-node-bt-decorator" : "bg-node-bt-service",
          )}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate text-foreground" title={label}>{label}</span>
        <span className="shrink-0 text-[10px] text-muted-foreground">{prefix}</span>
      </button>
      <ContextMenuOverlay menu={menu.menu} onClose={menu.closeMenu} />
    </>
  );
}

export const treeNodeTypes = {
  "bt.node": TreeNode,
};
