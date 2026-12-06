// The Choice node's Choices editor and the Say node's body, built from the editor's own components.
import { Button, Icon, Input, useEffect, useState } from "haptic:editor-ui";

interface ChoiceItem {
  id?: string;
  text: string;
}

interface ChoicesEditorProps {
  value: ChoiceItem[];
  onChange(value: ChoiceItem[]): void;
  field: { minItems?: number; maxItems?: number };
  readOnly: boolean;
}

/** One choice's text, written when the field loses focus or Enter is pressed, so typing is one undo step. */
function ChoiceText({ value, label, disabled, onCommit }: { value: string; label: string; disabled: boolean; onCommit(text: string): void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <Input
      className="h-6 min-w-0 flex-1 px-1.5 text-xs"
      aria-label={label}
      value={draft}
      disabled={disabled}
      onChange={(event: { target: { value: string } }) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
      onKeyDown={(event: { key: string; currentTarget: { blur(): void } }) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

/**
 * Edits the Choice node's choices: each one becomes an exec output of the node, named by its text. New choices get
 * their id from the editor when they are stored, so wires follow a choice when the list changes.
 */
export function ChoicesEditor({ value, onChange, field, readOnly }: ChoicesEditorProps) {
  const choices = Array.isArray(value) ? value : [];
  const canRemove = !readOnly && choices.length > (field.minItems ?? 0);
  const canAdd = !readOnly && choices.length < (field.maxItems ?? Infinity);
  const update = (index: number, text: string) => onChange(choices.map((choice, at) => (at === index ? { ...choice, text } : choice)));
  return (
    <div className="flex min-w-0 flex-col gap-1" data-testid="dialogue-choices-editor">
      {choices.map((choice, index) => (
        <div key={choice.id ?? index} className="flex min-w-0 items-center gap-1" data-testid={`dialogue-choice-${choice.id ?? index}`}>
          <ChoiceText value={choice.text} label={`Choice ${index + 1}`} disabled={readOnly} onCommit={(text) => update(index, text)} />
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Remove Choice ${index + 1}`}
            disabled={!canRemove}
            onClick={() => onChange(choices.filter((_, at) => at !== index))}
          >
            <Icon name="Trash2" />
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        size="xs"
        className="self-start"
        disabled={!canAdd}
        onClick={() => onChange([...choices, { text: `Choice ${choices.length + 1}` }])}
      >
        <Icon name="Plus" />
        Add Choice
      </Button>
    </div>
  );
}

interface SayBodyProps {
  fields: { speaker?: string | null; text?: string };
}

/** What the body knows about a Speaker asset: its Name and Color fields. */
export interface SpeakerSummary {
  name: string;
  color: [number, number, number, number];
}

/** The Say node's body: the speaker's name in its colour, and the line. `readSpeaker` reads a Speaker asset by guid. */
export function createSayBody(readSpeaker: (guid: string) => Promise<SpeakerSummary | null>) {
  return function SayBody({ fields }: SayBodyProps) {
    const guid = typeof fields.speaker === "string" ? fields.speaker : null;
    const [speaker, setSpeaker] = useState<SpeakerSummary | null>(null);
    useEffect(() => {
      let current = true;
      setSpeaker(null);
      if (guid) {
        void readSpeaker(guid).then((found) => {
          if (current) setSpeaker(found);
        }, () => {});
      }
      return () => {
        current = false;
      };
    }, [guid]);
    const [r, g, b] = speaker?.color ?? [0, 0, 0, 0];
    const text = fields.text?.trim();
    return (
      <div className="flex min-w-0 flex-col gap-0.5" data-testid="dialogue-say-body">
        <span className={speaker ? "flex min-w-0 items-center gap-1.5 font-medium" : "text-muted-foreground"}>
          {speaker ? (
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full border border-border"
              style={{ background: `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})` }}
            />
          ) : null}
          <span className="truncate">{speaker ? speaker.name : "No Speaker"}</span>
        </span>
        <span className={text ? "line-clamp-3 whitespace-pre-wrap" : "text-muted-foreground"}>{text || "No Text"}</span>
      </div>
    );
  };
}
