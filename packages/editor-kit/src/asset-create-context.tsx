import { createContext, useContext, type ReactNode } from "react";

/** Material domains a picker can request for a new Material. */
export type AssetCreateMaterialDomain =
  | "surface"
  | "landscape"
  | "postProcess"
  | "particle"
  | "text"
  | "decal"
  | "ui"
  | "portal";

export type AssetCreateRequest = {
  type: string;
  /** Preferred name (the picker's search text); the host makes it unique. */
  name?: string;
  materialDomain?: AssetCreateMaterialDomain;
  /** A new Surface Material starts as what built-in water of this shading draws, wired from the water nodes. */
  waterMaterial?: import("@haptic/core").WaterShading;
  /** Data Definition constraint when creating a Data Tree. */
  defaultDefinitionGuid?: string | null;
  /** A new Float, Vector or Color Curve starts as this curve instead of the default rise. */
  curve?: unknown;
  /**
   * Path of the document that will hold the reference; the host creates the
   * asset in that document's content. `null` means the project itself (the
   * project content root). Omit to use the active document.
   */
  ownerPath?: string | null;
};

/** Per-picker fields added to every create request. */
export type AssetCreateOptions = Omit<AssetCreateRequest, "type" | "name">;

export type ClassCreateRequest = {
  parentClass: string;
  name?: string;
  /** Same as `AssetCreateRequest.ownerPath`. */
  ownerPath?: string | null;
};

/** Per-picker fields added to every Class create request. */
export type ClassCreateOptions = Omit<ClassCreateRequest, "parentClass" | "name">;

export type AssetCreateApi = {
  /** True when a "Create New" row may be offered for this asset type. */
  canCreate: (type: string) => boolean;
  /** The editor's name for an asset type (`Render Target`), extension types included: "Create New" rows and picker rows. */
  typeLabel: (type: string) => string;
  /** Creates the asset and resolves with its guid once pickers can list it. */
  createAsset: (request: AssetCreateRequest) => Promise<string>;
  /** Creates a Class asset and resolves with its class id. */
  createClass?: (request: ClassCreateRequest) => Promise<string>;
  /**
   * True when a new Class may have this parent (New Asset's parent rule).
   * Omitted means every parent is allowed.
   */
  canCreateClass?: (parentClass: string) => boolean;
  /** Opens what `createAsset` (its guid) or `createClass` (its class id) made; a picker calls it once it has assigned it. */
  openCreated?: (id: string) => void;
};

const AssetCreateContext = createContext<AssetCreateApi | null>(null);

/** Supplies asset creation to AssetPicker and ClassPicker "Create New" rows. */
export function AssetCreateProvider({
  value,
  children,
}: {
  value: AssetCreateApi;
  children: ReactNode;
}) {
  return (
    <AssetCreateContext.Provider value={value}>
      {children}
    </AssetCreateContext.Provider>
  );
}

export function useAssetCreate(): AssetCreateApi | null {
  return useContext(AssetCreateContext);
}
