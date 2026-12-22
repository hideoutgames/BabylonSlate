import { describe, expect, it } from "vitest";
import {
  emptySkyboxFaces,
  parseSkyboxFaces,
  parseSkyboxProperties,
  parseSkyboxSize,
  patchComponentProperties,
  skyboxFaceGuids,
} from "./skybox";
import { createDefaultScene } from "./project";
import { quatRotateVector } from "./euler";
import { UNITS_PER_METRE } from "./world-units";

describe("SkyboxComponent helpers", () => {
  it("falls back to 1 km for missing or non-positive sizes", () => {
    expect(parseSkyboxSize(undefined)).toBe(1000 * UNITS_PER_METRE);
    expect(parseSkyboxSize(-4)).toBe(1000 * UNITS_PER_METRE);
    expect(parseSkyboxSize(250)).toBe(250);
  });

  it("fills missing face keys with null", () => {
    expect(parseSkyboxFaces({ px: "tex-right" })).toEqual({
      px: "tex-right",
      py: null,
      pz: null,
      nx: null,
      ny: null,
      nz: null,
    });
    expect(parseSkyboxFaces(undefined)).toEqual(emptySkyboxFaces());
  });

  it("lists only assigned face texture guids", () => {
    expect(
      skyboxFaceGuids({
        px: "a",
        py: null,
        pz: "c",
        nx: "",
        ny: null,
        nz: "f",
      }),
    ).toEqual(["a", "c", "f"]);
  });

  it("patches nested faces.px without clobbering sibling faces", () => {
    const properties = {
      size: 1000,
      faces: { px: null, py: "up", pz: null, nx: null, ny: null, nz: null },
    };
    const next = patchComponentProperties(properties, "faces.px", "right");
    expect(next.faces).toEqual({
      px: "right",
      py: "up",
      pz: null,
      nx: null,
      ny: null,
      nz: null,
    });
    expect(next.size).toBe(1000);
  });
});

describe("a Skybox's Sky", () => {
  it("draws pictures where a component names faces and no Sky, else the Atmosphere, and keeps the named one", () => {
    expect(parseSkyboxProperties(undefined).sky).toBe("atmosphere");
    expect(parseSkyboxProperties({ faces: { py: "tex-up" } }).sky).toBe("cubemap");
    expect(parseSkyboxProperties({ sky: "atmosphere", faces: { py: "tex-up" } }).sky).toBe("atmosphere");
    expect(parseSkyboxProperties({ sky: "plasma" }).sky).toBe("atmosphere");
    // The other Sky's settings stay with the component.
    expect(parseSkyboxProperties({ sky: "cubemap", haze: 3, size: 250 })).toMatchObject({ size: 250, atmosphere: { haze: 3 } });
  });
});

describe("createDefaultScene skybox", () => {
  it("seeds a locked Skybox and an unlocked directional light in 3D", () => {
    const scene = createDefaultScene();
    const skybox = scene.actors.find((actor) => actor.id === "actor-skybox");
    const sun = scene.actors.find((actor) => actor.id === "actor-sun");
    expect(skybox?.name).toBe("Skybox");
    expect(skybox?.locked).toBe(true);
    expect(skybox?.components[0]?.classId).toBe("SkyboxComponent");
    expect(skybox?.components[0]?.properties.size).toBe(1000 * UNITS_PER_METRE);
    expect(sun?.name).toBe("Directional Light");
    expect(sun?.locked).toBe(false);
    const light = sun?.components[0];
    expect(light?.classId).toBe("LightComponent");
    expect(light?.properties.lightKind).toBe("directional");
    expect(light?.properties.color).toEqual([1, 0.96, 0.88]);
    expect(light?.properties.intensity).toBe(4);
    expect(light?.properties.castShadows).toBe(true);
    expect(scene.actors.some((actor) => actor.name === "Cube")).toBe(false);
    expect(scene.actors.some((actor) => actor.name === "Actor")).toBe(true);
    expect(scene.settings.environmentColor).toEqual([0.45, 0.62, 0.85]);
  });

  it("lights upright surfaces that face the default camera from above and at a wide angle", () => {
    const scene = createDefaultScene();
    const camera = scene.actors.find((actor) => actor.id === scene.settings.defaultCameraActorId)!;
    const sun = scene.actors.find((actor) => actor.id === "actor-sun")!;
    const [qx, qy, qz, qw] = sun.transform.rotation;
    // Directional lights shine along actor rotation × (0, 0, 1).
    const light = quatRotateVector({ x: qx, y: qy, z: qz, w: qw }, { x: 0, y: 0, z: 1 });
    const [cx, , cz] = camera.transform.position;
    // A vertical face at the origin turned toward the camera receives light.
    expect(light.x * cx + light.z * cz).toBeLessThan(0);
    expect(light.y).toBeLessThan(0);
    // Shadow-map texels stretch by 1 / cos along a face, so a grazing sun smears every edge
    // the camera sees and lengthens the shadow of each overhang by the same factor.
    const cosine = -(light.x * cx + light.z * cz) / Math.hypot(cx, cz);
    expect(cosine).toBeGreaterThan(0.5);
  });

  it("lets authors remove the seeded skybox like any other actor", () => {
    const scene = createDefaultScene();
    const without = {
      ...scene,
      actors: scene.actors.filter((actor) => actor.id !== "actor-skybox"),
    };
    expect(without.actors.map((actor) => actor.name)).toEqual([
      "Actor",
      "Directional Light",
      "Camera",
    ]);
  });

  it("does not seed a skybox or directional light in 2D", () => {
    const scene = createDefaultScene("2d");
    expect(scene.settings.environmentColor).toEqual([0.06, 0.07, 0.09]);
    expect(
      scene.actors.some((actor) =>
        actor.components.some((component) => component.classId === "SkyboxComponent"),
      ),
    ).toBe(false);
    expect(
      scene.actors.some((actor) =>
        actor.components.some((component) => component.classId === "LightComponent"),
      ),
    ).toBe(false);
  });
});
