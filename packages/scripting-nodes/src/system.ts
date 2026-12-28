import {
  pin,
  enumRef,
  type NodeDefinition,
  BOOL,
  EXEC,
  FLOAT,
  STRING,
  VEC2,
  ENGINE_PLATFORM_ENUM_ID,
} from "@haptic/scripting";

/**
 * System: global nodes with no Target about where the game runs and what it may ask
 * of the device. The host reports the platform, touch, editor and development flags
 * on Play load; Copy to Clipboard and Open URL are requests the browser may refuse.
 */
export const systemNodes: NodeDefinition[] = [
  {
    id: "system.getPlatform",
    title: "Get Platform",
    category: "system",
    searchAliases: ["os", "operating system", "device", "ios", "android", "windows", "mac", "linux"],
    pure: true,
    pins: () => [pin("platform", "Platform", "out", enumRef(ENGINE_PLATFORM_ENUM_ID))],
    codegen: () => ({ platform: "ctx.getPlatform()" }),
  },
  {
    id: "system.isTouchDevice",
    title: "Is Touch Device",
    category: "system",
    searchAliases: ["touch screen", "mobile", "tablet", "phone"],
    pure: true,
    pins: () => [pin("touchDevice", "Touch Device", "out", BOOL)],
    codegen: () => ({ touchDevice: "ctx.isTouchDevice()" }),
  },
  {
    id: "system.isInEditor",
    title: "Is in Editor",
    category: "system",
    searchAliases: ["editor", "play in editor", "pie"],
    pure: true,
    pins: () => [pin("inEditor", "In Editor", "out", BOOL)],
    codegen: () => ({ inEditor: "ctx.isInEditor()" }),
  },
  {
    id: "system.isDevelopmentBuild",
    title: "Is Development Build",
    category: "system",
    searchAliases: ["debug", "release", "shipping", "development only"],
    pure: true,
    pins: () => [pin("developmentBuild", "Development Build", "out", BOOL)],
    codegen: () => ({ developmentBuild: "ctx.isDevelopmentBuild()" }),
  },
  {
    id: "system.getViewportSize",
    title: "Get Viewport Size",
    category: "system",
    searchAliases: ["screen size", "resolution", "window size", "canvas", "aspect"],
    pure: true,
    pins: () => [
      pin("size", "Size", "out", VEC2),
      pin("aspectRatio", "Aspect Ratio", "out", FLOAT),
    ],
    // Both outputs of one statement read the same size.
    codegen: (ctx) => {
      const size = ctx.shared?.("ctx.getViewportSize()") ?? "ctx.getViewportSize()";
      return {
        size,
        aspectRatio: `((s) => (s.y > 0 ? s.x / s.y : 0))(${size})`,
      };
    },
  },
  {
    id: "system.getLocale",
    title: "Get Locale",
    category: "system",
    searchAliases: ["language", "localization", "localisation", "region", "culture"],
    pure: true,
    pins: () => [
      pin("locale", "Locale", "out", STRING),
      pin("language", "Language", "out", STRING),
    ],
    codegen: (ctx) => {
      const locale = ctx.shared?.("ctx.getLocale()") ?? "ctx.getLocale()";
      return { locale: `(${locale}).locale`, language: `(${locale}).language` };
    },
  },
  {
    id: "system.newGuid",
    title: "New GUID",
    category: "system",
    searchAliases: ["uuid", "unique id", "identifier", "random id"],
    pure: true,
    pins: () => [pin("guid", "GUID", "out", STRING)],
    codegen: () => ({ guid: "ctx.newGuid()" }),
  },
  {
    id: "system.copyToClipboard",
    title: "Copy to Clipboard",
    category: "system",
    searchAliases: ["clipboard", "copy", "share"],
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("text", "Text", "in", STRING, "data", true, ""),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.copyToClipboard(${ctx.input("text")});`);
    },
  },
  {
    id: "system.openUrl",
    title: "Open URL",
    category: "system",
    searchAliases: ["link", "website", "browser", "web page", "hyperlink"],
    trustGate: "openUrl",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("url", "URL", "in", STRING, "data", true, "https://"),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.openUrl(${ctx.input("url")});`);
    },
  },
  {
    id: "system.setGamePaused",
    title: "Set Game Paused",
    category: "system",
    searchAliases: ["pause", "resume game", "unpause", "pause menu", "freeze"],
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("paused", "Paused", "in", BOOL, "data", true, true),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setGamePaused(${ctx.input("paused")});`);
    },
  },
  {
    id: "system.isGamePaused",
    title: "Is Game Paused",
    category: "system",
    searchAliases: ["pause", "paused"],
    pure: true,
    pins: () => [pin("paused", "Paused", "out", BOOL)],
    codegen: () => ({ paused: "ctx.isGamePaused()" }),
  },
  {
    id: "system.quitGame",
    title: "Quit Game",
    category: "system",
    searchAliases: ["exit", "quit", "close", "end game", "stop", "exit game"],
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
    ],
    codegen: (ctx) => {
      ctx.emit("ctx.quitGame();");
    },
  },
];
