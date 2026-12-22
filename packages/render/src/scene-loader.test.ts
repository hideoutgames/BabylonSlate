import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Scene } from "@babylonjs/core/scene";
import { describe, expect, it, afterEach } from "vitest";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  createSceneStreamingActor,
  type SerializedComponent,
  type SerializedScene,
} from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { isUnlitMaterial } from "./unlit-material";
import {
  actorIdFromMeshName,
  applySceneToBabylonScene,
  actorVisualFingerprint,
  clearSceneMeshes,
  createPrimitiveMesh,
  editorComponentMeshName,
  editorMeshKindOf,
  editorMeshName,
  helperBillboardIconOf,
  needsOriginRoot,
  SceneActorIndex,
} from "./scene-loader";
import { isEditorVolumeMesh } from "./editor-volume";
import { isColliderVisualMesh } from "./collider-visual";
import { unlitBinding } from "./unlit-material-blocks";
import { authoredShadowParticipation } from "./shadow-mesh-policy";

function lightComponent(
  color: [number, number, number] = [1, 1, 1],
): SerializedComponent {
  return {
    id: "light",
    classId: "LightComponent",
    properties: { intensity: 1, color, lightKind: "point" },
  };
}

function sceneWithActors(
  actors: SerializedScene["actors"],
): SerializedScene {
  return { ...createDefaultScene(), actors };
}

function countSceneMeshes(scene: Scene): number {
  return scene.meshes.filter((mesh) => mesh.name !== "__root__").length;
}

