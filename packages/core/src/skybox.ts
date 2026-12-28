import {
  createActor,
  DEFAULT_LIGHT_RANGE,
  identitySerializedTransform,
  type SerializedComponent,
} from "./scene";
import type { QuaternionTuple } from "./euler";
import type { ValueRange } from "./value-range";
import { DEFAULT_SKY_ATMOSPHERE, parseSkyAtmosphere, SKY_ATMOSPHERE_RANGES, type SkyAtmosphereSettings } from "./sky-atmosphere";
import { UNITS_PER_METRE } from "./world-units";

/** Babylon CubeTexture face order: +X, +Y, +Z, -X, -Y, -Z. */
export const SKYBOX_FACE_KEYS = [
  "px",
  "py",
  "pz",
  "nx",
  "ny",
  "nz",
] as const;

export type SkyboxFaceKey = (typeof SKYBOX_FACE_KEYS)[number];

export type SkyboxFaces = Record<SkyboxFaceKey, string | null>;

export const DEFAULT_SKYBOX_SIZE = 1000 * UNITS_PER_METRE;

/** What a Skybox's numbers are held to by the Inspector and by a write while the game runs. */
export const SKYBOX_RANGES = {
  ...SKY_ATMOSPHERE_RANGES,
  size: { min: UNITS_PER_METRE },
} as const satisfies Record<string, ValueRange>;

export function parseSkyboxSize(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_SKYBOX_SIZE;
}

export function emptySkyboxFaces(): SkyboxFaces {
  return { px: null, py: null, pz: null, nx: null, ny: null, nz: null };
}

export function parseSkyboxFaces(value: unknown): SkyboxFaces {
  const source =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const faces = emptySkyboxFaces();
  for (const key of SKYBOX_FACE_KEYS) {
    const entry = source[key];
    faces[key] =
      typeof entry === "string" && entry.trim() ? entry.trim() : null;
  }
  return faces;
}

export function skyboxFaceGuids(faces: SkyboxFaces): string[] {
  const guids: string[] = [];
  const seen = new Set<string>();
  for (const key of SKYBOX_FACE_KEYS) {
    const guid = faces[key];
    if (!guid || seen.has(guid)) continue;
    seen.add(guid);
    guids.push(guid);
  }
  return guids;
}

/** What a Skybox draws: the air lit by the scene's sun, or six pictures. */
export const SKYBOX_KINDS = ["atmosphere", "cubemap"] as const;
export type SkyboxKind = (typeof SKYBOX_KINDS)[number];

/** A SkyboxComponent's properties, complete. */
export interface SkyboxProperties {
  sky: SkyboxKind;
  /** The Atmosphere's settings; kept, unused, while Sky is Cubemap. */
  atmosphere: SkyAtmosphereSettings;
  /** Cubemap: the sky cube's edge length and pictures. */
  size: number;
  faces: SkyboxFaces;
}

export function parseSkyboxProperties(properties: Record<string, unknown> | undefined): SkyboxProperties {
  return {
    sky: SKYBOX_KINDS.find((kind) => kind === properties?.sky) ?? "atmosphere",
    atmosphere: parseSkyAtmosphere(properties),
    size: parseSkyboxSize(properties?.size),
    faces: parseSkyboxFaces(properties?.faces),
  };
}

export function createSkyboxComponent(
  id: string,
  size = DEFAULT_SKYBOX_SIZE,
): SerializedComponent {
  return {
    id,
    classId: "SkyboxComponent",
    properties: {
      sky: "atmosphere", haze: DEFAULT_SKY_ATMOSPHERE.haze, clouds: DEFAULT_SKY_ATMOSPHERE.clouds,
      groundColor: [...DEFAULT_SKY_ATMOSPHERE.groundColor], size, faces: emptySkyboxFaces(),
    },
    parentId: null,
    transform: identitySerializedTransform(),
  };
}

/** Nested `faces.px` keys write into the faces object; other keys stay flat. */
export function patchComponentProperties(
  properties: Record<string, unknown>,
  key: string,
  value: unknown,
): Record<string, unknown> {
  if (key.startsWith("faces.")) {
    const face = key.slice("faces.".length) as SkyboxFaceKey;
    const faces = parseSkyboxFaces(properties.faces);
    if ((SKYBOX_FACE_KEYS as readonly string[]).includes(face)) {
      faces[face] = typeof value === "string" && value.trim() ? value.trim() : null;
    }
    return { ...properties, faces };
  }
  return { ...properties, [key]: value };
}

export const DEFAULT_SCENE_SKYBOX_ACTOR_ID = "actor-skybox";
export const DEFAULT_SCENE_SUN_ACTOR_ID = "actor-sun";
export const DEFAULT_SCENE_SUN_COMPONENT_ID = "component-sun";
const DEFAULT_SCENE_SKYBOX_COMPONENT_ID = "component-skybox";

/** Warm daylight for the default day sky. */
export const DEFAULT_SCENE_SUN_COLOR: [number, number, number] = [
  1, 0.96, 0.88,
];
export const DEFAULT_SCENE_SUN_INTENSITY = 4;

/**
 * About 45° up and 35° left of the default camera's line (-Z), so surfaces
 * facing that camera take the sun at cos 0.6. A grazing sun stretches a shadow
 * map's texels by 1/cos along every face the camera sees, which smears shadow
 * edges into streaks and lengthens an overhang's shadow by the same factor.
 * Rotation aims Babylon local +Z toward the origin. The engine default sky's
 * sun disc is baked toward this azimuth (`engine-content/skybox/Source.txt`).
 */
export const DEFAULT_SCENE_SUN_POSITION: [number, number, number] = [
  -2 * UNITS_PER_METRE, 3.5 * UNITS_PER_METRE, -2.9 * UNITS_PER_METRE,
];

export function createDefaultSkyboxActor() {
  return createActor(DEFAULT_SCENE_SKYBOX_ACTOR_ID, "Skybox", {
    locked: true,
    components: [
      createSkyboxComponent(DEFAULT_SCENE_SKYBOX_COMPONENT_ID),
    ],
  });
}

export function createDefaultSunActor(rotation: QuaternionTuple) {
  return createActor(DEFAULT_SCENE_SUN_ACTOR_ID, "Directional Light", {
    transform: {
      position: DEFAULT_SCENE_SUN_POSITION,
      rotation,
      scale: [1, 1, 1],
    },
    components: [
      {
        id: DEFAULT_SCENE_SUN_COMPONENT_ID,
        classId: "LightComponent",
        properties: {
          intensity: DEFAULT_SCENE_SUN_INTENSITY,
          color: DEFAULT_SCENE_SUN_COLOR,
          lightKind: "directional",
          range: DEFAULT_LIGHT_RANGE,
          outerAngle: 45,
          innerAngle: 30,
          enabled: true,
          castShadows: true,
        },
        parentId: null,
        transform: identitySerializedTransform(),
      },
    ],
  });
}
