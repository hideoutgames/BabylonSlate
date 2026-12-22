import { FolderIcon, FolderOpenIcon, type LucideProps } from "lucide-react";

/** A tree's folder row glyph, open while its contents show. */
export function TreeFolderIcon({ open, ...props }: LucideProps & { open: boolean }) {
  const Icon = open ? FolderOpenIcon : FolderIcon;
  return <Icon {...props} />;
}
