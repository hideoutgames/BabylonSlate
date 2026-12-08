import { useState } from "react";

import {
  CatalogCard,
  CatalogCardGrid,
  CatalogResultRow,
  CatalogSection,
  ContextMenuOverlay,
  NestedMenu,
  ToolbarOverflow,
  ToolbarOverflowItem,
  ToolbarOverflowMenu,
  ToolbarOverflowTrack,
  TypeVisualIcon,
  resolveTypeVisual,
  useContextMenu,
  type NestedMenuItem,
  PhosphorPuzzlePieceIcon,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { LockBadge, LockGlyph, StatusMarker } from "./source-control-markers";
import { DocumentTitle } from "./document-title";

const GALLERY_NESTED_ITEMS: NestedMenuItem[] = [
  { id: "rename", label: "Rename", shortcut: "F2", onSelect: () => {} },
  { id: "implemented", label: "On Begin Overlap", muted: true, onSelect: () => {} },
  {
    id: "view",
    type: "radio-group",
    value: "pbr",
    closeOnClick: false,
    onValueChange: () => {},
    items: [
      { id: "pbr", label: "PBR", value: "pbr" },
      { id: "unlit", label: "Unlit", value: "unlit" },
    ],
  },
  {
    id: "more",
    type: "submenu",
    label: "More",
    items: [
      { id: "duplicate", label: "Duplicate", shortcut: "Mod+D", onSelect: () => {} },
      {
        id: "export",
        type: "submenu",
        label: "Export",
        items: [{ id: "gltf", label: "glTF", onSelect: () => {} }],
      },
    ],
  },
  {
    id: "source-control",
    type: "submenu",
    label: "Source Control",
    items: [
      { type: "label", id: "holder", label: "Locked By Bob", icon: <LockBadge state="theirs" ownerName="Bob" size="sm" /> },
      { type: "separator", id: "holder-separator" },
      { id: "force-unlock", label: "Force Unlock…", variant: "destructive", onSelect: () => {} },
    ],
  },
];

/** Source Control's status markers and lock badges, in rows and on a tile corner, and the bare lock beside a document's name. */
export function GallerySourceControlMarkers() {
  return (
    <div className="flex flex-col gap-2" data-testid="gallery-source-control-markers">
      <h3 className="text-sm font-medium">Source Control markers</h3>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="flex items-center gap-1.5">Added <StatusMarker status="added" /></span>
        <span className="flex items-center gap-1.5">Modified <StatusMarker status="modified" /></span>
        <span className="flex items-center gap-1.5">Deleted <StatusMarker status="deleted" /></span>
        <span className="flex items-center gap-1.5">Mine <LockBadge state="mine" size="sm" /></span>
        <span className="flex items-center gap-1.5">Theirs <LockBadge state="theirs" ownerName="Bob" size="sm" /></span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusMarker status="added" variant="badge" />
        <StatusMarker status="modified" variant="badge" />
        <LockBadge state="mine" />
        <LockBadge state="theirs" ownerName="Bob" />
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="flex items-center gap-1">Mine <LockGlyph state="mine" /></span>
        <span className="flex items-center gap-1">Theirs <LockGlyph state="theirs" ownerName="Bob" /></span>
        {/* A document title in a tab-wide box: the name is cut, its star and lock stay. */}
        <span className="flex w-40 items-center gap-1 rounded-sm border px-2 py-1" data-testid="gallery-document-title">
          <DocumentTitle
            docRef={{ kind: "material", path: "assets/rock_wall_weathered.material.hasset", label: "rock_wall_weathered" }}
            dirty
            lock={{ state: "theirs", ownerName: "Bob" }}
          />
        </span>
      </div>
    </div>
  );
}

export function GalleryNestedMenus() {
  const [showGrid, setShowGrid] = useState(true);
  const items: NestedMenuItem[] = [
    ...GALLERY_NESTED_ITEMS,
    {
      id: "grid", type: "checkbox", label: "Show Grid", shortcut: "Shift+G",
      checked: showGrid, onCheckedChange: setShowGrid, closeOnClick: false,
    },
  ];
  const { menu, closeMenu, openMenuAt } = useContextMenu({
    items,
  });

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Nested menu</h3>
      <div className="flex flex-wrap items-center gap-2">
        <NestedMenu
          items={items}
          trigger={
            <Button variant="outline" data-testid="gallery-nested-menu">
              Nested Menu
            </Button>
          }
          contentTestId="gallery-nested-menu-content"
        />
        <Button
          variant="outline"
          data-testid="gallery-nested-overlay"
          onClick={(event) => openMenuAt(event.clientX, event.clientY)}
        >
          Open Context Overlay
        </Button>
      </div>
      <ContextMenuOverlay menu={menu} onClose={closeMenu} />
    </div>
  );
}

