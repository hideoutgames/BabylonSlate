import { expect, test, type Page } from "@playwright/test";
import { createActor, createDefaultScene, createMeshComponent, identitySerializedTransform } from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { pickCatalogItem } from "./pick-catalog-item";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";
import { setPreviewScene } from "./preview-parity";

type Visual = { visible: boolean; position: number[] };
type Hosts = { __hapticPlayTest?: { visuals(): Visual[] }; __hapticPlayerTest?: { visuals(): Visual[] } };

const field = (page: Page, actor: string, key: string) =>
  page.getByTestId(new RegExp(`^property-${actor}-.*-${key}$`)).filter({ visible: true });

async function type(page: Page, actor: string, key: string, value: string): Promise<void> {
  await field(page, actor, key).fill(value);
  await field(page, actor, key).press("Enter");
}

async function add(page: Page, classId: string, name: string): Promise<void> {
  await page.getByTestId("details-add-component").click();
  await pickCatalogItem(page, "add-component-catalog", classId, name);
}

/** Where the three boxes, told apart by their Z, are drawn. */
const readPositions = () => {
  const host = globalThis as unknown as Hosts;
  const visuals = (host.__hapticPlayTest ?? host.__hapticPlayerTest)?.visuals() ?? [];
  return [150, 450, 750].map((z) => visuals.find(({ visible, position }) => visible && Math.abs(position[2]! - z) < 20)?.position.map(Math.round) ?? null);
};

/** The pendulum has swung to rest below its post, the locked box floats where it was placed and the free one has fallen. */
async function expectSettled(read: () => Promise<(number[] | null)[]>): Promise<void> {
  let seen: (number[] | null)[] = [];
  await expect.poll(async () => {
    seen = await read();
    const [pendulum, locked, free] = seen;
    return !!pendulum && Math.abs(pendulum[0]!) < 15 && Math.abs(pendulum[1]! - 200) < 15 &&
      !!locked && Math.abs(locked[1]! - 400) < 3 && (!free || free[1]! < 0) || JSON.stringify(seen);
  }, { timeout: 60_000 }).toBe(true);
}

test("a Rigid Body, Collider and Physics Constraint set up in the Inspector act alike in Play and Preview Build", async ({ page }) => {
  test.setTimeout(240_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  const scene = createDefaultScene();
  scene.settings.physicsWorld = "3d";
  const boxed = (id: string, name: string, position: [number, number, number]) => createActor(id, name, {
    transform: { ...identitySerializedTransform(), position }, components: [createMeshComponent(`${id}-mesh`, "box")],
  });
  // The post is drawn away from the pendulum's lane and joined by its anchor.
  scene.actors.push(boxed("post", "Post", [0, 400, -750]), boxed("arm", "Arm", [200, 400, 150]), boxed("held", "Held", [0, 400, 450]), boxed("free", "Free", [0, 400, 750]));
  await setPreviewScene(page, scene);
  const select = (id: string) => page.getByTestId(`tree-row-actor:${id}`).click();

  for (const id of ["post", "arm", "held", "free"]) {
    await select(id);
    await add(page, "RigidBodyComponent", "Rigid Body");
    await add(page, "ColliderComponent", "Collider");
  }
  await select("held");
  await field(page, "held", "lockPosition-bit-1").click();
  await select("post");
  await field(page, "post", "motionType").click();
  await page.getByRole("option", { name: "Static" }).click();
  // A Static body shows only its Motion Type.
  await expect(field(page, "post", "mass")).toHaveCount(0);
  await expect(field(page, "post", "lockPosition-bit-1")).toHaveCount(0);

  await select("arm");
  await type(page, "arm", "mass", "3");
  await type(page, "arm", "linearDamping", "5");
  await field(page, "arm", "shape-kind").click();
  await page.getByRole("option", { name: "Sphere" }).click();
  await type(page, "arm", "shape-radius", "20");
  await add(page, "PhysicsConstraintComponent", "Physics Constraint");
  await field(page, "arm", "targetActorId").click();
  await page.getByRole("dialog").getByText("Post", { exact: true }).click();
  await type(page, "arm", "anchorA-x", "-200");
  await type(page, "arm", "anchorB-z", "900");
  await expect(field(page, "arm", "mass")).toHaveValue(/^3/);
  await page.screenshot({ path: test.info().outputPath("inspector.png") });

  await clickPlayAndWaitForOverlay(page);
  await expectSettled(() => page.evaluate(readPositions));
  await page.screenshot({ path: test.info().outputPath("play.png") });
  await page.getByTestId("play-overlay-close").click();

  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  const root = await waitForPreviewBuildBoot(page);
  await expectSettled(() => root.evaluate(readPositions));
  await page.screenshot({ path: test.info().outputPath("preview.png") });
  await page.getByTestId("preview-build-close").click();
});
