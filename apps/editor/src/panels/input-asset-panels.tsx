import { useEffect, useMemo, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { CopyPlusIcon, Trash2Icon } from "lucide-react";
import {
  normalizeInputAssetPayload,
  type InputAssetPayload,
  type InputDevice,
} from "@haptic/core";
import {
  BindingCodePicker,
  PanelFrame,
  PropertyGrid,
  SearchDropdown,
  type PropertyRow,
} from "@haptic/editor-kit";
import { cn } from "@haptic/ui/lib/utils";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@haptic/ui/components/empty";
import {
  useActiveDocumentId,
  useDocumentActions,
  useOpenDocument,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useInputAssetEditing } from "../context/input-asset-editing-context";
import { IconActionButton } from "../components/icon-action-button";
import { EditButton } from "../components/edit-button";

type Binding = InputAssetPayload["bindings"][number];
const DEVICES: Array<{ id: InputDevice; label: string }> = [
  { id: "key", label: "Keyboard" },
  { id: "mouseButton", label: "Mouse Button" },
  { id: "gamepadButton", label: "Gamepad Button" },
  { id: "gamepadAxis", label: "Gamepad Axis" },
  { id: "mouseAxis", label: "Mouse Axis" },
  { id: "touch", label: "Touch" },
];

/** A movement of the mouse is never held, so only an Input Axis offers it. */
const ACTION_DEVICES = DEVICES.filter((device) => device.id !== "mouseAxis");

type PresetBinding = Omit<Binding, "id">;
/** A pair of keys: the first reads -1, the second +1, on `component` for a 2D axis. */
const keyPair = (negative: string, positive: string, component?: "x" | "y"): PresetBinding[] =>
  [negative, positive].map((code, index) => ({
    device: "key", code, ...(component ? { component } : {}), digitalValue: index === 0 ? -1 : 1,
  }));
/** A gamepad stick axis (`0:<index>`); a 2D axis's Y reads up as positive, so it is inverted. */
const stickAxis = (index: number, component?: "x" | "y"): PresetBinding => ({
  device: "gamepadAxis", code: `0:${index}`, ...(component ? { component, deadZone: 0.15, invert: component === "y" } : { deadZone: 0.15 }),
});

/** The mouse's movement at 0.2 a pixel: a usable speed for a camera that turns by the value in degrees. */
const mouseAxis = (code: "x" | "y", component?: "x" | "y"): PresetBinding => ({
  device: "mouseAxis", code, ...(component ? { component } : {}), scale: 0.2,
});

/** Add Preset per Value: each writes controls for that Value, so no preset changes it. */
const AXIS_PRESETS: Record<"1d" | "2d", Array<{ id: string; label: string; description?: string; bindings: () => PresetBinding[] }>> = {
  "1d": [
    { id: "ad", label: "A / D", bindings: () => keyPair("KeyA", "KeyD") },
    { id: "arrows", label: "Left / Right Arrows", bindings: () => keyPair("ArrowLeft", "ArrowRight") },
    { id: "left-x", label: "Left Stick X", bindings: () => [stickAxis(0)] },
    { id: "mouse-x", label: "Mouse X", bindings: () => [mouseAxis("x")] },
  ],
  "2d": [
    { id: "wasd", label: "WASD", description: "Two-dimensional keyboard movement",
      bindings: () => [...keyPair("KeyA", "KeyD", "x"), ...keyPair("KeyS", "KeyW", "y")] },
    { id: "arrows", label: "Arrow Keys", description: "Two-dimensional keyboard movement",
      bindings: () => [...keyPair("ArrowLeft", "ArrowRight", "x"), ...keyPair("ArrowDown", "ArrowUp", "y")] },
    { id: "left", label: "Left Stick", bindings: () => [stickAxis(0, "x"), stickAxis(1, "y")] },
    { id: "right", label: "Right Stick", bindings: () => [stickAxis(2, "x"), stickAxis(3, "y")] },
    { id: "mouse", label: "Mouse", bindings: () => [mouseAxis("x", "x"), mouseAxis("y", "y")] },
  ],
};

function useInputDocument() {
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const activeDocumentId = useActiveDocumentId();
  const doc = useOpenDocument(documentId);
  const isAxis = doc?.ref.kind === "input-axis";
  const content = doc?.content;
  const asset = useMemo(
    () => normalizeInputAssetPayload(isAxis ? "InputAxis" : "InputAction", content),
    [isAxis, content],
  );
  /** `mergeKey` groups one scrub's edits into one undo entry. */
  const commit = (next: InputAssetPayload, mergeKey?: string) =>
    void (mergeKey
      ? applyAssetDocumentChange(documentId, { ...next }, mergeKey)
      : applyAssetDocumentChange(documentId, { ...next }));
  const patch = (id: string, changes: Partial<Binding>, field?: string) =>
    commit(
      {
        ...asset,
        bindings: asset.bindings.map((binding) =>
          binding.id === id ? { ...binding, ...changes } : binding,
        ),
      },
      field ? `input:binding:${id}:${field}` : undefined,
    );
  return {
    asset,
    isAxis,
    commit,
    patch,
    active: activeDocumentId === documentId,
  };
}

export function InputBindingsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { asset, isAxis, commit, patch, active } = useInputDocument();
  const { selectedId, select } = useInputAssetEditing();
  const [listening, setListening] = useState<string | null>(null);
  useEffect(() => {
    if (!listening) return;
    if (!active) {
      setListening(null);
      return;
    }
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.code === "Escape") {
        setListening(null);
        return;
      }
      const modifier = /^(Shift|Control|Alt|Meta)/.test(event.code);
      if (modifier && event.type === "keydown") return;
      if (!modifier && event.type === "keyup") return;
      patch(listening, {
        code: event.code,
        modifiers: {
          shift: event.shiftKey && !event.code.startsWith("Shift"),
          ctrl: event.ctrlKey && !event.code.startsWith("Control"),
          alt: event.altKey && !event.code.startsWith("Alt"),
          meta: event.metaKey && !event.code.startsWith("Meta"),
        },
      });
      setListening(null);
    };
    const cancel = () => setListening(null);
    window.addEventListener("keydown", capture, true);
    window.addEventListener("keyup", capture, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("keyup", capture, true);
      window.removeEventListener("blur", cancel);
    };
  }, [listening, patch, active]);
  const append = (bindings: Array<Omit<Binding, "id">>) => {
    const added = bindings.map((binding) => ({
      ...binding,
      id: crypto.randomUUID(),
    }));
    commit({ ...asset, bindings: [...asset.bindings, ...added] });
    select(added[0]?.id ?? null);
  };
  return (
    <PanelFrame
      className="input-asset-editor"
      data-testid="input-bindings-panel"
      toolbar={
        <>
          <SearchDropdown
            title="Add Control"
            items={isAxis ? DEVICES : ACTION_DEVICES}
            onSelect={(device) =>
              append([
                {
                  device: device as InputDevice,
                  code: "",
                  ...(isAxis ? { scale: 1 } : {}),
                },
              ])
            }
          >
            <EditButton size="sm" variant="outline">
              Add Control
            </EditButton>
          </SearchDropdown>
          {isAxis && (
            <SearchDropdown
              title="Add Preset"
              items={AXIS_PRESETS[asset.valueType === "2d" ? "2d" : "1d"].map(({ id, label, description }) => ({
                id, label, ...(description ? { description } : {}),
              }))}
              onSelect={(id) => {
                const preset = AXIS_PRESETS[asset.valueType === "2d" ? "2d" : "1d"].find((entry) => entry.id === id);
                if (!preset) return;
                // A preset only adds controls; the Value stays as it is.
                const bindings: Binding[] = preset.bindings().map((binding) => ({ id: crypto.randomUUID(), ...binding }));
                commit({ ...asset, bindings: [...asset.bindings, ...bindings] });
                select(bindings[0]?.id ?? null);
              }}
            >
              <EditButton size="sm" variant="outline">
                Add Preset
              </EditButton>
            </SearchDropdown>
          )}
        </>
      }
    >
      <div className="input-asset-editor flex flex-col gap-3 p-3">
        {isAxis && (
          <PropertyGrid
            rows={[
              {
                id: "dimensions",
                kind: "enum",
                label: "Value",
                value: asset.valueType,
                options: [
                  { value: "1d", label: "1D Number" },
                  { value: "2d", label: "2D X and Y" },
                ],
                onChange: (value) =>
                  commit({ ...asset, valueType: value === "2d" ? "2d" : "1d" }),
              },
            ]}
          />
        )}
        {asset.bindings.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No Controls</EmptyTitle>
              <EmptyDescription>
                Add a keyboard, mouse, gamepad or touch control
                {isAxis ? ", or start with a preset" : ""}.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="divide-y divide-border rounded-md border border-border">
            {asset.bindings.map((binding, index) => (
              <div
                key={binding.id}
                role="group"
                aria-label={`Control ${index + 1}`}
                aria-current={selectedId === binding.id ? "true" : undefined}
                tabIndex={0}
                className={cn(
                  "flex flex-wrap items-center gap-2 p-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  selectedId === binding.id
                    ? "bg-accent"
                    : index % 2 && "bg-[var(--list-stripe)]",
                )}
                onClick={() => select(binding.id)}
                onKeyDown={(event) => {
                  if (
                    event.target !== event.currentTarget ||
                    event.nativeEvent.isComposing ||
                    (event.key !== "Enter" && event.key !== " ")
                  )
                    return;
                  event.preventDefault();
                  select(binding.id);
                }}
              >
                <span className="text-sm">
                  {
                    DEVICES.find((device) => device.id === binding.device)
                      ?.label
                  }
                </span>
                {(["ctrl", "shift", "alt", "meta"] as const).some(
                  (modifier) => binding.modifiers?.[modifier],
                ) && (
                  <span className="text-xs">
                    {(["ctrl", "shift", "alt", "meta"] as const)
                      .filter((modifier) => binding.modifiers?.[modifier])
                      .map((modifier) =>
                        modifier === "ctrl"
                          ? "Ctrl"
                          : modifier === "meta"
                            ? "Cmd / Win"
                            : modifier[0].toUpperCase() + modifier.slice(1),
                      )
                      .join(" + ")}{" "}
                    +
                  </span>
                )}
                <BindingCodePicker
                  size="sm"
                  device={binding.device}
                  code={binding.code}
                  onChange={(code) => patch(binding.id, { code })}
                  data-testid={`input-control-${binding.id}`}
                />
                {binding.device === "key" && (
                  <EditButton
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      select(binding.id);
                      setListening(
                        listening === binding.id ? null : binding.id,
                      );
                    }}
                  >
                    {listening === binding.id
                      ? "Press a Key (Esc Cancels)"
                      : "Listen"}
                  </EditButton>
                )}
                {isAxis && (
                  <span className="text-xs text-muted-foreground">
                    {asset.valueType === "2d"
                      ? (binding.component ?? "x").toUpperCase()
                      : "Value"}{" "}
                    {(binding.digitalValue ?? binding.scale ?? 1) < 0
                      ? "Negative"
                      : "Positive"}
                  </span>
                )}
                <IconActionButton
                  edits
                  variant="ghost"
                  className="ml-auto pointer-coarse:min-w-[var(--touch-control)]"
                  label={`Duplicate Control ${index + 1}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    const copy = { ...structuredClone(binding), id: crypto.randomUUID() };
                    const bindings = [...asset.bindings];
                    bindings.splice(index + 1, 0, copy);
                    commit({ ...asset, bindings });
                    select(copy.id);
                  }}
                >
                  <CopyPlusIcon />
                </IconActionButton>
                <IconActionButton
                  edits
                  variant="ghost"
                  className="pointer-coarse:min-w-[var(--touch-control)]"
                  label={`Remove Control ${index + 1}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    commit({
                      ...asset,
                      bindings: asset.bindings.filter(
                        (entry) => entry.id !== binding.id,
                      ),
                    });
                    if (selectedId === binding.id) select(null);
                    if (listening === binding.id) setListening(null);
                  }}
                >
                  <Trash2Icon />
                </IconActionButton>
              </div>
            ))}
          </div>
        )}
        {listening ? (
          <p role="status" className="text-xs text-muted-foreground">
            Press a key or key combination. Escape or leaving this window cancels.
          </p>
        ) : null}
      </div>
    </PanelFrame>
  );
}

