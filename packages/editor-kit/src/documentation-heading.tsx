import { useContext, useRef, type ReactNode } from "react";
import { ContextMenuOverlay } from "./context-menu-overlay";
import {
  documentationMenuItem,
  DocumentationOwnerContext,
  useDocumentation,
  useDocumentationGesture,
  type DocumentationTarget,
} from "./documentation";
import { useContextMenu } from "./use-context-menu";

/**
 * A list's heading (a pin list's **Inputs**) that documents like a `PropertyGrid` row: under a
 * `DocumentationOwnerContext` its context menu offers **Open Documentation** for its owner's page at `label`, and the
 * Open Documentation click opens it. Without an owner, or without a page, it is plain text.
 */
export function DocumentationHeading({ label, className, children, "data-testid": testId }: {
  label: string;
  className?: string;
  children: ReactNode;
  "data-testid"?: string;
}) {
  const owner = useContext(DocumentationOwnerContext);
  const docs = useDocumentation();
  const ref = useRef<HTMLDivElement>(null);
  const target: DocumentationTarget | null = owner ? { kind: "property", owner, label } : null;
  useDocumentationGesture(ref, () => target, target !== null);
  const item = documentationMenuItem(docs, target);
  const menu = useContextMenu({ items: item ? [item] : [], enabled: item !== null });
  return (
    <>
      <div ref={ref} className={className} data-testid={testId} {...menu.bind}>
        {children}
      </div>
      {menu.menu ? <ContextMenuOverlay menu={menu.menu} onClose={menu.closeMenu} contentTestId="documentation-heading-menu" /> : null}
    </>
  );
}
