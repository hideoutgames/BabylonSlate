import { normalizeSoundAttenuationPayload, resolveSoundAttenuationCurve } from "@haptic/assets";
import { normalizeCurveAssetPayload, type Curve } from "@haptic/core";
import { useOpenDocument, useRegistryState } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { asRecord } from "./as-record";
import { useOpenDocumentsOfKinds } from "./use-open-documents-of-kinds";

const FLOAT_CURVE_DOCUMENT_KINDS = ["float-curve"] as const;

export interface AudioRegistryEntry {
  header: { guid: string; name: string; type: string; payload?: unknown };
  path: string;
}

/**
 * The Float Curve a Custom falloff names, as the plot draws it: the curve's open tab (unsaved edits included), else
 * its saved header snapshot; null when the project has no such Float Curve.
 */
function useFalloffCurve(guid: string | null, entries: readonly AudioRegistryEntry[]): Curve<number> | null {
  const drafts = useOpenDocumentsOfKinds(FLOAT_CURVE_DOCUMENT_KINDS);
  const entry = guid ? entries.find((asset) => asset.header.guid === guid && asset.header.type === "FloatCurve") : undefined;
  if (!entry) return null;
  const draft = drafts.find((doc) => doc.ref.path === entry.path);
  return normalizeCurveAssetPayload("float", draft?.content ?? entry.header.payload).curve;
}

/** The workspace's Sound Attenuation and the curve it falls off by, for its Falloff and Inspector windows. */
export function useSoundAttenuation() {
  const { documentId } = useDocumentWorkspace();
  const { assetRegistry } = useRegistryState();
  const doc = useOpenDocument(documentId);
  const entries = (assetRegistry?.list() ?? []) as readonly AudioRegistryEntry[];
  const attenuation = normalizeSoundAttenuationPayload(asRecord(doc?.content));
  const customCurve = useFalloffCurve(attenuation.falloff === "custom" ? attenuation.falloffCurveGuid : null, entries);
  const { curve } = resolveSoundAttenuationCurve({ falloff: attenuation.falloff, customCurve });
  return { documentId, doc, entries, attenuation, curve };
}
