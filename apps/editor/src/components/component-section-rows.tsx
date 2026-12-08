import type { ReactNode } from "react";
import { PropertyGrid, PropertySectionTitle, type PropertyRow } from "@haptic/editor-kit";

/** A row an extra editor sits beside, by its row id's last part; neither places it after the rows. */
export interface ComponentSectionInsert {
  before?: string;
  after?: string;
  node: ReactNode;
}

/**
 * One titled section of a component card in the scene and Class / Prefab Inspectors: its rows with each class extra
 * in place (the Rich Text Appear Modes field above Appear Start, a Panel's nine-slice preview after its Nine-Slice
 * Margin). An extra whose row is filtered out or absent follows the rows.
 */
export function ComponentSectionRows({ title, rows, inserts, "data-testid": testId }: { title?: string; rows: PropertyRow[]; inserts: readonly ComponentSectionInsert[]; "data-testid"?: string }) {
  const placed = (insert: ComponentSectionInsert) => {
    const key = insert.before ?? insert.after;
    return key ? rows.findIndex((row) => row.id.endsWith(`-${key}`)) : -1;
  };
  const parts: ReactNode[] = [];
  let chunk: PropertyRow[] = [];
  const flush = () => {
    if (!chunk.length) return;
    parts.push(<PropertyGrid key={`rows-${parts.length}`} rows={chunk} data-testid={parts.length === 0 ? testId : undefined} />);
    chunk = [];
  };
  rows.forEach((row, index) => {
    for (const insert of inserts) if (insert.before && placed(insert) === index) { flush(); parts.push(insert.node); }
    chunk.push(row);
    for (const insert of inserts) if (insert.after && placed(insert) === index) { flush(); parts.push(insert.node); }
  });
  flush();
  for (const insert of inserts) if (placed(insert) < 0) parts.push(insert.node);
  if (!parts.length) return null;
  return (
    <>
      {title ? <PropertySectionTitle>{title}</PropertySectionTitle> : null}
      {parts}
    </>
  );
}
