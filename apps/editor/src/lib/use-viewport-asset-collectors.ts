import { useMemo } from "react";
import { useDocumentActions } from "../context/document-context";
import type { ViewportAssetCollectors } from "./collect-viewport-assets";

/** The document actions `collectViewportAssets` reads with, as one object that changes only when one of them does. */
export function useViewportAssetCollectors(): ViewportAssetCollectors {
  const {
    collectEditorSpritePayloads,
    collectEditorWaterContent,
    collectEditorRenderTargets,
    collectEditorTilemapContent,
    collectEditorTextureBytes,
    collectEditorTexturePixelSizes,
    collectEditorFontFacetypeBytes,
    collectEditorAreaEmissions,
    collectEditorFontMsdfPair,
    collectEditorFontFaceEntries,
    collectEditorFontCssStacks,
    collectEditorModelBytes,
    collectEditorModelPayloads,
    collectEditorMaterialLibrary,
    getOpenDocuments,
  } = useDocumentActions();
  return useMemo(() => ({
    collectEditorSpritePayloads,
    collectEditorWaterContent,
    collectEditorRenderTargets,
    collectEditorTilemapContent,
    collectEditorTextureBytes,
    collectEditorTexturePixelSizes,
    collectEditorFontFacetypeBytes,
    collectEditorAreaEmissions,
    collectEditorFontMsdfPair,
    collectEditorFontFaceEntries,
    collectEditorFontCssStacks,
    collectEditorModelBytes,
    collectEditorModelPayloads,
    collectEditorMaterialLibrary,
    getOpenDocuments,
  }), [
    collectEditorSpritePayloads,
    collectEditorWaterContent,
    collectEditorRenderTargets,
    collectEditorTilemapContent,
    collectEditorTextureBytes,
    collectEditorTexturePixelSizes,
    collectEditorFontFacetypeBytes,
    collectEditorAreaEmissions,
    collectEditorFontMsdfPair,
    collectEditorFontFaceEntries,
    collectEditorFontCssStacks,
    collectEditorModelBytes,
    collectEditorModelPayloads,
    collectEditorMaterialLibrary,
    getOpenDocuments,
  ]);
}
