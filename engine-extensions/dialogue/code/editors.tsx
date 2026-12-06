// The Choice node's Choices editor and the Dialogue node bodies, built from the editor's own components.
import { Badge, Button, Icon, Input, useEffect, useState } from "haptic:editor-ui";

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

/** What a node body receives and reads: its node type's id and the node's field values. */
interface NodeBodyProps<Fields> {
  type: string;
  fields: Fields;
}

/** What the body knows about a Speaker asset: its Name and Color fields. */
export interface SpeakerSummary {
  name: string;
  color: [number, number, number, number];
}

/** Placeholder for a field that has no value yet. */
function Missing({ children }: { children: string }) {
  return <span className="text-muted-foreground">{children}</span>;
}

/** Text that wraps and is clamped to `lines`, or `empty` while there is none. */
function BodyText({ text, empty, lines }: { text: unknown; empty: string; lines: 2 | 4 }) {
  const value = typeof text === "string" ? text.trim() : "";
  if (!value) return <Missing>{empty}</Missing>;
  return <p className={`${lines === 2 ? "line-clamp-2" : "line-clamp-4"} whitespace-pre-wrap break-words`}>{value}</p>;
}

/** Label and value rows with muted labels; a value that is empty shows its placeholder. */
function Rows({ rows, testId }: { rows: Array<{ label: string; value: unknown; empty?: string }>; testId: string }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5" data-testid={testId}>
      {rows.flatMap(({ label, value, empty }) => {
        const text = typeof value === "string" ? value.trim() : "";
        return [
          <dt key={`${label}:label`} className="text-muted-foreground">{label}</dt>,
          <dd key={`${label}:value`} className="min-w-0 truncate">{text || <Missing>{empty ?? "None"}</Missing>}</dd>,
        ];
      })}
    </dl>
  );
}

/** The Choice node's body: the prompt shown with the choices, which are its exec outputs. */
export function ChoiceBody({ fields }: NodeBodyProps<{ prompt?: string }>) {
  return (
    <div className="min-w-0" data-testid="dialogue-choice-body">
      <BodyText text={fields.prompt} empty="No Prompt" lines={2} />
    </div>
  );
}

/** Set Flag and Branch On Flag: the flag, and on Set Flag the value it stores. */
export function FlagBody({ type, fields }: NodeBodyProps<{ flag?: string; value?: boolean }>) {
  const rows = [{ label: "Flag", value: fields.flag, empty: "No Flag" }];
  if (type === "setFlag") rows.push({ label: "Value", value: fields.value === true ? "True" : "False", empty: "False" });
  return <Rows rows={rows} testId="dialogue-flag-body" />;
}

/** Trigger Event: the event's name, its payload when it has one, and whether the run waits for Advance. */
export function EventBody({ fields }: NodeBodyProps<{ eventName?: string; payload?: string; wait?: boolean }>) {
  const rows = [{ label: "Event Name", value: fields.eventName, empty: "No Event Name" }];
  if (typeof fields.payload === "string" && fields.payload.trim()) rows.push({ label: "Payload", value: fields.payload, empty: "" });
  if (fields.wait === true) rows.push({ label: "Waits", value: "For Advance", empty: "" });
  return <Rows rows={rows} testId="dialogue-event-body" />;
}

/** The Say node's body: a chip with the speaker's colour and name, then the line. `readSpeaker` reads a Speaker asset by guid. */
export function createSayBody(readSpeaker: (guid: string) => Promise<SpeakerSummary | null>) {
  return function SayBody({ fields }: NodeBodyProps<{ speaker?: string | null; text?: string }>) {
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
    return (
      <div className="flex min-w-0 flex-col gap-1.5" data-testid="dialogue-say-body">
        <Badge variant="secondary" className="max-w-full gap-1.5 self-start">
          {speaker ? (
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ background: `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})` }}
            />
          ) : null}
          <span className={speaker ? "truncate" : "truncate text-muted-foreground"}>{speaker ? speaker.name : "No Speaker"}</span>
        </Badge>
        <BodyText text={fields.text} empty="No Text" lines={4} />
      </div>
    );
  };
}
