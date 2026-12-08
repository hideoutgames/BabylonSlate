// Dialogue's editor entry: the Choices editor and the bodies of the Dialogue graph's nodes.
import { ChoiceBody, ChoicesEditor, createSayBody, EventBody, FlagBody, type SpeakerSummary } from "./code/editors";

const EXTENSION_GUID = "a1e00000-0000-4000-8000-000000000003";
const SPEAKER_TYPE = `extension.${EXTENSION_GUID}.speaker`;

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
  };
  ui: {
    registerPropertyEditor(id: string, component: unknown): () => void;
    registerNodeBody(id: string, component: unknown): () => void;
  };
}

export function activate(api: Api) {
  api.ui.registerPropertyEditor("choices", ChoicesEditor);
  api.ui.registerNodeBody("say", createSayBody(async (guid): Promise<SpeakerSummary | null> => {
    const asset = (await api.assets.list()).find((entry) => entry.guid === guid && entry.type === SPEAKER_TYPE);
    if (!asset) return null;
    const { name, color } = (await api.assets.read(asset.path)).payload as { name: string; color: SpeakerSummary["color"] };
    return { name, color };
  }));
  api.ui.registerNodeBody("choice", ChoiceBody);
  api.ui.registerNodeBody("flag", FlagBody);
  api.ui.registerNodeBody("event", EventBody);
}
