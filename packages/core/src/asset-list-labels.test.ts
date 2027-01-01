import { expect, it } from "vitest";
import { assetListLabels } from "./asset-list-labels";

it("names the folder of each asset whose label another one has, and the file where they share the folder", () => {
  expect(assetListLabels([
    { label: "Enemy", path: "Content/Forest/Enemy.class.hasset" },
    { label: "Hero", path: "Content/Hero.class.hasset" },
    { label: "Enemy", path: "Content/Enemy_2.class.hasset" },
    { label: "Enemy", path: "Content/Enemy_3.class.hasset" },
    { label: "Actor" },
    { label: "Actor", path: "Content/Actor_2.class.hasset" },
  ])).toEqual([
    "Enemy (Content/Forest)",
    "Hero",
    "Enemy (Content/Enemy_2.class.hasset)",
    "Enemy (Content/Enemy_3.class.hasset)",
    "Actor",
    "Actor (Content)",
  ]);
});
