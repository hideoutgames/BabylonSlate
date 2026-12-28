import { afterEach, expect, it } from "vitest";
import { engineDefaultSkyboxFaceUrl } from "./default-skybox/faces";
import { configureGltfMeshDecoders } from "./gltf-mesh-decoders";
import { hostedFileUrl, setHostedFileVersion } from "./hosted-file";
import { configureKtx2Transcoder } from "./ktx2-transcoder";

afterEach(() => setHostedFileVersion(""));

const decoders = () => {
  const container = { URLConfig: {} as Record<string, string | null> };
  configureKtx2Transcoder(container, "/game/ktx2/");
  const urls = configureGltfMeshDecoders({ DefaultConfiguration: {} }, { Configuration: { decoder: { url: "" } } },
    { dracoBasePath: "/game/draco/", meshoptBasePath: "/game/meshopt/" });
  return [...Object.values(container.URLConfig), urls.draco.wasmUrl, urls.draco.wasmBinaryUrl, urls.meshopt.url, engineDefaultSkyboxFaceUrl("px")];
};

it("asks for every fixed-name runtime file by the game's build, and by plain name without one", () => {
  const plain = decoders();
  expect(plain.some((url) => url!.includes("?"))).toBe(false);
  setHostedFileVersion("abc123");
  expect(decoders()).toEqual(plain.map((url) => `${url}?v=abc123`));
  expect(hostedFileUrl("havok/HavokPhysics.wasm")).toBe("havok/HavokPhysics.wasm?v=abc123");
});
