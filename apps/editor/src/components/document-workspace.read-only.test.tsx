import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createDefaultSpritePayload } from "@haptic/assets";
import type { DocumentsOverrides } from "../testing/document-context-mock";
import { DocumentWorkspace } from "./document-workspace";

const harness = vi.hoisted(() => ({
  docs: null as unknown,
  passthrough: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => harness.docs as DocumentsOverrides));
vi.mock("../context/audio-reverb-bake-context", () => ({ AudioReverbBakeProvider: harness.passthrough }));
vi.mock("./document-lock-banner", () => ({ DocumentLockBanner: () => null }));
// The windows stand in as one Inspector field; what a document's own windows hold is their tests' concern.
vi.mock("../shell/dockview-shell", async () => {
  const { PropertyGrid } = await import("@haptic/editor-kit");
  return { DockviewShell: () => <PropertyGrid rows={[{ kind: "text", id: "family", label: "Family", value: "Onest", onChange: () => {} }]} /> };
});

afterEach(cleanup);

it("disables the fields of a document that takes no edit: one in read-only content, such as an engine plugin's, or one a teammate has locked", () => {
  const plugin = (folderPath: string, readOnly: boolean) => ({ folderPath, settingsPath: `${folderPath}/plugin.hasset`, readOnly });
  const familyDisabled = (path: string) => {
    const id = `sprite:${path}`;
    harness.docs = {
      tabOrder: [id],
      activeDocumentId: id,
      openDocuments: [{ id, ref: { kind: "sprite", path, label: path }, content: createDefaultSpritePayload(), layout: null }],
      projectDocument: { metadata: { name: "Test" }, settings: { editorUtilityObjects: [] } },
      assetRegistry: null,
      sourceControl: { enabled: false, lockPrompt: [], isDocumentReadOnly: (at: string) => at === "assets/Locked.hasset" },
      pluginDescriptors: [plugin("engine-content", true), plugin("plugins/mine", false)],
    };
    render(<DocumentWorkspace />);
    const { disabled } = screen.getByRole<HTMLInputElement>("textbox", { name: "Family" });
    cleanup();
    return disabled;
  };
  expect(["engine-content/assets/Star.hasset", "plugins/mine/assets/Star.hasset", "assets/Star.hasset", "assets/Locked.hasset"].map(familyDisabled)).toEqual([true, false, false, true]);
});
