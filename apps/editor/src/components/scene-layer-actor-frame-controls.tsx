import { AnchorGridControl, NestedMenu, NumericDragField, type NestedMenuItem } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  SCENE_LAYER_ANCHOR_LABELS,
  SCENE_LAYER_ANCHORS,
  SCENE_LAYER_SIZE_MODE_LABELS as SIZE_MODE_LABELS,
  SCENE_LAYER_SIZE_MODES,
  type SceneLayerActorDesign,
  type SceneLayerAnchor,
  type SceneLayerSizeMode,
} from "@haptic/core";
import { ChevronDownIcon, FrameIcon } from "lucide-react";
import { useEffect, useState } from "react";

const ROOT_PIVOT_OPTIONS = SCENE_LAYER_ANCHORS.map((anchor) => ({ value: anchor, label: SCENE_LAYER_ANCHOR_LABELS[anchor] }));

/**
 * SceneLayerActor Prefab island controls: how the orange frame is sized
 * (Fullscreen, Desired, Custom pixels, as a Scene Layer's Canvas Size) and
 * which frame point sits on the Prefab Root.
 */
export function SceneLayerActorFrameControls({
  design,
  disabled = false,
  onChange,
}: {
  design: SceneLayerActorDesign;
  disabled?: boolean;
  onChange: (next: SceneLayerActorDesign) => void;
}) {
  // A scrub previews locally and commits once, so one gesture is one undo entry.
  const [draft, setDraft] = useState(design.customSizePx);
  useEffect(() => setDraft(design.customSizePx), [design.customSizePx]);
  const commitSize = (size: { width: number; height: number }) => {
    setDraft(size);
    if (size.width !== design.customSizePx.width || size.height !== design.customSizePx.height) {
      onChange({ ...design, customSizePx: size });
    }
  };
  const items: NestedMenuItem[] = [
    {
      type: "radio-group",
      id: "frame-size",
      value: design.sizeMode,
      disabled,
      onValueChange: (value) => onChange({ ...design, sizeMode: value as SceneLayerSizeMode }),
      items: SCENE_LAYER_SIZE_MODES.map((mode) => ({
        id: mode,
        label: SIZE_MODE_LABELS[mode],
        value: mode,
        testId: `prefab-frame-size-${mode}`,
      })),
    },
    { type: "separator", id: "frame-separator" },
    {
      // The nine frame points as the Inspector's anchor grid, beside the menu like a submenu.
      type: "panel",
      id: "frame-root-pivot",
      label: "Root Pivot",
      disabled,
      testId: "prefab-frame-root-pivot",
      contentTestId: "prefab-frame-root-panel",
      content: (
        <AnchorGridControl
          options={ROOT_PIVOT_OPTIONS}
          value={design.rootAnchor}
          disabled={disabled}
          onChange={(value) => onChange({ ...design, rootAnchor: value as SceneLayerAnchor })}
          aria-label="Root Pivot"
          data-testid="prefab-frame-root"
        />
      ),
    },
  ];
  return (
    <>
      <NestedMenu
        items={items}
        size="chrome"
        align="end"
        contentTestId="prefab-frame-menu"
        contentClassName="w-max min-w-44 whitespace-nowrap"
        trigger={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            aria-label={`Frame: ${SIZE_MODE_LABELS[design.sizeMode]}`}
            data-testid="prefab-frame"
          />
        }
      >
        <FrameIcon />
        <span>{SIZE_MODE_LABELS[design.sizeMode]}</span>
        <ChevronDownIcon className="toolbar-island-caret" />
      </NestedMenu>
      {design.sizeMode === "custom" ? (
        <div className="flex w-44 items-center gap-0.5" data-testid="prefab-frame-custom-size">
          <NumericDragField
            label="W"
            aria-label="Custom Width"
            value={draft.width}
            min={1}
            sensitivity={1}
            precision={0}
            unit="px"
            disabled={disabled}
            onChange={(width) => setDraft((size) => ({ ...size, width }))}
            onDragEnd={(width) => commitSize({ ...draft, width })}
            data-testid="prefab-frame-custom-width"
          />
          <NumericDragField
            label="H"
            aria-label="Custom Height"
            value={draft.height}
            min={1}
            sensitivity={1}
            precision={0}
            unit="px"
            disabled={disabled}
            onChange={(height) => setDraft((size) => ({ ...size, height }))}
            onDragEnd={(height) => commitSize({ ...draft, height })}
            data-testid="prefab-frame-custom-height"
          />
        </div>
      ) : null}
    </>
  );
}
