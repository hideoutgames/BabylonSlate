import { PaletteColorLabel, tagDisplayName, useTags } from "@haptic/editor-kit";
import { cn } from "@haptic/ui/lib/utils";
import type { PinDefaultPreview } from "./pin-default-preview";

const FIELD_CLASS =
  "pointer-events-none h-8 w-fit empty:min-w-8 max-w-[var(--graph-pin-default-max-width,12rem)] shrink-0 truncate rounded-sm border border-input bg-input/30 px-1.5 text-base leading-8 text-foreground select-none";

function CheckMark() {
  return (
    <svg viewBox="0 0 12 12" className="size-3.5" aria-hidden="true">
      <path
        d="M2.5 6.2 4.8 8.5 9.5 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PinDefaultPreviewWidget({
  preview,
}: {
  preview: PinDefaultPreview;
}) {
  const { entries } = useTags();
  if (preview.kind === "tag" || preview.kind === "tag-container") {
    const text = preview.kind === "tag" ? tagDisplayName(entries, preview.value)
      : preview.value.Tags.map((tag) => tagDisplayName(entries, tag)).join(", ") || "No Tags";
    return <span data-pin-default={preview.kind} data-pin-default-field className={FIELD_CLASS} title={text}>{text}</span>;
  }
  if (preview.kind === "palette-color") {
    return <span data-pin-default="palette-color" data-pin-default-field className={FIELD_CLASS}>
      <PaletteColorLabel value={preview.value} className="h-full" />
    </span>;
  }
  if (preview.kind === "bool") {
    return (
      <span className="pointer-events-none inline-flex shrink-0 items-center gap-1.5 select-none">
      <span
        data-pin-default="bool"
        data-checked={preview.checked ? "true" : "false"}
        className={cn(
          "pointer-events-none inline-flex size-5 shrink-0 items-center justify-center rounded-sm border border-input select-none",
          preview.checked &&
            "border-primary bg-primary text-primary-foreground",
        )}
        aria-hidden="true"
      >
        {preview.checked ? <CheckMark /> : null}
      </span>
      <span className="text-sm text-foreground">{preview.checked ? "On" : "Off"}</span>
      </span>
    );
  }

  if (preview.kind === "color") {
    return (
      <span
        data-pin-default="color"
        className="pointer-events-none size-5 shrink-0 rounded-sm border border-input"
        style={{ background: preview.rgb }}
        aria-hidden="true"
      />
    );
  }

  return (
    <span
      data-pin-default={preview.kind}
      data-pin-default-field
      data-pin-placeholder={preview.placeholder ? "true" : undefined}
      className={cn(
        FIELD_CLASS,
        // An empty reference pin: name the expected type without looking filled.
        preview.placeholder && "border-dashed bg-transparent text-muted-foreground italic",
      )}
      aria-hidden="true"
    >
      {preview.text}
    </span>
  );
}
