// Dialogue's editor entry: the Choices editor, the Say node body and the Create Sample Dialogue command.
import { ChoicesEditor, createSayBody, type SpeakerSummary } from "./code/editors";

const EXTENSION_GUID = "a1e00000-0000-4000-8000-000000000003";
const SPEAKER_TYPE = `extension.${EXTENSION_GUID}.speaker`;
const DIALOGUE_TYPE = `extension.${EXTENSION_GUID}.dialogue.graph`;

interface AssetSummary {
  path: string;
  type: string;
  name: string;
  guid: string;
}

interface Api {
  assets: {
    list(): Promise<AssetSummary[]>;
    read(path: string): Promise<{ payload: Record<string, unknown> }>;
    create(path: string, document: { type: string; name: string; payload: Record<string, unknown> }): Promise<void>;
  };
  registerCommand(command: {
    id: string;
    title: string;
    description?: string;
    execute(values: Record<string, unknown>, context: { folder?: unknown }): Promise<string>;
  }): () => void;
  ui: {
    registerPropertyEditor(id: string, component: unknown): () => void;
    registerNodeBody(id: string, component: unknown): () => void;
  };
}

/** A sample conversation: Start, a line, a choice, then a thank-you line or a remembered refusal, both ending. */
function sampleGraph(speaker: string) {
  const node = (id: string, type: string, x: number, y: number, fields: Record<string, unknown> = {}) =>
    ({ id, type, position: { x, y }, fields, inputs: {} });
  const wire = (id: string, from: string, pin: string, to: string) =>
    ({ id, sourceNodeId: from, sourcePinId: pin, targetNodeId: to, targetPinId: "execIn" });
  return {
    nodes: [
      node("start", "start", 0, 0),
      node("greet", "say", 280, 0, { speaker, text: "Hello! Could you help me find my lantern?" }),
      node("ask", "choice", 640, 0, {
        prompt: "Will you help?",
        choices: [{ id: "help", text: "Of course" }, { id: "refuse", text: "Not now" }],
      }),
      node("thanks", "say", 1000, -120, { speaker, text: "Thank you! It was by the old well." }),
      node("remember", "setFlag", 1000, 140, { flag: "refusedLantern", value: true }),
      node("end", "end", 1360, 0),
    ],
    edges: [
      wire("start-greet", "start", "then", "greet"),
      wire("greet-ask", "greet", "then", "ask"),
      wire("ask-thanks", "ask", "choices.help", "thanks"),
      wire("ask-remember", "ask", "choices.refuse", "remember"),
      wire("thanks-end", "thanks", "then", "end"),
      wire("remember-end", "remember", "then", "end"),
    ],
  };
}

/** `name`, or `name 2`, `name 3`… when an asset already has that path in `folder`. */
function freeName(taken: ReadonlySet<string>, folder: string, name: string): string {
  let candidate = name;
  for (let n = 2; taken.has(`${folder}/${candidate}.hasset`); n += 1) candidate = `${name} ${n}`;
  return candidate;
}

export function activate(api: Api) {
  api.ui.registerPropertyEditor("choices", ChoicesEditor);
  api.ui.registerNodeBody("say", createSayBody(async (guid): Promise<SpeakerSummary | null> => {
    const asset = (await api.assets.list()).find((entry) => entry.guid === guid && entry.type === SPEAKER_TYPE);
    if (!asset) return null;
    const { name, color } = (await api.assets.read(asset.path)).payload as { name: string; color: SpeakerSummary["color"] };
    return { name, color };
  }));

  api.registerCommand({
    id: "create-sample",
    title: "Create Sample Dialogue",
    description: "Creates a Speaker and a Dialogue that uses every kind of Dialogue node.",
    async execute(_values, context) {
      // From the Content Browser the sample goes in the folder shown; elsewhere in assets.
      const shown = typeof context.folder === "string" ? context.folder : "";
      const folder = shown === "assets" || shown.startsWith("assets/") ? shown : "assets";
      const taken = new Set((await api.assets.list()).map((asset) => asset.path));
      const speakerName = freeName(taken, folder, "Guide");
      const speakerPath = `${folder}/${speakerName}.hasset`;
      await api.assets.create(speakerPath, { type: SPEAKER_TYPE, name: speakerName, payload: { name: "Guide", color: [0.36, 0.62, 1, 1] } });
      const speaker = (await api.assets.list()).find((asset) => asset.path === speakerPath);
      if (!speaker) throw new Error(`The Speaker ${speakerName} was not created.`);
      const dialogueName = freeName(taken, folder, "Sample Dialogue");
      await api.assets.create(`${folder}/${dialogueName}.hasset`, {
        type: DIALOGUE_TYPE, name: dialogueName, payload: { graph: sampleGraph(speaker.guid) },
      });
      return `Created the Speaker ${speakerName} and the Dialogue ${dialogueName} in ${folder}.`;
    },
  });
}
