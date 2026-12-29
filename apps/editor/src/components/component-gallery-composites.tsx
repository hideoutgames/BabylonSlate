import type { AssetLoadingPolicy } from "@haptic/core";
import { useRef, useState } from "react";
import { MinusIcon, PlusIcon } from "lucide-react";
import {
  AssetCreateProvider,
  type AssetCreateApi,
  AssetPicker,
  AssetOpenProvider,
  AssetPickerControl,
  AtlasTileGrid,
  Collision2DOverlay,
  Collision2DShapeList,
  useCollision2DSelection,
  type AtlasTileGridHandle,
  type AtlasTileMark,
  BindingCodePicker,
  ClassPicker,
  SceneActorPicker,
  NamedListEditor,
  EntryListEditor,
  ArrayProperty,
  DisclosureSection,
  NamePromptDialog,
  AddMemberMenu,
  NumericDragField,
  PanelFrame,
  ParameterListEditor,
  AssetLoadingField,
  PinListEditor,
  CLASS_PIN_PICKER_TYPES,
  PinTypePicker,
  ValueButton,
  VariableTypeFields,
  PropertyGrid,
  CurveEditor,
  SearchDialog,
  SearchDropdown,
  MultilineTextField,
  CommitTextInput,
  WindowedList,
  useTwoLineRowHeight,
  TypeColorMark,
  TYPE_VISUAL_ICON_TILE_SIZE,
  TypeVisualIcon,
  assetRowIdentity,
  classRowIdentity,
  resolveTypeVisual,
  selectedPickerIdentity,
  type CurveKey,
  type ParameterRow,
  type PinListRow,
  type PinPickerType,
  type CurveEditorValue,
  type PropertyRow,
  type RangeFieldValue,
  type VariableTypeFieldsValue,
} from "@haptic/editor-kit";
import { ensureTilesetTiles, normalizeTilesetPayload, type Collision2D } from "@haptic/assets";
import { ASSET_COLOR_VAR, PIN_COLOR_VAR } from "@haptic/ui/lib/data-types";
import { Button } from "@haptic/ui/components/button";
import {
  Field,
  FieldGroup,
  FieldLabel,
} from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { GalleryTreeExample } from "./component-gallery-tree";
import { GalleryAlignmentAndMargin } from "./component-gallery-alignment";
import { GalleryModuleStack, GalleryParticleFields } from "./component-gallery-particles";
import {
  GalleryCatalogCards,
  GalleryNestedMenus,
  GallerySourceControlMarkers,
  GalleryToolbarOverflow,
} from "./component-gallery-menus";

/** Demo creation for the picker Create New rows; resolves to existing gallery entries. */
const GALLERY_ASSET_CREATE: AssetCreateApi = {
  canCreate: (type) => type === "Material",
  typeLabel: (type) => type,
  createAsset: async () => "gallery-material",
  createClass: async () => "MyGame",
};

/** The shared 2D collision editor: the overlay over a host image and the Inspector's shape list, sharing a selection. */
function GalleryCollision2D() {
  const [shapes, setShapes] = useState<Collision2D>(() => [
    { kind: "box", x: 0.1, y: 0.5, width: 0.8, height: 0.4, blocks: "physicsAndLight" },
    { kind: "polygon", points: [{ x: 0.2, y: 0.4 }, { x: 0.5, y: 0.1 }, { x: 0.8, y: 0.4 }], blocks: "light" },
    { kind: "circle", x: 0.8, y: 0.2, radius: 0.1, blocks: "physics" },
  ]);
  const [selected, select] = useCollision2DSelection("gallery:collision-2d");
  const pixels = { width: 64, height: 64 };
  return (
    <div className="flex flex-wrap gap-3 rounded-lg border border-border p-3" data-testid="gallery-collision-2d">
      <div className="relative size-40 rounded-md bg-muted">
        <Collision2DOverlay shapes={shapes} selected={selected} onSelect={select} onChange={setShapes} pixels={pixels} data-testid="gallery-collision-2d-overlay" />
      </div>
      <div className="w-64">
        <Collision2DShapeList shapes={shapes} selected={selected} onSelect={select} onChange={setShapes} pixels={pixels} data-testid="gallery-collision-2d-shapes" />
      </div>
    </div>
  );
}

