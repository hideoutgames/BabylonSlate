import { expect, test } from "@playwright/test";
import { openMainScene, openTestProject } from "./open-test-project";
import { waitForIsolation } from "./snapshot-transport";

// docs/start/install.md, as a guest in the browser, and docs/start/units.md, by the names and values the pages give.

test("the account menu and the Account window have what the page says for a guest", async ({ page }) => {
  await page.goto("/");
  await waitForIsolation(page);
  await expect(page.getByRole("link", { name: /Join our Discord/ }).or(page.getByRole("button", { name: /Join our Discord/ })).first()).toBeVisible();
  await page.getByText("Guest", { exact: true }).first().click();
  const menu = page.getByRole("menu");
  for (const item of [/Manage Account$/, "Engine Settings", "Changelog", "Discord Server"]) await expect(menu.getByRole("menuitem", { name: item })).toBeVisible();
  await menu.getByText("Manage Account", { exact: true }).click();
  const account = page.getByRole("dialog");
  for (const section of ["Account", "Subscription", "Application"]) await expect(account.getByText(section, { exact: true }).first()).toBeVisible();
  await account.getByText("Application", { exact: true }).first().click();
  for (const setting of ["Theme", "Compact Mode", "Third-Party Notices"]) await expect(account.getByText(setting, { exact: true }).first()).toBeVisible();
});

test("sizes, gravity and a new camera are in the units the page gives", async ({ page }) => {
  test.setTimeout(90_000);
  await openTestProject(page);
  await openMainScene(page);
  const box = (name: string) => page.getByRole("textbox", { name, exact: true }).first();
  await expect(box("Gravity Y")).toHaveValue("-981");
  await page.getByRole("button", { name: "Add Actor" }).click();
  const places = page.getByRole("dialog", { name: "Place Actors" });
  await places.getByPlaceholder(/Search/).fill("Camera");
  await places.getByRole("option", { name: /^Camera The view/ }).dblclick();
  await expect(box("Near Clip").or(box("Near")).first()).toHaveValue("10");
  await expect(box("Far Clip").or(box("Far")).first()).toHaveValue("100000");
});
