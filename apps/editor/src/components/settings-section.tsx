import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ContextMenuOverlay,
  DisclosureSection,
  documentationMenuItem,
  useContextMenu,
  useDocumentation,
  useDocumentationGesture,
  useEditorReadOnly,
  type DocumentationTarget,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  SettingsSectionsContext,
  type SettingsSectionsHost,
  type SettingsSectionsValue,
} from "./use-settings-sections";

/** The Settings page shown: Project or Engine Settings and the page's id, for its sections' Open Documentation. */
export interface SettingsPageRef {
  scope: "project" | "engine";
  page: string;
}

const SettingsPageContext = createContext<SettingsPageRef | null>(null);

export function SettingsSectionsProvider({
  value,
  page = null,
  children,
}: {
  value: SettingsSectionsValue;
  page?: SettingsPageRef | null;
  children: ReactNode;
}) {
  return (
    <SettingsSectionsContext.Provider value={value}>
      <SettingsPageContext.Provider value={page}>{children}</SettingsPageContext.Provider>
    </SettingsSectionsContext.Provider>
  );
}

/**
 * A heading's **Open Documentation**, from its context menu and the Open Documentation click: `isHeading` says
 * whether an event's target is the heading (a section's settings keep their own menus).
 */
function useHeadingDocumentation(target: DocumentationTarget | null, isHeading: (element: Element) => boolean) {
  const docs = useDocumentation();
  const ref = useRef<HTMLDivElement>(null);
  useDocumentationGesture(ref, (element) => (isHeading(element) ? target : null));
  const documentation = documentationMenuItem(docs, target);
  const menu = useContextMenu({ items: documentation ? [documentation] : [], enabled: documentation !== null });
  const onHeading = <Event extends { target: EventTarget | null }>(handler: (event: Event) => void) =>
    (event: Event) => {
      if (event.target instanceof Element && isHeading(event.target)) handler(event);
    };
  return {
    ref,
    bind: {
      onContextMenu: onHeading(menu.bind.onContextMenu),
      onPointerDown: onHeading(menu.bind.onPointerDown),
      onPointerMove: menu.bind.onPointerMove,
      onPointerUp: menu.bind.onPointerUp,
      onPointerCancel: menu.bind.onPointerCancel,
    },
    overlay: menu.menu ? <ContextMenuOverlay menu={menu.menu} onClose={menu.closeMenu} contentTestId="settings-heading-menu" /> : null,
  };
}

/**
 * One collapsible sub-category of a Settings category. Every setting in
 * Project and Engine Settings sits inside one. `id` is stable: it keys the
 * remembered open state and the search index (`settings-search.ts`). Under a
 * read-only `EditorReadOnlyContext` its settings are disabled; its heading still
 * opens and closes it.
 */
export function SettingsSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const host = useContext(SettingsSectionsContext);
  const page = useContext(SettingsPageContext);
  const readOnly = useEditorReadOnly();
  const [localOpen, setLocalOpen] = useState(true);
  const register = host?.register;
  useLayoutEffect(() => register?.(id), [register, id]);
  // The section's heading opens its page at the heading or settings row named like it.
  const heading = useHeadingDocumentation(
    page ? { kind: "settingsSection", ...page, section: title } : null,
    (element) => {
      const section = element.closest('[data-slot="disclosure-section"]');
      return section === heading.ref.current?.firstElementChild && element.closest('[data-slot="disclosure-section-content"]') === null;
    },
  );
  return (
    <div ref={heading.ref} className="contents" {...heading.bind}>
      <DisclosureSection
        title={title}
        open={host ? host.isOpen(id) : localOpen}
        onOpenChange={(open) => (host ? host.setOpen([id], open) : setLocalOpen(open))}
        data-testid={`settings-section-${id}`}
      >
        {readOnly ? <div inert className="opacity-60">{children}</div> : children}
      </DisclosureSection>
      {heading.overlay}
    </div>
  );
}

/** Category title with Expand All / Collapse All for its sub-categories. */
export function SettingsCategoryHeader({
  title,
  host,
  page = null,
}: {
  title: string;
  host: SettingsSectionsHost;
  /** The page shown, whose title opens its documentation. */
  page?: SettingsPageRef | null;
}) {
  const heading = useHeadingDocumentation(page ? { kind: "settings", ...page } : null, (element) => element.closest("h3") !== null);
  return (
    <div ref={heading.ref} {...heading.bind} className="flex min-h-7 items-center justify-between gap-2">
      <h3 className="truncate text-lg font-semibold tracking-tight" data-testid="settings-category-title">{title}</h3>
      {heading.overlay}
      {host.sectionIds.length > 1 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          data-testid="settings-sections-toggle-all"
          onClick={() => host.setAllOpen(!host.allOpen)}
        >
          {host.allOpen ? "Collapse All" : "Expand All"}
        </Button>
      ) : null}
    </div>
  );
}
