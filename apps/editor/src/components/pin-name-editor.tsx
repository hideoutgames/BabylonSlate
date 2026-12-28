import type { PinDefaultEditorRequest } from "@haptic/graph-ui";
import { globalParameterPinTypes } from "../lib/global-parameter-pin-types";
import { materialParameterPinTypes } from "../lib/material-parameter-pin-types";
import { particleParameterNameTypes } from "../lib/particle-parameter-name-types";
import { AttachPointPin, isAttachPointPin } from "./attach-point-pin";
import { GlobalParameterNamePin } from "./global-parameter-name-pin";
import { MaterialParameterNamePin } from "./material-parameter-name-pin";
import { ParticleParameterNamePin } from "./particle-parameter-name-pin";

type PinNameRequest = Pick<PinDefaultEditorRequest, "nodeType" | "nodeData" | "pin" | "connectedInputIds">;

const EDITORS = [
  { matches: (request: PinNameRequest) => globalParameterPinTypes(request) !== undefined, Editor: GlobalParameterNamePin },
  { matches: (request: PinNameRequest) => materialParameterPinTypes(request) !== undefined, Editor: MaterialParameterNamePin },
  { matches: (request: PinNameRequest) => isAttachPointPin(request.nodeType, request.pin.id), Editor: AttachPointPin },
  {
    matches: (request: PinNameRequest) => request.pin.id === "name" && particleParameterNameTypes(request.nodeType, request.nodeData) !== undefined,
    Editor: ParticleParameterNamePin,
  },
] as const;

/** Whether a string pin names something the project declares: a Global, Material or Particle parameter, or a bone. */
// eslint-disable-next-line react-refresh/only-export-components -- the dispatch check lives with its editors
export function isPinNameRequest(request: PinNameRequest): boolean {
  return EDITORS.some((entry) => entry.matches(request));
}

/** The picker of such a pin's name, on its node and in the Inspector's Defaults. */
export function PinNameEditor({ request }: { request: Omit<PinDefaultEditorRequest, "preview"> }) {
  const Editor = EDITORS.find((entry) => entry.matches(request))?.Editor;
  return Editor ? <Editor request={request} /> : null;
}