function GalleryDisclosure() {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureSection title="Rendering Overrides" open={open} onOpenChange={setOpen} data-testid="gallery-disclosure">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="gallery-disclosure-value">Shadow Distance</FieldLabel>
          <Input id="gallery-disclosure-value" defaultValue="200" />
        </Field>
      </FieldGroup>
    </DisclosureSection>
  );
}

/** A Signature choice for the gallery's Delegate rows. */
const GALLERY_DELEGATE_SIGNATURES = [
  {
    id: "Enemy::On Damaged",
    label: "On Damaged",
    description: "Enemy",
    signature: [{ typeId: "float" }, { typeId: "object", typeClassId: "Actor" }],
    parameterNames: ["Damage", "Instigator"],
  },
];

/** Dims tile 2, as the Autotiles sheet dims tiles of other autotiles. */
/** The gallery atlas dims its second tile, as the Autotiles sheet dims tiles of other sets. */
const GALLERY_ATLAS_MARKS: ReadonlyMap<number, AtlasTileMark> = new Map([[2, "dim"]]);

export function GalleryComposites() {
  const twoLineRowHeight = useTwoLineRowHeight();
  const [position, setPosition] = useState<[number, number, number]>([0, 1, 0]);
  const [scale, setScale] = useState<[number, number, number]>([1, 2, 1]);
  const [scaleLinked, setScaleLinked] = useState(false);
  const [speed, setSpeed] = useState(4);
  const [friction, setFriction] = useState(0.5);
  const [physicsLayer, setPhysicsLayer] = useState(1);
  const [visible, setVisible] = useState(true);
  const [tint, setTint] = useState<[number, number, number]>([1, 0, 0]);
  const [shadowDistance, setShadowDistance] = useState<number>();
  const [lifetimeRange, setLifetimeRange] = useState<[number, number]>([0.8, 1.2]);
  const [spawnCount, setSpawnCount] = useState<RangeFieldValue>({ Min: 2, Max: 5 });
  const [spawnArea, setSpawnArea] = useState<RangeFieldValue>({ Min: { x: -5, y: 0, z: -5 }, Max: { x: 5, y: 2, z: 5 } });
  const galleryKey = (Time: number, Value: unknown, Interpolation = "auto", tangent: unknown = 0) =>
    ({ Time, Value, Interpolation, ArriveTangent: tangent, LeaveTangent: tangent });
  const [damageFalloff, setDamageFalloff] = useState<CurveEditorValue>({
    Keys: [galleryKey(0, 100), galleryKey(2, 70), galleryKey(4, 55, "custom", -11.2)], Before: "constant", After: "constant",
  });
  const zero3 = { x: 0, y: 0, z: 0 };
  const [sway, setSway] = useState<CurveEditorValue>({
    Keys: [galleryKey(0, zero3, "auto", zero3), galleryKey(1, { x: -0.4, y: 0.2, z: 0 }, "auto", zero3), galleryKey(2, zero3, "auto", zero3)],
    Before: "cycle", After: "cycle",
  });
  const zero4 = { x: 0, y: 0, z: 0, w: 0 };
  const [tintOverLife, setTintOverLife] = useState<CurveEditorValue>({
    Keys: [galleryKey(0, { x: 1, y: 0.9, z: 0.6, w: 1 }, "linear", zero4), galleryKey(0.45, { x: 1, y: 0.6, z: 0.24, w: 1 }, "linear", zero4), galleryKey(1, { x: 0.3, y: 0.1, z: 0.1, w: 0 }, "linear", zero4)],
    Before: "constant", After: "constant",
  });
  const [notes, setNotes] = useState("Tint for the fire particles.\nFades out at the end of life.");
  const [fadeCurve, setFadeCurve] = useState<CurveKey[]>([
    { t: 0, value: 1 },
    { t: 1, value: 0 },
  ]);
  const [startColor, setStartColor] = useState<[number, number, number, number]>([
    1, 0.54, 0, 0.8,
  ]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [classPickerOpen, setClassPickerOpen] = useState(false);
  const [atlasTileId, setAtlasTileId] = useState(1);
  const [atlasHoverId, setAtlasHoverId] = useState(0);
  const atlasRef = useRef<AtlasTileGridHandle>(null);
  const [sceneActorPickerOpen, setSceneActorPickerOpen] =
    useState(false);
  const [namePromptOpen, setNamePromptOpen] = useState(false);
  const [layers, setLayers] = useState(["Default", "Foreground"]);
  const [entryItems, setEntryItems] = useState(["One", "Two"]);
  const [rating, setRating] = useState(4);
  const [arrayItems, setArrayItems] = useState(["foreground"]);
  const [parameters, setParameters] = useState<ParameterRow[]>([
    { id: "gallery-amount", name: "amount", type: "float" },
  ]);
  const [pinType, setPinType] = useState<PinPickerType>("float");
  const [variableType, setVariableType] = useState<VariableTypeFieldsValue>({
    typeId: "float",
    container: "single",
  });
  const [loading, setLoading] = useState<AssetLoadingPolicy>("soft");
  const [bindingCode, setBindingCode] = useState("Space");
  const [pins, setPins] = useState<PinListRow[]>([
    { id: "gallery-hit", name: "hit", type: "bool", direction: "out" },
    {
      id: "gallery-target",
      name: "target",
      type: "object",
      direction: "in",
      typeClassId: "Actor",
    },
  ]);
  const [selectedPinId, setSelectedPinId] = useState<string | null>("gallery-target");
  const [markup, setMarkup] = useState("[color=green]Hello[/color]");
  const [paletteName, setPaletteName] = useState("Warm Colors");

  const rows: PropertyRow[] = [
    {
      kind: "text",
      id: "gallery-entry-id",
      label: "Entry ID",
      value: "first-tint",
      readOnly: true,
      onChange: () => {},
    },
    {
      kind: "vector3",
      id: "gallery-position",
      label: "Position",
      value: position,
      defaultValue: [0, 0, 0],
      onChange: (value) => setPosition([value[0], value[1], value[2]]),
    },
    {
      kind: "vector3",
      id: "gallery-scale",
      label: "Scale",
      value: scale,
      defaultValue: [1, 1, 1],
      linked: scaleLinked,
      onLinkedChange: setScaleLinked,
      onChange: (value) => setScale([value[0], value[1], value[2]]),
    },
    {
      kind: "number",
      id: "gallery-speed",
      label: "Speed",
      value: speed,
      defaultValue: 4,
      sensitivity: 0.05,
      onChange: setSpeed,
    },
    {
      kind: "slider",
      id: "gallery-friction",
      label: "Friction",
      value: friction,
      defaultValue: 0.5,
      min: 0,
      max: 1,
      onChange: setFriction,
    },
    {
      kind: "flags",
      id: "gallery-layer",
      label: "Layer",
      value: physicsLayer,
      defaultValue: 1,
      bitCount: 4,
      labels: ["Default", "Player", "World", "UI"],
      onChange: setPhysicsLayer,
    },
    {
      kind: "boolean",
      id: "gallery-visible",
      label: "Visible",
      value: visible,
      defaultValue: true,
      onChange: setVisible,
    },
    {
      kind: "color",
      id: "gallery-tint",
      label: "Tint",
      value: tint,
      defaultValue: [1, 0, 0],
      onChange: setTint,
    },
    // Follows a value set elsewhere: greyed until edited, then with Reset.
    {
      kind: "number",
      id: "gallery-shadow-distance",
      label: "Shadow Distance",
      value: shadowDistance ?? 200,
      defaultValue: 200,
      inherits: true,
      overridden: shadowDistance !== undefined,
      onReset: () => setShadowDistance(undefined),
      onChange: setShadowDistance,
    },
    {
      kind: "range",
      id: "gallery-lifetime-range",
      label: "Lifetime",
      unit: "s",
      value: lifetimeRange,
      defaultValue: [0.8, 1.2],
      min: 0.01,
      onChange: setLifetimeRange,
    },
    {
      kind: "value-range",
      id: "gallery-spawn-count",
      label: "Spawn Count",
      rangeKind: "int",
      value: spawnCount,
      defaultValue: { Min: 0, Max: 1 },
      onChange: setSpawnCount,
    },
    {
      kind: "value-range",
      id: "gallery-spawn-area",
      label: "Spawn Area",
      rangeKind: "vec3",
      value: spawnArea,
      defaultValue: { Min: { x: 0, y: 0, z: 0 }, Max: { x: 0, y: 0, z: 0 } },
      onChange: setSpawnArea,
    },
    {
      kind: "value-curve",
      id: "gallery-damage-falloff",
      label: "Damage Falloff",
      curveKind: "float",
      value: damageFalloff,
      onChange: setDamageFalloff,
    },
    {
      kind: "value-curve",
      id: "gallery-sway",
      label: "Sway",
      curveKind: "vec3",
      value: sway,
      onChange: setSway,
    },
    {
      kind: "value-curve",
      id: "gallery-tint-over-life",
      label: "Tint Over Life",
      curveKind: "color",
      value: tintOverLife,
      onChange: setTintOverLife,
    },
    {
      kind: "text",
      id: "gallery-notes",
      label: "Notes",
      multiline: true,
      value: notes,
      onChange: () => {},
      onCommit: setNotes,
    },
    {
      kind: "curve",
      id: "gallery-fade",
      label: "Fade",
      value: fadeCurve,
      defaultValue: [
        { t: 0, value: 1 },
        { t: 1, value: 0 },
      ],
      valueMin: 0,
      valueMax: 1,
      onChange: setFadeCurve,
    },
    {
      kind: "color4",
      id: "gallery-start-color",
      label: "Start Color",
      value: startColor,
      defaultValue: [1, 1, 1, 1],
      onChange: setStartColor,
    },
    {
      kind: "enum",
      id: "gallery-mode",
      label: "Viewport Mode",
      value: "3d",
      options: [
        { value: "3d", label: "3D" },
        { value: "2d", label: "2D" },
      ],
      onChange: () => {},
    },
    {
      kind: "asset",
      id: "gallery-mesh",
      label: "Mesh",
      value: "gallery-asset",
      placeholder: "None",
      onPick: () => setPickerOpen(true),
      onChange: () => {},
      ...assetRowIdentity({ name: "Rock", type: "Model" }),
    },
    {
      kind: "asset",
      id: "gallery-texture",
      label: "Texture",
      value: "gallery-texture",
      placeholder: "None",
      onPick: () => setPickerOpen(true),
      onChange: () => {},
      ...assetRowIdentity({ name: "Grass", type: "Texture" }),
    },
    {
      // A label tooltip (LabelHint), and visible live status and error text.
      kind: "number",
      id: "gallery-lag",
      label: "Max Lag Distance",
      value: 0,
      description: "0 means unlimited.",
      status: "Unlimited while Location Lag is off.",
      onChange: () => {},
    },
    {
      kind: "text",
      id: "gallery-name",
      label: "Name",
      value: "Health",
      error: "Another field is already named Health.",
      onChange: () => {},
    },
    {
      // A host-rendered control, as an extension's property editor is: Reset restores the default.
      kind: "custom",
      id: "gallery-rating",
      label: "Rating",
      value: rating,
      defaultValue: 3,
      onChange: (next) => setRating(Number(next)),
      render: ({ id, disabled }) => (
        <div id={id} className="flex gap-1">
          {[1, 2, 3, 4, 5].map((star) => (
            <Button key={star} size="icon-xs" variant={star <= rating ? "default" : "ghost"} disabled={disabled}
              aria-label={`${star} Stars`} onClick={() => setRating(star)}>
              {star}
            </Button>
          ))}
        </div>
      ),
    },
  ];

  return (
    <AssetOpenProvider
      value={{
        canOpen: (guid) => guid === "gallery-texture",
        openAsset: () => {},
      }}
    >
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-border">
        <PanelFrame title="Property grid" data-testid="gallery-property-grid">
          <PropertyGrid rows={rows} />
        </PanelFrame>
      </div>
      <div className="rounded-lg border border-border">
        <PanelFrame
          title="Property grid (horizontal)"
          data-testid="gallery-property-grid-horizontal"
        >
          <PropertyGrid
            orientation="horizontal"
            readOnly
            rows={[
              {
                kind: "text",
                id: "gallery-inspect-name",
                label: "Name",
                value: "Hero",
                onChange: () => {},
              },
              {
                kind: "number",
                id: "gallery-inspect-health",
                label: "Health",
                value: 10,
                onChange: () => {},
              },
              {
                kind: "info",
                id: "gallery-inspect-keys",
                label: "Keys",
                value: "3",
              },
            ]}
          />
        </PanelFrame>
      </div>
      <GalleryAlignmentAndMargin />
      <div className="rounded-lg border border-border">
        <PanelFrame title="Curve editor (window)" data-testid="gallery-curve-window">
          <div className="h-[420px]">
            <CurveEditor layout="window" kind="color" aria-label="Tint Over Life" value={tintOverLife}
              onChange={setTintOverLife} fitShortcut="F" data-testid="gallery-curve-window-editor" />
          </div>
        </PanelFrame>
      </div>
      <div className="rounded-lg border border-border">
        <PanelFrame
          title="Atlas tile grid"
          data-testid="gallery-atlas-tile-grid"
          toolbar={
            <>
              <span className="text-xs text-muted-foreground tabular-nums" data-testid="gallery-atlas-hover">
                {atlasHoverId > 0 ? `Hover: Tile ${atlasHoverId}` : "Hover: None"}
              </span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom Out" onClick={() => atlasRef.current?.zoomBy(0.8)}>
                <MinusIcon />
              </Button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom In" onClick={() => atlasRef.current?.zoomBy(1.25)}>
                <PlusIcon />
              </Button>
            </>
          }
        >
          <div className="h-48">
            <AtlasTileGrid
              ref={atlasRef}
              tileset={ensureTilesetTiles(
                normalizeTilesetPayload({
                  atlasWidth: 32,
                  atlasHeight: 16,
                  tileWidth: 16,
                  tileHeight: 16,
                  tiles: [
                    { id: 1, collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }] },
                    { id: 2, collision: [{ kind: "circle", x: 0.5, y: 0.5, radius: 0.3, blocks: "light" }] },
                  ],
                }),
              )}
              imageUrl={null}
              selectedId={atlasTileId}
              onSelect={setAtlasTileId}
              panZoom
              onTileHover={setAtlasHoverId}
              cellMarks={GALLERY_ATLAS_MARKS}
              data-testid="gallery-atlas"
            />
          </div>
        </PanelFrame>
      </div>
      <GalleryCollision2D />
      <div className="rounded-lg border border-border">
        <PanelFrame title="Parameter list" data-testid="gallery-parameter-list">
          <ParameterListEditor rows={parameters} onChange={setParameters} />
        </PanelFrame>
      </div>
      <div className="rounded-lg border border-border p-3" data-testid="gallery-pin-type-picker">
        <div className="mb-2 text-sm font-medium">Pin Type Picker</div>
        <PinTypePicker value={pinType} onChange={setPinType} />
      </div>
      <div className="rounded-lg border border-border p-3" data-testid="gallery-value-button">
        <div className="mb-2 text-sm font-medium">Value Button</div>
        <ValueButton variant="outline" size="sm" aria-label="Parent Class">Actor</ValueButton>
      </div>
      <div className="rounded-lg border border-border p-3" data-testid="gallery-variable-type-fields">
        <div className="mb-2 text-sm font-medium">Variable Type Fields</div>
        <VariableTypeFields
          value={variableType}
          onChange={setVariableType}
          types={CLASS_PIN_PICKER_TYPES}
          delegateSignatures={GALLERY_DELEGATE_SIGNATURES}
        />
      </div>
      <div className="rounded-lg border border-border p-3" data-testid="gallery-asset-loading-field">
        <div className="mb-2 text-sm font-medium">Asset Loading Field</div>
        <AssetLoadingField value={loading} onChange={setLoading} data-testid="gallery-asset-loading" />
      </div>
      <div className="rounded-lg border border-border p-3" data-testid="gallery-binding-code-picker">
        <div className="mb-2 text-sm font-medium">Binding Code Picker</div>
        <BindingCodePicker
          device="key"
          code={bindingCode}
          onChange={setBindingCode}
          data-testid="gallery-binding-code"
        />
      </div>
      <div className="rounded-lg border border-border">
        <PanelFrame title="Pin list" data-testid="gallery-pin-list">
          <PinListEditor
            rows={pins}
            onChange={setPins}
            selectedId={selectedPinId}
            onSelect={setSelectedPinId}
            showDirection
            types={CLASS_PIN_PICKER_TYPES}
            delegateSignatures={GALLERY_DELEGATE_SIGNATURES}
            classEntries={[
              { id: "Actor", name: "Actor", group: "Engine" },
              { id: "MyGame", name: "My Game", group: "Project" },
            ]}
          />
        </PanelFrame>
      </div>
      <div className="rounded-lg border border-border p-3" data-testid="gallery-data-types">
        <div className="mb-2 text-sm font-medium">Data Types</div>
        <div className="flex flex-wrap gap-3">
          <TypeColorMark colorVar={PIN_COLOR_VAR.bool} label="Bool" />
          <TypeColorMark colorVar={PIN_COLOR_VAR.delegate} shape="square" label="Delegate" />
          <TypeColorMark colorVar={PIN_COLOR_VAR.float} label="Float" />
          <TypeColorMark colorVar={PIN_COLOR_VAR.vector} label="Vector" />
          <TypeColorMark colorVar={PIN_COLOR_VAR.object} label="Object" />
          <TypeColorMark colorVar={ASSET_COLOR_VAR.renderTarget} label="Render Target" />
          <TypeColorMark colorVar={ASSET_COLOR_VAR.class} label="Class" />
          <TypeColorMark colorVar={ASSET_COLOR_VAR.folder} label="Folder" />
        </div>
      </div>
      <div
        className="rounded-lg border border-border p-3"
        data-testid="gallery-type-visuals"
      >
        <div className="mb-2 text-sm font-medium">Type Visuals</div>
        <div className="flex flex-wrap items-end gap-6">
          <div className="flex flex-col items-center gap-1">
            <TypeVisualIcon
              visual={resolveTypeVisual({ assetType: "Scene" })}
              data-testid="gallery-type-visual-chrome"
            />
            <span className="text-[10px] text-muted-foreground">Chrome 16</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <TypeVisualIcon
              visual={resolveTypeVisual({ assetType: "Texture" })}
              size={TYPE_VISUAL_ICON_TILE_SIZE}
              data-testid="gallery-type-visual-tile"
            />
            <span className="text-[10px] text-muted-foreground">Tile 40</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <TypeVisualIcon
              visual={resolveTypeVisual({
                assetType: "Class",
                parentClass: "Actor",
              })}
              size={TYPE_VISUAL_ICON_TILE_SIZE}
            />
            <span className="text-[10px] text-muted-foreground">Class tile</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <TypeVisualIcon
              visual={resolveTypeVisual({ assetType: "AnimationGraph3D" })}
              size={TYPE_VISUAL_ICON_TILE_SIZE}
              data-testid="gallery-type-visual-animation-graph"
            />
            <span className="text-[10px] text-muted-foreground">Animation Graph</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <TypeVisualIcon
              visual={resolveTypeVisual({ assetType: "BehaviourTree" })}
              size={TYPE_VISUAL_ICON_TILE_SIZE}
              data-testid="gallery-type-visual-behaviour-tree"
            />
            <span className="text-[10px] text-muted-foreground">Behaviour Tree</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <TypeVisualIcon
              visual={resolveTypeVisual({ assetType: "Model" })}
              size={TYPE_VISUAL_ICON_TILE_SIZE}
              data-testid="gallery-type-visual-model"
            />
            <span className="text-[10px] text-muted-foreground">Model</span>
          </div>
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-2" data-testid="gallery-tree-examples">
        <GalleryTreeExample />
        <GalleryTreeExample touch />
      </div>
      <div className="h-40 overflow-hidden rounded-lg border border-border">
        <PanelFrame title="Windowed list" data-testid="gallery-windowed-list">
          <ScrollArea className="h-full p-2">
            <WindowedList
              itemCount={80}
              rowHeight={twoLineRowHeight}
            >
              {(index) => (
                <div className="flex h-full items-center text-sm">
                  Row {index + 1}
                </div>
              )}
            </WindowedList>
          </ScrollArea>
        </PanelFrame>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40">
          <NumericDragField
            label="Drag"
            value={speed}
            onChange={setSpeed}
            data-testid="gallery-numeric-drag"
          />
        </div>
        <Button variant="outline" onClick={() => setSearchOpen(true)}>
          Open search dialog
        </Button>
        <SearchDropdown
          title="Tile Palette"
          items={[
            { id: "0", label: "Empty", description: "Tile 0" },
            { id: "1", label: "Tile 1", description: "Full" },
          ]}
          onSelect={() => {}}
          data-testid="gallery-search-dropdown"
        >
          <Button variant="outline">Open search dropdown</Button>
        </SearchDropdown>
        <div className="w-full max-w-md">
          <Field>
            {/* The editor opens the value in a Text Editor tab; the gallery has no tabs, so the button does nothing. */}
            <MultilineTextField
              id="gallery-multiline-text"
              label="Markup"
              hint="Inline at a fixed height; the button beside the label opens the value in its own tab."
              markup
              value={markup}
              onChange={setMarkup}
              onOpenInTab={() => {}}
              data-testid="gallery-multiline-text"
            />
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="gallery-commit-text">Palette Name</FieldLabel>
            <CommitTextInput id="gallery-commit-text" value={paletteName} onCommit={(text) => { if (text.trim()) setPaletteName(text.trim()); }} data-testid="gallery-commit-text" />
          </Field>
        </div>
        <Button variant="outline" className="h-auto" onClick={() => setPickerOpen(true)}>
          {selectedPickerIdentity(
            assetRowIdentity({ name: "Rock", type: "Model" }),
            "Open asset picker",
          )}
        </Button>
        <AssetPickerControl value="gallery-texture">
          <Button
            variant="outline"
            className="h-auto"
            data-testid="gallery-texture-picker"
            onClick={() => setPickerOpen(true)}
          >
            {selectedPickerIdentity(
              assetRowIdentity({ name: "Grass", type: "Texture" }),
              "Open asset picker",
            )}
          </Button>
        </AssetPickerControl>
        <Button variant="outline" className="h-auto" onClick={() => setClassPickerOpen(true)}>
          {selectedPickerIdentity(
            classRowIdentity({ id: "MyGame", name: "My Game" }),
            "Open class picker",
          )}
        </Button>
        <Button
          variant="outline"
          className="h-auto"
          onClick={() => setSceneActorPickerOpen(true)}
        >
          {selectedPickerIdentity(
            {
              displayLabel: "Hero",
              displayType: "Player",
              visual: { classId: "Player", family: "class" },
            },
            "Open scene actor picker",
          )}
        </Button>
        <Button variant="outline" onClick={() => setNamePromptOpen(true)}>
          Open name prompt
        </Button>
        <AddMemberMenu
          items={[
            {
              id: "interface:g:Apply Damage",
              name: "Apply Damage",
              description: "Interface: Damageable",
              overwritten: false,
              kind: "interface",
            },
          ]}
          onCreateEmpty={() => {}}
          onPick={() => {}}
          data-testid="gallery-add-member-menu"
        >
          <Button variant="outline">Open add function menu</Button>
        </AddMemberMenu>
      </div>
      <GalleryNestedMenus />
      <GallerySourceControlMarkers />
      <GalleryToolbarOverflow />
      <GalleryCatalogCards />
      <GalleryDisclosure />
      <GalleryModuleStack />
      <GalleryParticleFields />
      <div className="rounded-lg border border-border p-3">
        <NamedListEditor
          title="Named List"
          values={layers}
          onChange={setLayers}
          data-testid="gallery-named-list"
        />
      </div>
      <div className="rounded-lg border border-border p-3">
        <EntryListEditor
          title="Entry List"
          items={entryItems}
          onChange={setEntryItems}
          onCreate={() => "New"}
          addLabel="Add Item"
          data-testid="gallery-entry-list"
          renderItemHeader={({ index }) => (
            <span className="truncate text-sm">Entry {index + 1}</span>
          )}
          renderItem={({ item, index, onChange }) => (
            <Input
              value={item}
              onChange={(event) => onChange(event.target.value)}
              data-testid={`gallery-entry-${index}`}
            />
          )}
        />
      </div>
      <div className="rounded-lg border border-border p-3">
        <ArrayProperty
          label="Array Property" value={arrayItems} onChange={setArrayItems}
          options={[
            { id: "background", label: "Background", value: "background" },
            { id: "foreground", label: "Foreground", value: "foreground" },
            { id: "overlay", label: "Overlay", value: "overlay" },
          ]}
          unique defaultValue={[]} emptyLabel="No Layers"
          description="Each layer can appear once. Add, replace, reorder, or remove entries."
          data-testid="gallery-array-property"
        />
      </div>
      <SearchDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
        title="Add Component"
        items={[
          { id: "mesh", label: "MeshComponent", description: "Renderable mesh" },
          { id: "camera", label: "CameraComponent", description: "Scene camera" },
          ...Array.from({ length: 18 }, (_, index) => ({
            id: `extra-${index}`,
            label: `Gallery Item ${index}`,
            description: "Overflow row",
          })),
        ]}
        onSelect={() => {}}
        data-testid="gallery-search-dialog"
      />
      <AssetCreateProvider value={GALLERY_ASSET_CREATE}>
        <AssetPicker
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          assets={[
            { guid: "gallery-asset", name: "Rock", type: "Model" },
            { guid: "gallery-material", name: "Stone", type: "Material" },
          ]}
          allowedTypes={["Material"]}
          onPick={() => {}}
          data-testid="gallery-asset-picker"
        />
        <ClassPicker
          open={classPickerOpen}
          onOpenChange={setClassPickerOpen}
          classes={[
            { id: "GameInstance", name: "Game Instance", group: "Engine" },
            { id: "MyGame", name: "My Game", group: "Project" },
          ]}
          createBaseClass="GameInstance"
          onPick={() => {}}
          data-testid="gallery-class-picker"
        />
      </AssetCreateProvider>
      <SceneActorPicker
        open={sceneActorPickerOpen}
        onOpenChange={setSceneActorPickerOpen}
        actors={[
          { actorId: "hero", actorName: "Hero", classId: "Player", group: "Camera Actors" },
          { actorId: "lamp", actorName: "Lamp", classId: "Actor", group: "Other Actors" },
        ]}
        onPick={() => {}}
        data-testid="gallery-scene-actor-picker"
      />
      <NamePromptDialog
        open={namePromptOpen}
        onOpenChange={setNamePromptOpen}
        title="Add Variable"
        label="Variable Name"
        onSubmit={() => {}}
        data-testid="gallery-name-prompt"
      />
    </div>
    </AssetOpenProvider>
  );
}