describe("scene-loader", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  function createHandle() {
    const handle = createTestEngine();
    handles.push(handle);
    return handle;
  }

  it("leaves unlit 3D Text and Sprites out of shadow maps until Cast Shadows is set, and follows an edit", () => {
    const { scene } = createHandle();
    const visual = (id: string, classId: string, properties: Record<string, unknown>) =>
      createActor(id, id, { components: [{ id: `${id}-visual`, classId, properties }] });
    const actors = () => [
      visual("label", "Text3DComponent", { text: "Label" }),
      visual("lit-label", "Text3DComponent", { text: "Label", castShadows: true }),
      visual("sprite", "SpriteComponent", { assetGuid: null }),
      createActor("crate", "Crate", { components: [createMeshComponent("crate-mesh", "box")] }),
    ];
    const casts = () => ["label", "lit-label", "sprite", "crate"]
      .map((id) => authoredShadowParticipation(scene.getMeshByName(editorMeshName(id))!).castShadows !== false);
    const scene0 = sceneWithActors(actors());
    applySceneToBabylonScene(scene, scene0);
    expect(casts()).toEqual([false, true, false, true]);
    const edited = actors();
    edited[0]!.components[0]!.properties.castShadows = true;
    applySceneToBabylonScene(scene, sceneWithActors(edited));
    expect(casts()).toEqual([true, true, false, true]);
  });

  it("creates editor meshes for the default actor and camera", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(scene, createDefaultScene());
    expect(scene.getMeshByName(editorMeshName("actor-1"))).not.toBeNull();
    expect(scene.getMeshByName(editorMeshName("actor-camera"))).not.toBeNull();
    expect(scene.getMeshByName(editorMeshName("actor-skybox"))).not.toBeNull();
    expect(countSceneMeshes(scene)).toBeGreaterThan(1);
  });

  it("shows a streaming origin as only a billboard and its selected scene name", () => {
    const { scene } = createHandle();
    const actor = createActor("stream", "Streaming", {
      classId: "SceneStreamingActor",
      components: [
        { id: "streaming", classId: "SceneStreamingComponent", properties: { sceneGuid: "other", sceneName: "A" }, parentId: "anchor",
          transform: { position: [2, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
        { id: "anchor", classId: "ActorComponent", properties: {},
          transform: { position: [5, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] } },
        { id: "label", classId: "Text3DComponent", properties: { text: "Stale label", editorOnly: true, size: 0.25 } },
        createMeshComponent("unwanted", "box"),
      ],
    });
    applySceneToBabylonScene(scene, sceneWithActors([actor]));
    const label = scene.getMeshByName(editorComponentMeshName("stream", "label"))!;
    const width = label.getBoundingInfo().boundingBox.extendSize.x;
    expect(label.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    const billboard = scene.getMeshByName(editorComponentMeshName("stream", "streaming"))!;
    expect(billboard.position.x).toBe(9);
    expect(label.parent).toBe(billboard);
    expect(scene.getMeshByName(editorComponentMeshName("stream", "unwanted"))).toBeNull();
    actor.components[0]!.properties.sceneName = "BBBBBBBB";
    applySceneToBabylonScene(scene, sceneWithActors([actor]));
    expect(scene.getMeshByName(editorComponentMeshName("stream", "label"))!.getBoundingInfo().boundingBox.extendSize.x).toBeGreaterThan(width);
  });

  it("resolves streaming labels and parent scene names across actors of a full load", () => {
    const { scene } = createHandle();
    const streaming = (id: string, sceneName: string) => createActor(id, id, {
      classId: "SceneStreamingActor",
      components: [{ id: "streaming", classId: "SceneStreamingComponent", properties: { sceneGuid: "other", sceneName } }],
    });
    const label = (parentId: string) => createActor(`${parentId}-label`, "Label", {
      parentId,
      components: [{ id: "text", classId: "Text3DComponent", properties: { text: "Stale label", editorOnly: true, size: 0.25 } }],
    });
    const actors = [streaming("bare", "A"), streaming("labelled", "A"), label("labelled"), streaming("later", "A"), label("later")];
    applySceneToBabylonScene(scene, sceneWithActors(actors));
    // Only a streaming actor without its own or a child actor's label gets a synthetic one.
    expect(scene.getMeshByName(editorComponentMeshName("bare", "streaming:label"))).not.toBeNull();
    for (const id of ["labelled", "later"]) {
      expect(scene.getMeshByName(editorComponentMeshName(id, "streaming:label"))).toBeNull();
    }
    // A child label shows the parent's scene name, billboarded.
    const child = scene.getMeshByName(editorMeshName("labelled-label"))!;
    expect(child.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    const width = child.getBoundingInfo().boundingBox.extendSize.x;
    actors[1] = streaming("labelled", "BBBBBBBB");
    applySceneToBabylonScene(scene, sceneWithActors(actors));
    expect(scene.getMeshByName(editorMeshName("labelled-label"))!.getBoundingInfo().boundingBox.extendSize.x).toBeGreaterThan(width);
  });

  it("draws a Scene Streaming component's label as high and as large as a placed Scene Streaming actor's", () => {
    const { scene } = createHandle();
    const placed = createSceneStreamingActor("placed", "other", "Cave");
    const added = createActor("added", "Added", { components: [{ id: "streaming", classId: "SceneStreamingComponent", properties: { sceneGuid: "other", sceneName: "Cave" } }] });
    applySceneToBabylonScene(scene, sceneWithActors([placed, added]));
    const label = (actorId: string, componentId: string) => {
      const mesh = scene.getMeshByName(editorComponentMeshName(actorId, componentId))!;
      return { height: mesh.position.y, letters: Math.round(mesh.getBoundingInfo().boundingBox.extendSize.y * 20) / 10 };
    };
    expect(label("placed", "placed-scene-name")).toEqual({ height: 80, letters: 17.5 });
    expect(label("added", "streaming:label")).toEqual({ height: 80, letters: 17.5 });
  });

  it("answers actor-relative visual rules from an index exactly as from the raw actor list", () => {
    const streaming = (id: string) => createActor(id, id, {
      classId: "SceneStreamingActor",
      components: [{ id: "streaming", classId: "SceneStreamingComponent", properties: { sceneGuid: "other", sceneName: "A" } }],
    });
    const label = (id: string, parentId: string) => createActor(id, id, {
      parentId,
      components: [{ id: "text", classId: "Text3DComponent", properties: { text: "Label", editorOnly: true } }],
    });
    const button = (id: string, parentId: string | null) => createActor(id, id, {
      parentId,
      components: [{ id: "btn", classId: "2DButtonComponent", properties: {} }],
    });
    const texture = (id: string) => createActor(id, id, {
      components: [{ id: "tex", classId: "2DTextureComponent", properties: { textureGuid: "tex-1" } }],
    });
    const actors = [
      streaming("bare"), streaming("labelled"), label("labelled-label", "labelled"),
      texture("banner"), button("on-banner", "banner"), button("orphan", "missing"), button("root", null),
      // The first actor with an id answers, as a list scan does.
      texture("twin"), createActor("twin", "Later twin", {}), button("on-twin", "twin"),
    ];
    const index = new SceneActorIndex(actors);
    for (const actor of actors) {
      expect(actorVisualFingerprint(actor, undefined, index)).toBe(actorVisualFingerprint(actor, undefined, actors));
      expect(editorMeshKindOf(actor, undefined, index)).toBe(editorMeshKindOf(actor, undefined, actors));
      expect(needsOriginRoot(actor, index)).toBe(needsOriginRoot(actor, actors));
    }
    const [bare, labelled] = actors as [typeof actors[0], typeof actors[0]];
    expect(actorVisualFingerprint(bare, undefined, index)).not.toBe(actorVisualFingerprint(labelled, undefined, index));
    const kind = (id: string) => editorMeshKindOf(actors.find((actor) => actor.id === id)!, undefined, index);
    expect(kind("on-banner")).not.toBe(kind("root"));
    expect(kind("on-twin")).toBe(kind("on-banner"));
    expect(kind("orphan")).toBe(kind("root"));
  });

  it("replaces meshes when loading a new scene", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(scene, createDefaultScene());
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("box-a", "A", {
          components: [createMeshComponent("c1", "box", "simple")],
        }),
        createActor("box-b", "B", {
          components: [createMeshComponent("c2", "sphere", "simple")],
        }),
      ]),
    );

    expect(scene.getMeshByName(editorMeshName("box-a"))).not.toBeNull();
    expect(scene.getMeshByName(editorMeshName("box-b"))).not.toBeNull();
    expect(scene.getMeshByName(editorMeshName("actor-1"))).toBeNull();
    expect(countSceneMeshes(scene)).toBeGreaterThan(2);
  });

  it("handles an empty actor list", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(scene, createDefaultScene());
    applySceneToBabylonScene(scene, sceneWithActors([]));
    expect(countSceneMeshes(scene)).toBe(0);
  });

  it("clearSceneMeshes removes all non-root meshes", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(scene, createDefaultScene());
    clearSceneMeshes(scene);
    expect(countSceneMeshes(scene)).toBe(0);
  });

  it("places each actor at its serialized transform", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("box-a", "A", {
          transform: {
            position: [1, 2, 3],
            rotation: [0, 0, 0, 1],
            scale: [2, 2, 2],
          },
          components: [createMeshComponent("c1", "box")],
        }),
      ]),
    );

    const box = scene.getMeshByName(editorMeshName("box-a"));
    expect(box).not.toBeNull();
    expect([box!.position.x, box!.position.y, box!.position.z]).toEqual([
      1, 2, 3,
    ]);
    expect(box!.scaling.x).toBe(2);
  });

  it("parents child actors to their parent mesh", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("parent", "Parent"),
        createActor("child", "Child", { parentId: "parent" }),
      ]),
    );

    const child = scene.getMeshByName(editorMeshName("child"));
    expect(child?.parent?.name).toBe(editorMeshName("parent"));
  });

  it("gives every actor's origin pick proxy the 32-segment sphere CreateSphere makes, from one shared geometry", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(scene, sceneWithActors([createActor("a", "A"), createActor("b", "B")]));
    const a = scene.getMeshByName(editorMeshName("a")) as Mesh;
    const b = scene.getMeshByName(editorMeshName("b")) as Mesh;
    const reference = MeshBuilder.CreateSphere("reference", { diameter: 75 }, scene);
    reference.setEnabled(false);
    const referenceVertices = reference.getTotalVertices();
    expect(a.geometry).not.toBeNull();
    expect(b.geometry).toBe(a.geometry);
    expect(a.getVerticesData("position")).toEqual(reference.getVerticesData("position"));
    expect(a.getVerticesData("normal")).toEqual(reference.getVerticesData("normal"));
    expect(a.getIndices()).toEqual(reference.getIndices());
    expect(a._originalBuilderSideOrientation).toBe(reference._originalBuilderSideOrientation);
    // The geometry goes with its last proxy; a later actor makes it again.
    const geometry = a.geometry!;
    a.dispose();
    b.dispose();
    expect(geometry.isDisposed()).toBe(true);
    applySceneToBabylonScene(scene, sceneWithActors([createActor("c", "C")]));
    expect(scene.getMeshByName(editorMeshName("c"))!.getTotalVertices()).toBe(referenceVertices);
  });

  it("represents actors without a mesh as a default billboard at the origin", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([createActor("empty", "Empty")]),
    );
    const origin = scene.getMeshByName(editorMeshName("empty"));
    const icon = scene.getMeshByName(editorComponentMeshName("empty", "billboard"));
    expect(origin!.billboardMode).toBe(Mesh.BILLBOARDMODE_NONE);
    expect(origin!.visibility).toBe(0);
    expect(
      (origin!.metadata as { editorPickProxy?: boolean }).editorPickProxy,
    ).toBe(true);
    expect(icon).not.toBeNull();
    expect(icon!.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    expect(
      (icon!.metadata as { editorBillboard?: string }).editorBillboard,
    ).toBe("default");
  });

  it("represents a LightComponent actor with a lightbulb billboard", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("lamp", "Point Light", { components: [lightComponent()] }),
      ]),
    );
    const origin = scene.getMeshByName(editorMeshName("lamp"));
    const mesh = scene.getMeshByName(editorComponentMeshName("lamp", "light"));
    expect(origin!.billboardMode).toBe(Mesh.BILLBOARDMODE_NONE);
    expect(origin!.visibility).toBe(0);
    expect(origin!.isVisible).toBe(true);
    expect(origin!.isPickable).toBe(true);
    expect(
      (origin!.metadata as { editorPickProxy?: boolean }).editorPickProxy,
    ).toBe(true);
    expect(mesh).not.toBeNull();
    expect(mesh!.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    expect(
      (mesh!.metadata as { editorBillboard?: string }).editorBillboard,
    ).toBe("point_light");
  });

  it("represents a HemisphericFillLightComponent actor with the directional light billboard", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("fill", "Hemispheric Fill", {
          components: [
            {
              id: "fill",
              classId: "HemisphericFillLightComponent",
              properties: { intensity: 0.9, color: [1, 1, 1], groundColor: [0, 0, 0] },
            },
          ],
        }),
      ]),
    );
    const mesh = scene.getMeshByName(editorComponentMeshName("fill", "fill"));
    expect(mesh).not.toBeNull();
    expect(
      (mesh!.metadata as { editorBillboard?: string }).editorBillboard,
    ).toBe("directional_light");
  });

  it("uses a distinct billboard PNG per light kind", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("spot", "Spot", {
          components: [
            {
              id: "light",
              classId: "LightComponent",
              properties: { lightKind: "spot", color: [1, 1, 1] },
            },
          ],
        }),
        createActor("dir", "Sun", {
          components: [
            {
              id: "light",
              classId: "LightComponent",
              properties: { lightKind: "directional", color: [1, 1, 1] },
            },
          ],
        }),
      ]),
    );
    expect(
      (
        scene.getMeshByName(editorComponentMeshName("spot", "light"))!
          .metadata as { editorBillboard?: string }
      ).editorBillboard,
    ).toBe("spot_light");
    expect(
      (
        scene.getMeshByName(editorComponentMeshName("dir", "light"))!
          .metadata as { editorBillboard?: string }
      ).editorBillboard,
    ).toBe("directional_light");
  });

  it("represents a NavMesh actor with the navmesh billboard", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("nav", "NavMesh", {
          components: [{ id: "nav", classId: "NavMeshComponent", properties: {} }],
        }),
      ]),
    );
    const icon = scene.getMeshByName(editorComponentMeshName("nav", "nav"));
    expect(icon!.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    expect(
      (icon!.metadata as { editorBillboard?: string }).editorBillboard,
    ).toBe("navmesh");
  });

  it("uses a solid camera helper and audio and particle billboards", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("cam", "Camera", {
          components: [
            {
              id: "camera",
              classId: "CameraComponent",
              properties: {},
            },
          ],
        }),
        createActor("spk", "Speaker", {
          components: [
            {
              id: "audio",
              classId: "AudioComponent",
              properties: {},
            },
          ],
        }),
        createActor("fx", "Sparks", {
          components: [
            {
              id: "particle",
              classId: "ParticleComponent",
              properties: {},
            },
          ],
        }),
      ]),
    );
    const camera = scene.getMeshByName(editorComponentMeshName("cam", "camera"));
    const audio = scene.getMeshByName(editorComponentMeshName("spk", "audio"));
    const particle = scene.getMeshByName(
      editorComponentMeshName("fx", "particle"),
    );
    expect(scene.getMeshByName(editorMeshName("cam"))!.billboardMode).toBe(
      Mesh.BILLBOARDMODE_NONE,
    );
    expect(camera!.billboardMode).toBe(Mesh.BILLBOARDMODE_NONE);
    expect(camera!.getBoundingInfo().boundingBox.extendSize.z).toBeGreaterThan(0.1);
    expect(audio!.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    expect(
      (audio!.metadata as { editorBillboard?: string }).editorBillboard,
    ).toBe("audio");
    expect(particle!.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    expect(
      (particle!.metadata as { editorBillboard?: string }).editorBillboard,
    ).toBe("particle");
  });

  it("represents a RigidBodyComponent actor with the default billboard, not a white cube", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("body", "Body", {
          components: [
            {
              id: "rb",
              classId: "RigidBodyComponent",
              properties: { motionType: "dynamic" },
            },
          ],
        }),
      ]),
    );
    const origin = scene.getMeshByName(editorMeshName("body"));
    const icon = scene.getMeshByName(editorComponentMeshName("body", "billboard"));
    expect(origin!.billboardMode).toBe(Mesh.BILLBOARDMODE_NONE);
    expect(origin!.visibility).toBe(0);
    expect(
      (origin!.metadata as { editorPickProxy?: boolean }).editorPickProxy,
    ).toBe(true);
    expect(icon).not.toBeNull();
    expect(icon!.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    expect(
      (icon!.metadata as { editorBillboard?: string }).editorBillboard,
    ).toBe("default");
    expect(icon!.getBoundingInfo().boundingBox.extendSize.x).toBeGreaterThan(
      0.1,
    );
  });

  it("keeps the default billboard for empty and RigidBody children of a mesh actor", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("gun", "Gun", {
          components: [createMeshComponent("c1", "box")],
        }),
        createActor("muzzle", "Muzzle", { parentId: "gun" }),
        createActor("body", "Body", {
          parentId: "gun",
          components: [
            {
              id: "rb",
              classId: "RigidBodyComponent",
              properties: { motionType: "dynamic" },
            },
          ],
        }),
      ]),
    );
    for (const id of ["muzzle", "body"]) {
      const origin = scene.getMeshByName(editorMeshName(id));
      const icon = scene.getMeshByName(editorComponentMeshName(id, "billboard"));
      expect(origin!.isPickable).toBe(true);
      expect(
        (icon!.metadata as { editorBillboard?: string }).editorBillboard,
      ).toBe("default");
      expect(icon!.isVisible).toBe(true);
    }
  });

  it("draws a ColliderComponent as world-space dashed geometry parented with local TRS", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("body", "Body", {
          components: [
            {
              id: "rb",
              classId: "RigidBodyComponent",
              properties: { motionType: "dynamic" },
            },
            {
              id: "col",
              classId: "ColliderComponent",
              properties: {
                shape: { kind: "box", halfExtents: { x: 50, y: 25, z: 50 } },
              },
              transform: {
                position: [100, 200, 300],
                rotation: [0, 0, 0, 1],
                scale: [2, 1, 1],
              },
            },
          ],
        }),
      ]),
    );
    const origin = scene.getMeshByName(editorMeshName("body"));
    const dashes = scene.getMeshByName(editorComponentMeshName("body", "col"));
    expect(origin!.visibility).toBe(0);
    expect(dashes).not.toBeNull();
    expect(dashes!.parent).toBe(origin);
    expect(dashes!.isPickable).toBe(false);
    expect([dashes!.position.x, dashes!.position.y, dashes!.position.z]).toEqual(
      [100, 200, 300],
    );
    expect(dashes!.scaling.x).toBe(2);
    expect(dashes!.renderingGroupId).toBe(1);
    expect(dashes!.getChildMeshes().length).toBeGreaterThan(0);
  });

  it("draws MeshComponent simple collision dashes as unpickable children", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("crate", "Crate", {
          components: [createMeshComponent("mesh", "box", "simple")],
        }),
      ]),
    );
    const mesh = scene.getMeshByName(editorMeshName("crate"));
    const dash = mesh
      ?.getChildMeshes()
      .find((child) => child instanceof Mesh && isColliderVisualMesh(child));
    expect(dash).toBeTruthy();
    expect(dash!.isPickable).toBe(false);
    expect(dash!.parent).toBe(mesh);
  });

  it.each(["drawMeshCollision is false", "mode is none", "the scene is 2D"] as const)(
    "skips MeshComponent collision dashes when %s",
    (reason) => {
      const { scene } = createHandle();
      const component = createMeshComponent("mesh", "box");
      if (reason === "mode is none") component.properties.collisionMode = "none";
      const actors = [createActor("crate", "Crate", { components: [component] })];
      applySceneToBabylonScene(
        scene,
        reason === "the scene is 2D" ? { ...createDefaultScene("2d"), actors } : sceneWithActors(actors),
        reason === "drawMeshCollision is false" ? { drawMeshCollision: false } : undefined,
      );
      const mesh = scene.getMeshByName(editorMeshName("crate"));
      expect(
        mesh
          ?.getChildMeshes()
          .some((child) => child instanceof Mesh && isColliderVisualMesh(child)),
      ).toBe(false);
    },
  );
  it("includes Mesh collision mode in the visual fingerprint", () => {
    const actor = createActor("crate", "Crate", {
      components: [createMeshComponent("mesh", "box", "simple")],
    });
    const none = {
      ...actor,
      components: [
        { ...actor.components[0]!, properties: { ...actor.components[0]!.properties, collisionMode: "none" } },
      ],
    };
    expect(actorVisualFingerprint(none)).not.toBe(actorVisualFingerprint(actor));
  });

  it("parents the camera model under the authored actor origin", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("cam", "Camera", {
          transform: {
            position: [1, 2, 3],
            rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
            scale: [1, 1, 1],
          },
          components: [
            {
              id: "camera",
              classId: "CameraComponent",
              properties: {},
            },
          ],
        }),
      ]),
    );
    const origin = scene.getMeshByName(editorMeshName("cam"));
    const icon = scene.getMeshByName(editorComponentMeshName("cam", "camera"));
    expect(origin!.billboardMode).toBe(Mesh.BILLBOARDMODE_NONE);
    expect(origin!.rotationQuaternion!.y).toBeCloseTo(Math.SQRT1_2, 5);
    expect(icon!.billboardMode).toBe(Mesh.BILLBOARDMODE_NONE);
    expect(icon!.parent).toBe(origin);
  });

  it("keeps a MeshComponent visual when the actor also has a LightComponent", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("lamp", "Lamp", {
          components: [createMeshComponent("mesh", "box"), lightComponent()],
        }),
      ]),
    );
    const mesh = scene.getMeshByName(editorMeshName("lamp"));
    expect(mesh).not.toBeNull();
    expect(mesh!.billboardMode).toBe(Mesh.BILLBOARDMODE_NONE);
    expect(
      (mesh!.metadata as { editorBillboard?: string } | null)?.editorBillboard,
    ).toBeUndefined();
  });

  it("keeps an operating light billboard white for an authored red light", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("lamp", "Red Light", {
          components: [lightComponent([1, 0.2, 0.1])],
        }),
      ]),
    );
    const mesh = scene.getMeshByName(editorComponentMeshName("lamp", "light"))!;
    expect(unlitBinding(mesh).color).toEqual([1, 1, 1]);
  });

  it("hides invisible actors and unlocks pickability from the locked flag", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("hidden", "Hidden", { visible: false, locked: true }),
      ]),
    );
    const mesh = scene.getMeshByName(editorMeshName("hidden"))!;
    expect(mesh.isVisible).toBe(false);
    expect(mesh.isPickable).toBe(false);
  });

  it("maps mesh names back to actor ids", () => {
    expect(actorIdFromMeshName(editorMeshName("abc"))).toBe("abc");
    expect(actorIdFromMeshName("actor-3")).toBeNull();
    expect(actorIdFromMeshName(`${editorMeshName("abc")}:drawn`)).toBe("abc");
    expect(actorIdFromMeshName("editorActor:ground:layer-1:0:0")).toBe("ground");
    expect(actorIdFromMeshName("editorActor:ground:layer-1:0:0:anim")).toBe(
      "ground",
    );
    expect(actorIdFromMeshName("editorActor:ground:layer-1:0:0:a1")).toBe(
      "ground",
    );
    expect(actorIdFromMeshName("editorActor:ground:layer-1:0:0:a1:anim")).toBe(
      "ground",
    );
    expect(
      actorIdFromMeshName(editorComponentMeshName("hero", "prefab-mesh")),
    ).toBe("hero");
  });

  it("parents offset component meshes under the actor origin", () => {
    const { scene } = createHandle();
    const box = createMeshComponent("box", "box");
    const sphere = {
      ...createMeshComponent("sphere", "sphere"),
      transform: {
        position: [2, 0, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      },
    };
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("hero", "Hero", {
          transform: {
            position: [5, 1, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [box, sphere],
        }),
      ]),
    );
    const root = scene.getMeshByName(editorMeshName("hero"));
    const boxMesh = scene.getMeshByName(editorComponentMeshName("hero", "box"));
    const sphereMesh = scene.getMeshByName(
      editorComponentMeshName("hero", "sphere"),
    );
    expect(root?.position.x).toBe(5);
    expect(root?.position.y).toBe(1);
    expect(boxMesh?.parent).toBe(root);
    expect(sphereMesh?.parent).toBe(root);
    expect(boxMesh?.position.x).toBe(0);
    expect(sphereMesh?.position.x).toBe(2);
  });

  it("attaches the link that closes a component parent cycle to the actor origin", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("hero", "Hero", {
          components: [
            { id: "a", classId: "SceneComponent", parentId: "b", properties: {} },
            { id: "b", classId: "SceneComponent", parentId: "a", properties: {} },
            { ...createMeshComponent("box", "box"), parentId: "a" },
            { ...createMeshComponent("sphere", "sphere"), parentId: "cube" },
            { ...createMeshComponent("cube", "box"), parentId: "sphere" },
          ],
        }),
      ]),
    );
    const root = scene.getMeshByName(editorMeshName("hero"));
    const mesh = (id: string) => scene.getMeshByName(editorComponentMeshName("hero", id));
    expect(mesh("box")?.parent).toBe(root);
    expect(mesh("sphere")?.parent).toBe(mesh("cube"));
    expect(mesh("cube")?.parent).toBe(root);
  });

  it("keeps a nested child actor origin at the child transform", () => {
    const { scene } = createHandle();
    const sphere = {
      ...createMeshComponent("sphere", "sphere"),
      transform: {
        position: [2, 0, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      },
    };
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("parent", "Parent", {
          components: [createMeshComponent("box", "box")],
        }),
        createActor("child", "Child", {
          parentId: "parent",
          transform: {
            position: [4, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [sphere],
        }),
      ]),
    );
    const parent = scene.getMeshByName(editorMeshName("parent"));
    const childRoot = scene.getMeshByName(editorMeshName("child"));
    const childSphere = scene.getMeshByName(
      editorComponentMeshName("child", "sphere"),
    );
    expect(childRoot?.parent).toBe(parent);
    expect(childRoot?.position.x).toBe(4);
    expect(childSphere?.parent).toBe(childRoot);
    expect(childSphere?.position.x).toBe(2);
  });

  it("maps empty and helper actors to dedicated billboard kinds, not a box", () => {
    expect(editorMeshKindOf(createActor("empty", "Empty"))).toBe("billboard:default");
    expect(helperBillboardIconOf(createActor("empty", "Empty"))).toBe("default");
    expect(
      helperBillboardIconOf(
        createActor("lamp", "Lamp", { components: [lightComponent()] }),
      ),
    ).toBe("point_light");
    expect(
      helperBillboardIconOf(
        createActor("mesh", "Mesh", {
          components: [createMeshComponent("c1", "box")],
        }),
      ),
    ).toBeNull();
  });

  it("does not spawn a 0.25 cube for an unknown MeshComponent kind", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("odd", "Odd", {
          components: [createMeshComponent("c1", "mystery")],
        }),
      ]),
    );
    const mesh = scene.getMeshByName(editorMeshName("odd"))!;
    expect(
      (mesh.metadata as { editorBillboard?: string } | null)?.editorBillboard,
    ).toBeUndefined();
    expect(mesh.getBoundingInfo().boundingBox.extendSize.x).toBeGreaterThan(0.2);
  });

  it("draws a NavMesh Blocker as a dotted volume plus a default billboard at the center", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("block", "NavMesh Blocker", {
          transform: {
            position: [2, 1, 0],
            rotation: [0, 0, 0, 1],
            scale: [3, 2, 4],
          },
          components: [
            {
              id: "vol",
              classId: "NavMeshBlockerComponent",
              properties: { kind: "box", dynamic: false },
            },
          ],
        }),
      ]),
    );
    const origin = scene.getMeshByName(editorMeshName("block"));
    const volume = scene.getMeshByName(editorComponentMeshName("block", "vol"));
    const icon = scene.getMeshByName(
      editorComponentMeshName("block", "billboard"),
    );
    expect(origin!.visibility).toBe(0);
    expect(isEditorVolumeMesh(volume!)).toBe(true);
    expect(volume!.isPickable).toBe(true);
    expect(volume!.visibility).toBe(1);
    expect(unlitBinding(volume!).alpha).toBe(0);
    expect(volume!.parent).toBe(origin);
    expect(icon!.parent).toBe(origin);
    expect(icon!.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    icon!.computeWorldMatrix(true);
    expect(icon!.absoluteScaling.x).toBeCloseTo(1);
    expect(icon!.absoluteScaling.y).toBeCloseTo(1);
    expect(icon!.absoluteScaling.z).toBeCloseTo(1);
    expect(
      (icon!.metadata as { editorBillboard?: string }).editorBillboard,
    ).toBe("default");
  });

  it("draws a Blocking Volume as a blue dotted box plus a default billboard", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("wall", "Blocking Volume", {
          components: [
            {
              id: "vol",
              classId: "BlockingVolumeComponent",
              properties: {},
            },
          ],
        }),
      ]),
    );
    const volume = scene.getMeshByName(editorComponentMeshName("wall", "vol"));
    const icon = scene.getMeshByName(
      editorComponentMeshName("wall", "billboard"),
    );
    expect(isEditorVolumeMesh(volume!)).toBe(true);
    expect(
      (icon!.metadata as { editorBillboard?: string }).editorBillboard,
    ).toBe("default");
  });

  it("builds a pickable origin marker for meshKind pivot", () => {
    const { scene } = createHandle();
    const mesh = createPrimitiveMesh(scene, "origin", "pivot");
    expect(mesh.isPickable).toBe(true);
    expect(mesh.getChildMeshes().length).toBeGreaterThan(0);
    expect(scene.getMeshByName("origin:axis-x")).not.toBeNull();
    expect(scene.getMeshByName("origin:axis-y")).not.toBeNull();
    expect(scene.getMeshByName("origin:axis-z")).not.toBeNull();
    mesh.dispose();
    expect(scene.getMaterialByName("origin-pivot")).toBeNull();
  });

  it("builds a native-sized 2DTexture overlay plane in the editor viewport", () => {
    const { scene } = createHandle();
    const png = pngIhdr(64, 32);
    const component: SerializedComponent = {
      id: "tex",
      classId: "2DTextureComponent",
      properties: { textureGuid: "tex-64x32", hitTest: "ignore" },
    };
    const actor = createActor("banner", "Banner", { components: [component] });
    const assets = {
      pixelsPerUnit: 100,
      textureBytes: new Map([["tex-64x32", png]]),
    };
    applySceneToBabylonScene(scene, sceneWithActors([actor]), assets);
    const mesh = scene.getMeshByName(editorMeshName("banner"));
    expect(mesh).not.toBeNull();
    expect(isUnlitMaterial(mesh!.material)).toBe(true);
    mesh!.refreshBoundingInfo(false, false);
    const extent = mesh!.getBoundingInfo().boundingBox.extendSize;
    expect(extent.x * 2).toBeCloseTo(64);
    expect(extent.y * 2).toBeCloseTo(32);
    expect(actorVisualFingerprint(actor, assets)).toContain("tex-64x32");
    expect(actorVisualFingerprint(actor, assets)).toContain("64x32");
    const taller = {
      ...assets,
      textureBytes: new Map([["tex-64x32", pngIhdr(64, 64)]]),
    };
    expect(actorVisualFingerprint(actor, taller)).not.toBe(
      actorVisualFingerprint(actor, assets),
    );
  });

  it("builds unlit editor planes for 2DMaterial, 2DButton, and 2DPanel", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("mat", "Mat", {
          components: [
            {
              id: "m",
              classId: "2DMaterialComponent",
              properties: { materialGuid: "mat-1" },
            },
          ],
        }),
        createActor("btn", "Btn", {
          components: [{ id: "b", classId: "2DButtonComponent", properties: {} }],
        }),
        createActor("panel", "Panel", {
          transform: {
            position: [0, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [4, 2, 1],
          },
          components: [
            {
              id: "p",
              classId: "2DPanelComponent",
              properties: {
                source: "texture",
                textureGuid: "tex-1",
                marginLeft: 0.1,
                marginRight: 0.1,
                marginTop: 0.1,
                marginBottom: 0.1,
              },
            },
          ],
        }),
      ]),
    );
    const material = scene.getMeshByName(editorMeshName("mat"));
    const button = scene.getMeshByName(editorMeshName("btn"));
    const panel = scene.getMeshByName(editorMeshName("panel"));
    expect(isUnlitMaterial(material!.material)).toBe(true);
    expect(isUnlitMaterial(button!.material)).toBe(true);
    expect(isUnlitMaterial(panel!.material)).toBe(true);
    expect(panel!.getTotalVertices()).toBeGreaterThan(8);
    for (const mesh of [material!, button!, panel!]) {
      mesh.dispose();
      expect(scene.getMaterialByName(`${mesh.name}-unlit`)).toBeNull();
    }
  });

  it("fingerprints 2DPanel dest from actor scale so 9-slice rebuilds on resize", () => {
    const actor = createActor("panel", "Panel", {
      transform: {
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [4, 2, 1],
      },
      components: [
        {
          id: "p",
          classId: "2DPanelComponent",
          properties: { source: "texture", textureGuid: "tex-1" },
        },
      ],
    });
    const scaled = actorVisualFingerprint(actor);
    const unit = actorVisualFingerprint({
      ...actor,
      transform: {
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
    });
    expect(scaled).not.toBe(unit);
    expect(scaled).toContain("4");
    expect(scaled).toContain("2");
  });

  it("does not add a 2DButton quad when a sibling or parent overlay visual exists", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(
      scene,
      sceneWithActors([
        createActor("banner", "Banner", {
          components: [
            {
              id: "tex",
              classId: "2DTextureComponent",
              properties: { textureGuid: "tex-1" },
            },
            { id: "btn", classId: "2DButtonComponent", properties: {} },
          ],
        }),
        createActor("child", "Child", {
          parentId: "banner",
          components: [{ id: "btn", classId: "2DButtonComponent", properties: {} }],
        }),
      ]),
    );
    const banner = scene.getMeshByName(editorMeshName("banner"));
    expect(isUnlitMaterial(banner!.material)).toBe(true);
    const child = scene.getMeshByName(editorMeshName("child"));
    expect(child?.visibility).toBe(0);
    expect(child?.isPickable).toBe(false);
  });

  it("adds a 2DButton quad beside a sibling visual while the button names a state Material, never one that makes its parent clickable", () => {
    const { scene } = createHandle();
    const button = { id: "btn", classId: "2DButtonComponent", properties: { normalMaterialGuid: "ui" } };
    applySceneToBabylonScene(scene, sceneWithActors([
      createActor("dialog", "Dialog", { components: [{ id: "bg", classId: "2DPanelComponent", properties: {} }] }),
      createActor("ok", "OK", { parentId: "dialog", components: [button, { id: "label", classId: "2DTextComponent", properties: { text: "OK" } }] }),
      createActor("hit", "Hit", { parentId: "dialog", components: [button] }),
    ]));
    expect(scene.getMeshByName(editorComponentMeshName("ok", "btn"))).not.toBeNull();
    expect(scene.getMeshByName(editorComponentMeshName("ok", "label"))).not.toBeNull();
    expect(scene.getMeshByName(editorMeshName("hit"))?.isPickable).toBe(false);
  });

  it("adds a quad for each 2DButton of a Class that holds its label or draws a Material on its panel, a Prefab preview's stand-in too", () => {
    const { scene } = createHandle();
    const button = (id: string, parentId: string | null, properties: Record<string, unknown> = {}) => ({ id, classId: "2DButtonComponent", parentId, properties });
    const label = (id: string) => ({ id: `${id}-label`, classId: "2DTextComponent", parentId: id, properties: { text: id } });
    const panel = { id: "panel", classId: "2DPanelComponent", properties: {} };
    applySceneToBabylonScene(scene, sceneWithActors([
      createActor("menu", "Menu", { components: [{ id: "column", classId: "2DVerticalBoxComponent", properties: {} }, button("play", "column"), label("play"), button("quit", "column"), label("quit")] }),
      createActor("panel", "Panel", { components: [panel] }),
      createActor("tinted", "Tinted", { parentId: "panel", components: [button("tinted", null, { normalMaterialGuid: "ui" })] }),
      createActor("plain", "Plain", { parentId: "panel", components: [button("plain", null)] }),
    ]));
    expect(["play", "quit"].map((id) => scene.getMeshByName(editorComponentMeshName("menu", id))?.isPickable)).toEqual([true, true]);
    expect(["tinted", "plain"].map((id) => scene.getMeshByName(editorMeshName(id))?.isPickable)).toEqual([true, false]);
  });
});

/** PNG signature + IHDR width/height — CRC omitted. */
function pngIhdr(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0, 0, 0, 13], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}
