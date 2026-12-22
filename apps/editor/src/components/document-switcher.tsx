import {
  ChevronDownIcon,
  PanelsTopLeftIcon,
  XIcon,
} from "lucide-react";
import {
  CONTENT_BROWSER_ID,
  isChromeDocumentId,
  isChromeDocumentKind,
  isTransientDocumentKind,
} from "@haptic/core";
import { ChromeDocumentIcon, TransientDocumentIcon } from "./chrome-document-icon";
import { DocumentTitle, useDocumentLock } from "./document-title";
import { TypeVisualIcon, ShortcutKeys, ariaKeyShortcuts, useTouchUi } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import { cn } from "@haptic/ui/lib/utils";
import type { OpenDocument } from "../services/document-service";
import {
  createDocumentTypeVisualResolver,
  type DocumentTypeVisualResolver,
} from "../lib/document-type-visual";
import { useKeybindChord, useKeybindCommand } from "../context/keybind-context";

const defaultVisual = createDocumentTypeVisualResolver(null);

/** An Open Documents row's name and unsaved "*", with its lock at the row's end (own locks muted, as the row's other marks). */
function DocumentRowTitle({ doc }: { doc: OpenDocument }) {
  const lock = useDocumentLock(doc.ref);
  return (
    <DocumentTitle
      docRef={doc.ref}
      dirty={doc.dirty}
      lock={lock}
      className="flex-1"
      lockClassName={cn("ml-auto", lock?.state === "mine" && "text-muted-foreground")}
    />
  );
}

/** The phone document button's active document: name, "*" and lock, as its tab shows them. */
function ActiveDocumentTitle({ doc }: { doc: OpenDocument }) {
  const lock = useDocumentLock(doc.ref);
  return <DocumentTitle docRef={doc.ref} dirty={doc.dirty} lock={lock} className="flex-1" />;
}

/** The same document list serves compact navigation and overflowing desktop tabs. */
export function DocumentSwitcher({
  documents,
  resolveVisual = defaultVisual,
  activeDocumentId,
  onSelect,
  onClose,
  onCloseAll,
  hasClosableDocuments = documents.some((doc) => !isChromeDocumentId(doc.id)),
  compact = false,
}: {
  documents: OpenDocument[];
  resolveVisual?: DocumentTypeVisualResolver;
  activeDocumentId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCloseAll?: () => void;
  /** Includes canonical background documents that are omitted from navigation. */
  hasClosableDocuments?: boolean;
  compact?: boolean;
}) {
  const active = documents.find((doc) => doc.id === activeDocumentId);
  const touch = useTouchUi();
  const closeChord = useKeybindChord("document.close");
  const closeAllChord = useKeybindChord("document.closeAll");
  const browserChord = useKeybindChord("editor.contentBrowser");
  const stepDocument = (step: number) => {
    const current = documents.findIndex((doc) => doc.id === activeDocumentId);
    const nextIndex = current < 0
      ? (step > 0 ? 0 : documents.length - 1)
      : (current + step + documents.length) % documents.length;
    const next = documents[nextIndex];
    if (next) onSelect(next.id);
  };
  useKeybindCommand("document.close", () => {
    if (active) onClose(active.id);
  }, {
    enabled: Boolean(active && !isChromeDocumentId(active.id)),
  });
  useKeybindCommand("document.closeAll", () => onCloseAll?.(), {
    enabled: Boolean(onCloseAll) && hasClosableDocuments,
  });
  useKeybindCommand("document.next", () => stepDocument(1), { enabled: documents.length > 1 });
  useKeybindCommand("document.previous", () => stepDocument(-1), { enabled: documents.length > 1 });
  useKeybindCommand("editor.contentBrowser", () => onSelect(CONTENT_BROWSER_ID), {
    enabled: documents.some((doc) => doc.id === CONTENT_BROWSER_ID),
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size={compact ? touch ? "touch" : "sm" : "icon-sm"}
            aria-label="Open Documents"
            title="Open Documents"
            data-testid="document-switcher"
            className={cn(
              "document-switcher",
              compact && "document-switcher-compact",
            )}
          />
        }
      >
        <PanelsTopLeftIcon data-icon="inline-start" />
        {compact ? (
          <>
            {active ? <ActiveDocumentTitle doc={active} /> : <span className="min-w-0 flex-1 truncate">Documents</span>}
            <ChevronDownIcon data-icon="inline-end" />
          </>
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-72"
        data-testid="open-documents-menu"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>Open Documents</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={activeDocumentId ?? ""}
            onValueChange={onSelect}
          >
            {documents.map((doc) => (
              <DropdownMenuRadioItem
                key={doc.id}
                value={doc.id}
                closeOnClick
                className="pointer-coarse:min-h-[var(--touch-control)]"
                data-document-id={doc.id}
                aria-keyshortcuts={doc.id === CONTENT_BROWSER_ID && browserChord ? ariaKeyShortcuts(browserChord) : undefined}
              >
                {isChromeDocumentKind(doc.ref.kind) ? (
                  <ChromeDocumentIcon kind={doc.ref.kind} />
                ) : isTransientDocumentKind(doc.ref.kind) ? (
                  <TransientDocumentIcon documentRef={doc.ref} />
                ) : (
                  <TypeVisualIcon
                    visual={resolveVisual(doc.ref)}
                  />
                )}
                <DocumentRowTitle doc={doc} />
                {doc.id === CONTENT_BROWSER_ID && browserChord ? (
                  <DropdownMenuShortcut className="pl-4 tracking-normal pointer-coarse:hidden">
                    <ShortcutKeys chord={browserChord} decorative />
                  </DropdownMenuShortcut>
                ) : null}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {active && !isChromeDocumentId(active.id) ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                className="pointer-coarse:min-h-[var(--touch-control)]"
                onClick={() => onClose(active.id)}
                aria-keyshortcuts={closeChord ? ariaKeyShortcuts(closeChord) : undefined}
              >
                <XIcon />
                <span className="truncate">Close {active.ref.label}</span>
                {closeChord ? (
                  <DropdownMenuShortcut className="pl-4 tracking-normal pointer-coarse:hidden">
                    <ShortcutKeys chord={closeChord} decorative />
                  </DropdownMenuShortcut>
                ) : null}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem
            className="pointer-coarse:min-h-[var(--touch-control)]"
            disabled={
              !onCloseAll ||
              !hasClosableDocuments
            }
            onClick={onCloseAll}
            aria-keyshortcuts={closeAllChord ? ariaKeyShortcuts(closeAllChord) : undefined}
          >
            <XIcon />
            <span className="truncate">Close Open Tab(s)</span>
            {closeAllChord ? (
              <DropdownMenuShortcut className="pl-4 tracking-normal pointer-coarse:hidden">
                <ShortcutKeys chord={closeAllChord} decorative />
              </DropdownMenuShortcut>
            ) : null}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
