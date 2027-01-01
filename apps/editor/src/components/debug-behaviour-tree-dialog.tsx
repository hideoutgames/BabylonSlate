import { titleForBtClassId } from "@haptic/behaviour-tree";
import type { DebugBehaviourTree } from "@haptic/bridge";
import { sanitizeInspectValue } from "@haptic/object-model";
import { useMemo, useState } from "react";
import {
  humanizePropertyLabel,
  PropertyGrid,
  SelectableText,
} from "@haptic/editor-kit";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { Field, FieldLabel } from "@haptic/ui/components/field";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@haptic/ui/components/empty";
import { Badge } from "@haptic/ui/components/badge";
import { cn } from "@haptic/ui/lib/utils";
import { playInspectPropertyRows } from "../lib/play-inspect-rows";

export function DebugBehaviourTreeDialog({
  open,
  onOpenChange,
  trees,
  classTitle = titleForBtClassId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trees: readonly DebugBehaviourTree[];
  /** What the tree's editor shows a custom task, decorator or service by. */
  classTitle?: (classId: string) => string;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const key = (tree: DebugBehaviourTree) =>
    `${tree.actorGuid}:${tree.slotId}:${tree.treeGuid}`;
  const tree = open ? (trees.find((entry) => key(entry) === selected) ?? trees[0]) : undefined;
  const label = (entry: DebugBehaviourTree) =>
    `${entry.actorName} (${entry.treeName})`;
  const active = useMemo(() => {
    const ids = new Set<string>();
    if (!open || !tree) return ids;
    for (const entry of tree.stack) ids.add(entry.nodeId);
    if (tree.btNodeId) ids.add(tree.btNodeId);
    return ids;
  }, [open, tree]);
  const treeNodes = tree?.nodes;
  // The evaluator stores a composite's result only when it ends: until then it runs while anything under it does.
  const running = useMemo(() => {
    const ids = new Set<string>();
    if (!open || !tree || tree.status !== "running") return ids;
    const parents = new Map(tree.nodes.flatMap((node) => node.children.map((child) => [child, node.id] as const)));
    for (const node of tree.nodes) {
      if (tree.lastResults[node.id] !== "running" && node.id !== tree.btNodeId) continue;
      for (let id: string | undefined = node.id; id && !ids.has(id); id = parents.get(id)) ids.add(id);
    }
    return ids;
  }, [open, tree]);
  const names = useMemo(() => {
    const map = new Map<string, string>();
    if (!open || !treeNodes) return map;
    for (const node of treeNodes) {
      map.set(node.id, classTitle(node.classId || node.kind));
    }
    return map;
  }, [classTitle, open, treeNodes]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="editor-dialog-large"
        bodyClassName="flex flex-col gap-3"
        data-testid="behaviour-tree-debugger"
      >
        <DialogHeader>
          <DialogTitle>Behaviour Tree Debugger</DialogTitle>
        </DialogHeader>
        {tree ? (
          <>
            <Field>
              <FieldLabel htmlFor="bt-debug-selection">
                Behaviour Tree
              </FieldLabel>
              <Select
                value={key(tree)}
                onValueChange={setSelected}
                items={trees.map((entry) => ({
                  value: key(entry),
                  label: label(entry),
                }))}
              >
                <SelectTrigger
                  id="bt-debug-selection"
                  aria-label="Behaviour Tree"
                  className="w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {trees.map((entry) => (
                      <SelectItem key={key(entry)} value={key(entry)}>
                        {label(entry)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <div className="flex items-center gap-2 text-xs">
              <Badge variant="secondary">
                {humanizePropertyLabel(tree.status)}
              </Badge>
              <SelectableText>
                Active:{" "}
                {names.get(tree.btNodeId ?? "") ?? tree.btNodeId ?? "None"}
              </SelectableText>
            </div>
            <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto md:grid-cols-2">
              <section className="min-w-0" aria-label="Tree Logic">
                <h3 className="mb-2 text-sm font-medium">Tree Logic</h3>
                <ul className="flex flex-col gap-1">
                  {tree.nodes.map((node) => (
                    <li
                      key={node.id}
                      data-testid={`bt-debug-node-${node.id}`}
                      data-active={active.has(node.id)}
                      className={cn(
                        "border-l-2 border-transparent px-2 py-1 text-xs",
                        active.has(node.id) && "border-primary bg-accent",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <SelectableText>{names.get(node.id)}</SelectableText>
                        <Badge variant="outline">
                          {humanizePropertyLabel(
                            running.has(node.id) ? "running" : tree.lastResults[node.id] ?? "idle",
                          )}
                        </Badge>
                      </div>
                      {node.children.length > 0 && (
                        <p className="mt-1 text-muted-foreground">
                          <SelectableText>
                            Children:{" "}
                            {node.children
                              .map((id) => names.get(id) ?? id)
                              .join(" → ")}
                          </SelectableText>
                        </p>
                      )}
                      {node.decorators.length > 0 &&
                        node.decorators.map((item) => (
                          <p key={item.id} className="mt-1 text-muted-foreground">
                            <SelectableText>
                              Decorator: {classTitle(item.classId)},{" "}
                              {humanizePropertyLabel(
                                tree.lastResults[item.id] ?? "idle",
                              )}
                            </SelectableText>
                          </p>
                        ))}
                      {node.services.length > 0 &&
                        node.services.map((item) => (
                          <p key={item.id} className="mt-1 text-muted-foreground">
                            <SelectableText>
                              Service: {classTitle(item.classId)},{" "}
                              {humanizePropertyLabel(
                                tree.lastResults[item.id] ?? "idle",
                              )}
                            </SelectableText>
                          </p>
                        ))}
                    </li>
                  ))}
                </ul>
              </section>
              <div className="flex min-w-0 flex-col gap-4">
                <section aria-label="Execution Stack">
                  <h3 className="mb-2 text-sm font-medium">Execution Stack</h3>
                  <ol className="flex flex-col gap-1 text-xs">
                    {tree.stack.map((entry, index) => (
                      <li key={`${index}-${entry.nodeId}`}>
                        <SelectableText>
                          {index + 1}. {names.get(entry.nodeId) ?? entry.nodeId}, Child{" "}
                          {entry.childIndex + 1} ({entry.opened ? "Open" : "Closed"})
                        </SelectableText>
                      </li>
                    ))}
                  </ol>
                </section>
                <section aria-label="Blackboard">
                  <h3 className="mb-2 text-sm font-medium">Blackboard</h3>
                  <dl className="flex flex-col gap-2 text-xs">
                    {Object.entries(tree.blackboard).map(([name, value]) => (
                      <div key={name}>
                        <dt className="font-medium">
                          <SelectableText>{name}</SelectableText>
                        </dt>
                        <dd className="whitespace-pre-wrap break-all font-mono text-muted-foreground">
                          {tree.blackboardTypes?.[name] ? (
                            <PropertyGrid hideLabels density="compact" rows={playInspectPropertyRows([{
                              id: `blackboard-${name}`,
                              label: name,
                              value,
                              type: tree.blackboardTypes[name],
                            }])} />
                          ) : (
                            <SelectableText>
                              {JSON.stringify(sanitizeInspectValue(value), null, 2)}
                            </SelectableText>
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              </div>
            </div>
          </>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No Running Behaviour Trees</EmptyTitle>
              <EmptyDescription>
                Live trees appear here when actors start them.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </DialogContent>
    </Dialog>
  );
}
