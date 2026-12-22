import { useState } from "react";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import { CheckIcon, CopyIcon } from "lucide-react";
import { IconActionButton } from "./icon-action-button";

export function TraceEmptyState({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
    </Empty>
  );
}

/** Copies `text`; its icon and label say how that went until the text changes. */
export function TraceCopyButton({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState<{ text: string; message: string } | null>(null);
  const message = result?.text === text ? result.message : null;
  return (
    <IconActionButton
      label={message ?? label}
      variant="ghost"
      size="icon-sm"
      className="shrink-0 pointer-coarse:size-[var(--touch-control)]"
      onClick={() => {
        const done = (outcome: string) => setResult({ text, message: outcome });
        if (navigator.clipboard) void navigator.clipboard.writeText(text).then(() => done("Copied"), () => done("Copy Failed — Select Text to Copy"));
        else done("Select Text to Copy");
      }}
    >
      {message === "Copied" ? <CheckIcon /> : <CopyIcon />}
    </IconActionButton>
  );
}