export function GalleryToolbarOverflow() {
  const actions = ["Undo", "Redo", "Compile"] as const;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Toolbar overflow</h3>
      <ToolbarOverflow className="w-44 rounded-md border" data-testid="gallery-toolbar-overflow">
        <ToolbarOverflowTrack className="flex items-center gap-0.5 p-0.5">
          <Button size="sm" variant="outline">Save</Button>
          {actions.map((label, index) => (
            <ToolbarOverflowItem
              key={label}
              id={label}
              priority={index + 1}
              items={[{ id: label, label, onSelect: () => undefined, disabled: label === "Redo" }]}
            >
              <Button size="sm" variant="outline">{label}</Button>
            </ToolbarOverflowItem>
          ))}
          <ToolbarOverflowMenu />
        </ToolbarOverflowTrack>
      </ToolbarOverflow>
    </div>
  );
}

export function GalleryCatalogRows() {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <section className="flex flex-col gap-2" data-testid="gallery-catalog-rows">
      <h2 className="text-lg font-medium">Catalog Results</h2>
      <div role="group" aria-label="Catalog Results">
        {[
          { title: "Mesh", description: "Rendering", classId: "MeshComponent" },
          { title: "Camera", description: "Camera", classId: "CameraComponent" },
        ].map((item, index) => (
          <CatalogResultRow
            key={item.classId}
            title={item.title}
            description={item.description}
            leading={<TypeVisualIcon visual={resolveTypeVisual({ classId: item.classId })} />}
            active={selected === item.classId}
            striped={index % 2 === 1}
            onSelect={() => setSelected(item.classId)}
          />
        ))}
      </div>
      <h2 className="text-lg font-medium">Catalog Cards</h2>
      <div className="max-w-xl" data-testid="gallery-catalog-cards">
        <CatalogCardGrid label="Catalog Cards">
          {[
            { title: "Box", subtitle: "Shapes", visual: resolveTypeVisual({ classId: "MeshComponent", family: "class" }) },
            { title: "Point Light", subtitle: "Lights", visual: resolveTypeVisual({ classId: "LightComponent", family: "class" }) },
            { title: "Hero", subtitle: "Model", visual: resolveTypeVisual({ assetType: "Model" }) },
          ].map((item) => (
            <CatalogCard
              key={item.title}
              title={item.title}
              subtitle={item.subtitle}
              visual={item.visual}
              onSelect={() => setSelected(item.title)}
            />
          ))}
        </CatalogCardGrid>
      </div>
      <h3 className="text-sm font-medium">Catalog Sections (Place Actors All UI)</h3>
      <div className="flex max-w-xl flex-col gap-3" data-testid="gallery-catalog-sections">
        {[
          { label: "Recently Used", items: [["2D Text", "2DTextComponent"], ["2D Slider", "2DSliderComponent"]] },
          { label: "Layout", items: [["2D Vertical Box", "2DVerticalBoxComponent"], ["2D Horizontal Box", "2DHorizontalBoxComponent"], ["2D Uniform Grid", "2DUniformGridComponent"]] },
        ].map((section) => (
          <CatalogSection key={section.label} label={section.label}>
            <CatalogCardGrid label={section.label} size="compact">
              {section.items.map(([title, classId]) => (
                <CatalogCard
                  key={title}
                  title={title!}
                  visual={resolveTypeVisual({ classId: classId! })}
                  density="compact"
                  onSelect={() => setSelected(title!)}
                />
              ))}
            </CatalogCardGrid>
          </CatalogSection>
        ))}
      </div>
      <h3 className="text-sm font-medium">Compact Cards (Assets Panel)</h3>
      <div className="max-w-xs" data-testid="gallery-catalog-cards-compact">
        <CatalogCardGrid label="Compact Catalog Cards" size="dense">
          {[
            { title: "Crate", visual: resolveTypeVisual({ assetType: "Model" }), plugin: false },
            { title: "Door", visual: resolveTypeVisual({ assetType: "Class" }), plugin: false },
            { title: "Traffic Cone", visual: resolveTypeVisual({ assetType: "Model" }), plugin: true },
          ].map((item) => (
            <CatalogCard
              key={item.title}
              title={item.title}
              visual={item.visual}
              density="compact"
              selected={selected === item.title}
              titleAdornment={item.plugin ? <PhosphorPuzzlePieceIcon aria-label="Plugin" className="size-2.5 shrink-0 text-muted-foreground" /> : null}
              onSelect={() => setSelected(item.title)}
            />
          ))}
        </CatalogCardGrid>
      </div>
    </section>
  );
}
