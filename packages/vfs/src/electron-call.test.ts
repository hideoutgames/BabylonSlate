import { afterEach, expect, it, vi } from "vitest";
import { createAuthBrowser } from "./auth-browser";
import { createAccountSecretStore, createSecretStore } from "./create-secret-store";
import { electronFileTransfer } from "./native-file-transfer";
import { createNativeHttp } from "./native-http";
import { getElectronFileTransferBridge } from "./platform";
import { getProjectFilesHost } from "./project-files-host";
import { saveFile } from "./save-file";

afterEach(() => vi.unstubAllGlobals());

/** Each host action whose failure a person reads, by the channel it crosses. */
const HOST_ACTIONS: Array<[channel: string, act: () => Promise<unknown> | undefined]> = [
  ["project:openPath", () => getProjectFilesHost()?.openExternally("assets/Code/Mover.ts")],
  ["file:save", () => saveFile("Theme.json", new Blob(["{}"]))],
  ["lfs:fetch", () => createNativeHttp()?.({ method: "GET", url: "https://git.example/info/refs", headers: {} })],
  ["files:transfer", () => electronFileTransfer(getElectronFileTransferBridge()!).transfer(
    { id: "node:/p/Game", name: "Game", tier: "external" }, { method: "GET", url: "https://git.example/objects/1", headers: {}, path: "assets/a" })],
  ["auth:open-browser", () => createAuthBrowser()?.open("https://accounts.example/authorize", "haptic://sso-callback")],
  ["secrets:get", () => createSecretStore().get("source-control:credentials")],
  ["secrets:set", () => createSecretStore().set("source-control:credentials", "[]")],
  ["secrets:delete", () => createSecretStore().delete("source-control:credentials")],
  ["account-secrets:get", () => createAccountSecretStore().get("account")],
  ["account-secrets:set", () => createAccountSecretStore().set("account", "token")],
  ["account-secrets:delete", () => createAccountSecretStore().delete("account")],
];

it.each(HOST_ACTIONS)("%s fails with main's own words, not Electron's", async (channel, action) => {
  /** As the preload's `ipcRenderer.invoke`, whose rejection carries only this message. */
  const invoke = (called: string) => async () => {
    throw new Error(`Error invoking remote method '${called}': Error: The disk said no to ${called}.`);
  };
  const secrets = (scope: string) => ({ get: invoke(`${scope}:get`), set: invoke(`${scope}:set`), delete: invoke(`${scope}:delete`) });
  vi.stubGlobal("haptic", {
    userData: {},
    projectFiles: { openPath: invoke("project:openPath"), onChanged: () => () => {} },
    files: { save: invoke("file:save") },
    http: { fetch: invoke("lfs:fetch") },
    fileTransfer: { transfer: invoke("files:transfer"), cancel: async () => {}, onProgress: () => () => {} },
    authBrowser: { open: invoke("auth:open-browser") },
    secrets: secrets("secrets"),
    accountSecrets: secrets("account-secrets"),
  });
  const error = await action()?.catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toBe(`The disk said no to ${channel}.`);
});