export function InputBindingDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { asset, isAxis, patch } = useInputDocument();
  const { selectedId } = useInputAssetEditing();
  const binding = asset.bindings.find((entry) => entry.id === selectedId);
  if (!binding)
    return (
      <PanelFrame>
        <p className="p-3 text-sm text-muted-foreground">
          Select a control in Bindings to edit its details.
        </p>
      </PanelFrame>
    );
  const rows: PropertyRow[] = [];
  if (binding.device === "key")
    for (const modifier of ["shift", "ctrl", "alt", "meta"] as const)
      rows.push({
        id: modifier,
        kind: "boolean",
        label: `${modifier === "ctrl" ? "Control" : modifier === "meta" ? "Command / Windows" : modifier[0].toUpperCase() + modifier.slice(1)} Required`,
        value: !!binding.modifiers?.[modifier],
        onChange: (value) =>
          patch(binding.id, {
            modifiers: { ...binding.modifiers, [modifier]: value },
          }),
      });
  if (isAxis) {
    if (asset.valueType === "2d")
      rows.push({
        id: "component",
        kind: "enum",
        label: "Direction",
        value: binding.component ?? "x",
        options: [
          { value: "x", label: "X (Horizontal)" },
          { value: "y", label: "Y (Vertical)" },
        ],
        onChange: (value) =>
          patch(binding.id, { component: value === "y" ? "y" : "x" }),
      });
    const digital =
      binding.device === "key" ||
      binding.device === "mouseButton" ||
      binding.device === "gamepadButton";
    rows.push({
      id: "scale",
      kind: "number",
      label: digital ? "Value When Held" : "Scale",
      description: binding.device === "mouseAxis"
        ? "Multiplies the pixels the mouse moved this tick: a movement, so do not multiply it by Delta Seconds. It adds unclamped, so a full stick and 40 pixels at Scale 0.2 read 9."
        : "A negative value moves in the opposite direction.",
      value: digital ? (binding.digitalValue ?? 1) : (binding.scale ?? 1),
      onChange: (value) =>
        patch(
          binding.id,
          digital ? { digitalValue: value } : { scale: value },
          digital ? "digitalValue" : "scale",
        ),
    });
    // How far the mouse moved is a distance: it has no Dead Zone.
    if (!digital && binding.device !== "mouseAxis")
      rows.push(
        {
          id: "deadZone",
          kind: "number",
          label: "Dead Zone",
          description: "Ignores small stick movements.",
          value: binding.deadZone ?? 0,
          min: 0,
          max: 1,
          onChange: (value) => patch(binding.id, { deadZone: value }, "deadZone"),
        },
      );
    if (!digital)
      rows.push({
        id: "sensitivity",
        kind: "number",
        label: "Sensitivity",
        value: binding.sensitivity ?? 1,
        onChange: (value) => patch(binding.id, { sensitivity: value }, "sensitivity"),
      });
    rows.push({
      id: "invert",
      kind: "boolean",
      label: "Invert",
      value: !!binding.invert,
      onChange: (value) => patch(binding.id, { invert: value }),
    });
  }
  return (
    <PanelFrame data-testid="input-details-panel">
      <div className="input-asset-editor flex flex-col gap-3 p-3">
        <PropertyGrid rows={rows} />
        {!rows.length && (
          <p className="text-sm text-muted-foreground">
            This control needs no additional settings.
          </p>
        )}
      </div>
    </PanelFrame>
  );
}
