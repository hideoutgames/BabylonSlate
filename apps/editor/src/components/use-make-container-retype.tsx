import { useCallback, useRef, useState, type ReactNode } from "react";
import { TriangleAlertIcon } from "lucide-react";
import type { SerializedGraph } from "@haptic/core";
import type { GraphConnectionRequest, GraphEditorProps, PinTypeNames } from "@haptic/graph-ui";
import type { ClassHierarchy } from "@haptic/scripting";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import {
  canRetypeMakeContainer,
  makeContainerRetypePrompt,
  planMakeContainerRetype,
  type MakeContainerRetype,
} from "../lib/make-container-types";

export type MakeContainerRetypeActions = Pick<GraphEditorProps, "canResolveConnection" | "onResolveConnection"> & {
  /** The **Change Item Type?** confirmation; render it once beside the canvas. */
  dialog: ReactNode;
};

/**
 * A Script graph canvas's wires of another type onto a Make Array or Make Map that holds values:
 * the canvas accepts them (`canResolveConnection`), and connecting one retypes the node as one graph
 * change through `commit`. When that would remove values or wires it first asks **Change Item Type?**
 * (**Change Key Type?** / **Change Value Type?** for a Make Map); **Cancel** changes nothing.
 * `graph` is the hydrated graph the canvas shows; the callbacks are stable and read it when used.
 * `enabled: false` (a read-only canvas) returns no callbacks.
 */
export function useMakeContainerRetype({
  graph,
  commit,
  hierarchy,
  pinTypeNames,
  enabled = true,
}: {
  graph: SerializedGraph | null;
  commit: (next: SerializedGraph) => void;
  hierarchy?: ClassHierarchy;
  pinTypeNames?: PinTypeNames;
  enabled?: boolean;
}): MakeContainerRetypeActions {
  const latest = useRef({ graph, commit, hierarchy });
  latest.current = { graph, commit, hierarchy };
  // The plan stays while the dialog closes, so its text does not empty during the close animation.
  const [pending, setPending] = useState<{ plan: MakeContainerRetype; open: boolean } | null>(null);

  const canResolveConnection = useCallback((request: GraphConnectionRequest) => {
    const { graph: current, hierarchy: classes } = latest.current;
    return current !== null && canRetypeMakeContainer(current, request, classes);
  }, []);
  const onResolveConnection = useCallback((request: GraphConnectionRequest) => {
    const { graph: current, commit: apply, hierarchy: classes } = latest.current;
    const plan = current ? planMakeContainerRetype(current, request, classes) : null;
    if (!plan) return;
    // Nothing to lose: no need to ask.
    if (plan.droppedValues === 0 && plan.droppedWires === 0) apply(plan.graph);
    else setPending({ plan, open: true });
  }, []);

  const prompt = pending ? makeContainerRetypePrompt(pending.plan, pinTypeNames) : null;
  const close = () => setPending((current) => (current ? { ...current, open: false } : null));
  const confirm = () => {
    if (pending?.open) latest.current.commit(pending.plan.graph);
    close();
  };
  const dialog = (
    <AlertDialog open={pending?.open === true} onOpenChange={(open) => { if (!open) close(); }}>
      <AlertDialogContent variant="warning" data-testid="make-container-retype-dialog">
        <AlertDialogHeader>
          <AlertDialogMedia>
            <TriangleAlertIcon aria-hidden="true" />
          </AlertDialogMedia>
          <AlertDialogTitle>{prompt?.title}</AlertDialogTitle>
          <AlertDialogDescription>{prompt?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="make-container-retype-cancel">Cancel</AlertDialogCancel>
          <AlertDialogAction data-testid="make-container-retype-confirm" onClick={confirm}>
            Change Type
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return enabled ? { canResolveConnection, onResolveConnection, dialog } : { dialog };
}
