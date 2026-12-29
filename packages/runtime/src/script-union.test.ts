import { expect, it } from "vitest";
import { createScriptUnion } from "./script-union";

const script = (classId: string) => ({ assetGuid: classId, classId, source: `// ${classId}`, anchors: [], entryPoints: [] });

it("lists the scripts the game holds once until they change, and a list that equals no other while that is not known", () => {
  const union = createScriptUnion([script("Enemy")]);
  const listed = union.scripts;
  expect(union.scripts).toBe(listed);
  union.delivered({ type: "loadScripts", replace: true, scripts: [script("Enemy"), script("Boss")] });
  expect(union.scripts).toHaveLength(2);
  union.forget();
  // Two scopes held meanwhile may have been prepared with different Classes.
  expect(union.scripts[0]).not.toBe(union.scripts[0]);
});
