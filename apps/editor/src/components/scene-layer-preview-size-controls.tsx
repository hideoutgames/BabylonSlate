import { NestedMenu, NumericDragField, type NestedMenuItem } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { ChevronDownIcon, MonitorSmartphoneIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { SceneLayerPreviewPreset, SceneLayerPreviewSize } from "../lib/editor-session-state";
import { SCENE_LAYER_PREVIEW_PRESETS } from "../lib/scene-layer-preview-size";

/**
 * A Scene Layer tab's Preview Size island control: the screen shape its viewport lays the layer out for (Canvas, the
 * aspect presets, or Custom pixels), so elements show where their anchors put them. Session state only. While it is
 * not Canvas the viewport only outlines top-level elements, and the control says View Only.
 */
export function SceneLayerPreviewSizeControls({
  size,
  disabled = false,
  onChange,
}: {
  size: SceneLayerPreviewSize;
  disabled?: boolean;
  onChange: (next: SceneLayerPreviewSize) => void;
}) {
  // A scrub previews locally and applies once at its end.
  const [draft, setDraft] = useState(size.custom);
  useEffect(() => setDraft(size.custom), [size.custom]);
  const commitCustom = (custom: { width: number; height: number }) => {
    setDraft(custom);
    if (custom.width !== size.custom.width || custom.height !== size.custom.height) onChange({ ...size, custom });
  };
  const label = SCENE_LAYER_PREVIEW_PRESETS.find((preset) => preset.id === size.preset)?.label ?? "Canvas";
  const items: NestedMenuItem[] = [{
    type: "radio-group",
    id: "preview-size",
    value: size.preset,
    disabled,
    onValueChange: (value) => onChange({ ...size, preset: value as SceneLayerPreviewPreset }),
    items: SCENE_LAYER_PREVIEW_PRESETS.map((preset) => ({
      id: preset.id,
      label: preset.label,
      value: preset.id,
      testId: `scene-layer-preview-size-${preset.id.replace(":", "x")}`,
    })),
  }];
  return (
    <>
      <NestedMenu
        items={items}
        size="chrome"
        align="end"
        contentTestId="scene-layer-preview-size-menu"
        contentClassName="w-max min-w-32 whitespace-nowrap"
        trigger={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            aria-label={`Preview Size: ${label}`}
            data-testid="scene-layer-preview-size"
          />
        }
      >
        <MonitorSmartphoneIcon />
        <span>{label}</span>
        <ChevronDownIcon className="toolbar-island-caret" />
      </NestedMenu>
      {size.preset === "custom" ? (
        <div className="flex w-44 items-center gap-0.5" data-testid="scene-layer-preview-size-custom">
          <NumericDragField
            label="W"
            aria-label="Preview Width"
            value={draft.width}
            min={1}
            sensitivity={1}
            precision={0}
            unit="px"
            disabled={disabled}
            onChange={(width) => setDraft((current) => ({ ...current, width }))}
            onDragEnd={(width) => commitCustom({ ...draft, width })}
            data-testid="scene-layer-preview-size-width"
          />
          <NumericDragField
            label="H"
            aria-label="Preview Height"
            value={draft.height}
            min={1}
            sensitivity={1}
            precision={0}
            unit="px"
            disabled={disabled}
            onChange={(height) => setDraft((current) => ({ ...current, height }))}
            onDragEnd={(height) => commitCustom({ ...draft, height })}
            data-testid="scene-layer-preview-size-height"
          />
        </div>
      ) : null}
      {size.preset !== "canvas" ? (
        // Live state the user must see: top-level elements cannot be moved or resized while previewing another shape.
        <span className="px-1 text-xs text-muted-foreground" data-testid="scene-layer-preview-size-status">View Only</span>
      ) : null}
    </>
  );
}
