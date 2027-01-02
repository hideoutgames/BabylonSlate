import { EDITOR_COMMANDS, EDITOR_COMMAND_CATEGORIES } from "./editor-keybinds";

export type SettingSearchField = {
  categoryId: string;
  /** The sub-category that holds the control; choosing the result opens it. */
  sectionId?: string;
  sectionTitle?: string;
  /** The row's label, exactly as the settings row shows it. */
  label: string;
  targetId?: string;
  /** Other words that find the row: its options, acronyms and older names. */
  keywords?: string;
};

/** A row as its settings row names it, the id of its control, and other words that find it (option names, synonyms). */
type SearchRow = readonly [label: string, targetId?: string, keywords?: string];
type SearchSection = readonly [sectionId: string, sectionTitle: string, rows: readonly SearchRow[]];

/** The Scalability fields: this device's (Engine Settings > Scalability) and a project's for its packages (Export > Packaged Scalability). */
const SCALABILITY_QUALITY_ROWS: readonly SearchRow[] = [
  ["Overall Quality", "quality-all"],
  ["Shadows Quality", "quality-shadows"],
  ["Resolution Quality", "quality-resolution"],
  ["Textures Quality", "quality-textures"],
  ["Materials Quality", "quality-materials"],
  ["Geometry Quality", "quality-geometry"],
  ["Water Quality", "quality-water"],
  ["Post-Processing Quality", "quality-postprocessing"],
  ["Lighting Quality", "quality-lighting"],
  ["Resolution Scale", "quality-resolution-scale"],
  ["Pixel Art Samples", "quality-resolution-pixel-art-samples"],
  ["Texture LOD Bias", "quality-textures-lod"],
  ["Texture Anisotropy", "quality-textures-anisotropy"],
  ["Texture Budget (MiB)", "quality-textures-budget"],
  ["Quality Switch", "quality-materials-switch", "Material Quality Level Shading"],
  ["Auto LOD", "quality-geometry-lod", "Level of Detail"],
  ["LOD Distance Scale", "quality-geometry-distance"],
  ["Mirror Reflections", "quality-geometry-mirrors"],
  ["Water Shading Detail", "quality-water-shading"],
  ["Water Mesh Density", "quality-water-mesh", "Surface Resolution"],
  ["Contact Resolution", "quality-water-contact", "Water Foam"],
  ["Water Refraction", "quality-water-refraction"],
  ["Refraction Resolution", "quality-water-refraction-scale", "Water Scene Copy"],
  ["Water Reflections", "quality-water-reflections", "Sky Only Screen Space Planar"],
  ["Reflection Steps", "quality-water-reflection-steps", "Water"],
  ["Planar Resolution", "quality-water-planar-scale", "Water Reflection"],
  ["FFT Size", "quality-water-fft-size", "Water"],
  ["FFT Cascades", "quality-water-fft-cascades", "Water"],
  ["Post-Processing Resolution Scale", "quality-postprocessing-scale"],
  ["Allow Ambient Occlusion", "quality-postprocessing-ambientOcclusion", "Quality"],
  ["Allow Reflections", "quality-postprocessing-reflections", "Quality"],
  ["Anti-Aliasing Quality", "quality-postprocessing-antialiasing", "MSAA FXAA Antialiasing"],
  ["Allow Volumetric Lighting", "quality-postprocessing-volumetricLighting", "Quality"],
  ["Ambient Occlusion Detail", "quality-postprocessing-ambient-occlusion-detail", "Samples Blur Quality"],
  ["Volumetric Detail", "quality-postprocessing-volumetric-detail", "Fog Steps Resolution Quality"],
  ["Local Light Budget Mode", "quality-lighting-mode", "Auto Manual"],
  ["Local Light Budget", "quality-lighting-budget"],
  ["Allow Emissive Light", "quality-lighting-emissive"],
];
const SCALABILITY_SHADOW_ROWS: readonly SearchRow[] = [
  ["Shadows Enabled", "device-shadow-enabled"],
  ["Shadow Distance", "device-shadow-distance"],
  ["Directional Map Size", "device-shadow-mapSize"],
  ["First Cascade Detail", "device-shadow-firstCascadeScale"],
  ["Shadow Cascades", "device-shadow-cascades"],
  ["Shadow Filter Quality", "device-shadow-filterQuality"],
  ["Screen-Space Shadows", "device-shadow-screenShadows"],
  ["Reflection Shadows", "device-shadow-reflections"],
  ["Local Shadow Budget Mode", "device-shadow-localLightMode", "Auto Manual"],
  ["Local Shadow Light Budget", "device-shadow-maxLocalLights"],
  ["Local Shadow Map Size", "device-shadow-localMapSize"],
];

/** Keybinds sub-category id for an editor command category ("Content Browser" → "contentBrowser"). */
export function keybindSectionId(category: string): string {
  const [first = "", ...rest] = category.split(/\s+/);
  return first.toLowerCase() + rest.map((word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase()).join("");
}

function category(categoryId: string, sections: readonly SearchSection[]): SettingSearchField[] {
  return sections.flatMap(([sectionId, sectionTitle, rows]) =>
    rows.map(([label, targetId, keywords]) => ({ categoryId, sectionId, sectionTitle, label, targetId, ...(keywords ? { keywords } : {}) })),
  );
}

// Search names describe the visible controls. Targets are their accessible HTML
// IDs, so choosing a result reveals the control without changing its value.
// Section ids and titles match the `SettingsSection`s that render the controls.
export const PROJECT_SETTING_FIELDS: SettingSearchField[] = [
  ...category("general", [
    ["storage", "Storage", [["Unused Storage", "clean-unused-project-storage", "Clean Unused Project Storage"]]],
    ["scripting", "Scripting", [
      ["Compile on Save", "settings-compile-on-save"],
      ["Infinite Loop Detection", "settings-infinite-loop-detection"],
      ["Loop Count", "settings-loop-count"],
      ["Garbage Collection Interval", "settings-garbage-collection-interval"],
    ]],
    ["editorUtilityObjects", "Editor Utility Objects", [["Editor Utility Objects"]]],
  ]),
  ...category("sourceControl", [
    ["repository", "Repository", [
      ["Mode", "settings-source-control-mode", "Off Manual"],
      ["Repository", "settings-source-control-url"],
      ["Branch", "settings-source-control-branch"],
      ["Account Sign In", "settings-source-control-account"],
    ]],
    ["locking", "Locking", [
      ["Lock on Edit", "settings-source-control-lock-on-edit", "Ask Always Never"],
    ]],
  ]),
  ...category("export", [
    ["gamePackaging", "Game Packaging", [
      ["Bundle Debugger", "setting-export-debugger"],
      ["File Count Warn", "setting-export-file-warn"],
      ["File Count Fail", "setting-export-file-fail"],
    ]],
    ["packagedScalability", "Packaged Scalability", [
      ...SCALABILITY_QUALITY_ROWS,
      ...SCALABILITY_SHADOW_ROWS,
    ]],
    ["appIdentity", "App Identity", [
      ["App ID", "setting-app-id"],
      ["Display Name", "setting-app-display-name"],
      ["Project Version", "settings-project-version"],
      ["App Icon", "setting-app-icon"],
      ["Build Number", "setting-app-build-number"],
      ["Auto Increment Build Number", "setting-app-build-number-auto"],
    ]],
    ["alwaysPackageFolders", "Always Package Folders", [["Always Package Folders"]]],
    ["projectBackup", "Project Backup", [["Export Project", "export-project", "Backup"]]],
  ]),
  ...category("game", [
    ["startup", "Startup", [
      ["Startup Scene", "settings-startup-scene"],
      ["Game Instance", "settings-game-instance"],
    ]],
    ["twoD", "2D", [
      ["Pixels per Unit", "pixels-per-unit"],
      ["Pixel-Perfect Mode", "settings-pixel-perfect"],
      ["Nearest Texture Filtering", "settings-nearest-textures"],
    ]],
    ["sortingLayers", "Sorting Layers", [["Sorting Layers"]]],
  ]),
  ...category("colorPalettes", [
    ["palettes", "Palettes", [["Palettes", "settings-color-palettes", "Add Palette Export Palette Load Palette"]]],
    ["colors", "Colors", [
      ["Palette Name", "settings-color-palette-name"],
      ["Colors Add Color", "settings-color-palette-colors"],
    ]],
  ]),
  ...category("saveGames", [
    ["defaults", "Defaults", [
      ["Default Definition", "settings-save-definition"],
      ["Default Slot", "settings-save-slot"],
      ["Default Profile", "settings-save-profile"],
    ]],
    ["previewSaves", "Preview Saves", [
      ["Wipe Preview Saves on Play", "settings-save-wipe-on-play"],
      ["Preview Saves Import Export Reset"],
    ]],
  ]),
  ...category("physics", [
    ["simulation", "Simulation", [
      ["Physics Rate", "settings-physics-rate"],
      ["Max Physics Steps per Frame", "settings-max-physics-steps"],
    ]],
    ["collisionLayers", "Collision Layers", [["Collision Layers"]]],
    ["collisionPresets", "Collision Presets", [["Collision Presets", "settings-collision-presets"]]],
  ]),
  ...category("focusNavigation", [
    ["input", "Input", [
      ["Focus Navigation", "property-settings-focus-enabled"],
      ["Navigation Input", "property-settings-focus-navigationInputGuid"],
      ["Activate Input", "property-settings-focus-activateInputGuid"],
    ]],
    ["repeat", "Repeat and Wrap", [
      ["Repeat Delay", "property-settings-focus-repeat-delay"],
      ["Repeat Interval", "property-settings-focus-repeat-interval"],
      ["Wrap Navigation", "property-settings-focus-wrap"],
    ]],
  ]),
  ...category("rendering", [
    ["pipeline", "Pipeline", [
      ["Render Mode", "setting-render-mode", "PBR CEL"],
      ["Anti-Aliasing Method", "setting-anti-aliasing-method", "MSAA FXAA Off Antialiasing"],
      ["Occlusion Culling", "setting-occlusion-culling"],
      ["Large World Rendering", "setting-render-large-world", "Floating Origin"],
    ]],
    ["shadows", "Shadows", [
      ["Shadow Filter", "project-shadow-filter", "PCF PCSS Contact Hardening"],
      ["Contact Hardening Size", "project-shadow-softness", "Softness"],
      ["Automatic Shadow Bias", "project-shadow-autoBias"],
      ["Shadow Depth Bias", "project-shadow-depthBias"],
      ["Shadow Normal Bias", "project-shadow-normalBias"],
      ["Shadow Distance Fade", "project-shadow-fadeFraction"],
    ]],
    ["environment", "Environment Lighting", [
      ["Image-Based Lighting", "project-environment-enabled", "IBL Environment"],
      ["Environment Intensity", "project-environment-intensity"],
      ["Environment Rotation", "project-environment-rotationYDegrees"],
      ["CEL Environment Strength", "project-environment-celStrength"],
    ]],
    ["postProcessing", "Post-Processing", [
      ["Color Pipeline", "project-effects-pipeline", "Legacy Scene Linear"],
      ["Tone Mapping", "project-effects-tone-mapping"],
      ["Exposure", "project-effects-exposure"],
      ["Contrast", "project-effects-contrast"],
      ["White Balance", "project-effects-white-balance", "Temperature Tint Kelvin"],
      ["Bloom", "project-effects-bloom"],
      ["Ambient Occlusion", "project-effects-ambient-occlusion", "SSAO AO"],
      ["Real-Time Reflections", "project-effects-reflections", "Screen Space SSR"],
      ["Scene-Wide Fog", "project-effects-volumetric", "Volumetric Fog Lighting Light Beams Density"],
      ["Bloom Threshold", "project-effects-bloom-threshold"],
      ["Bloom Weight", "project-effects-bloom-weight"],
      ["Bloom Kernel", "project-effects-bloom-kernel"],
      ["Bloom Scale", "project-effects-bloom-scale"],
      ["Vignette", "project-effects-vignette"],
      ["Vignette Weight", "project-effects-vignette-weight"],
      ["Vignette Color", "project-effects-vignette-color"],
      ["Color Grading", "project-effects-color-grading", "LUT Lookup Table"],
      ["FSR Upscaling", "project-effects-upscaling", "Render Scale Sharpness Resolution"],
    ]],
    ["sceneLayerPostProcessing", "Scene Layer Post-Processing", [
      ["Scene Layer Post-Process Passes HUD Material"],
    ]],
    ["cel", "CEL Shading", [
      ["Outlines", "project-cel-outlinesEnabled", "CEL"],
      ["Outline Color", "project-cel-outlineColor", "CEL"],
      ["Outline Width", "project-cel-outlineWidth", "CEL"],
      ["Outline Distance Fade", "project-cel-outlineDistanceFadeEnabled", "CEL"],
      ["Outline Fade Start", "project-cel-outlineFadeStart", "CEL Distance"],
      ["Outline Fade End", "project-cel-outlineFadeEnd", "CEL Distance"],
    ]],
    ["pixelArt", "Pixel Art", [
      ["Pixel Art", "project-pixel-art-enabled", "Pixelated Retro Low Resolution"],
      ["Pixel Style", "project-pixel-art-style", "Pixel Art Fixed to Screen Fixed to World Stable Edges"],
      ["Picture Height", "project-pixel-art-height", "Pixel Art Resolution Size"],
      ["Outlines", "project-pixel-art-outlinesEnabled", "Pixel Art"],
      ["Outline Color", "project-pixel-art-outlineColor", "Pixel Art"],
      ["Outline Width", "project-pixel-art-outlineWidth", "Pixel Art"],
      ["Outline Surface Tint", "project-pixel-art-outlineSurfaceTint", "Pixel Art"],
      ["Outline Distance Fade", "project-pixel-art-outlineDistanceFadeEnabled", "Pixel Art"],
      ["Outline Fade Start", "project-pixel-art-outlineFadeStart", "Pixel Art Distance"],
      ["Outline Fade End", "project-pixel-art-outlineFadeEnd", "Pixel Art Distance"],
    ]],
    ["resolution", "Resolution", [
      ["Custom Resolution", "setting-render-custom", "Render"],
      ["Render Size", "setting-render-width", "Render Width Height"],
      ["Black Bars", "setting-render-black-bars"],
      ["Upscaling", "setting-render-upscaling"],
      ["Native Resolution Scene Layers", "setting-render-native-layers", "Sharp UI Text"],
    ]],
    ["water", "Water", [
      ["Water Style", "setting-water-style", "Sunny Tropical Storm Overcast Ocean Sea Look"],
      ["Waves From Style", "setting-water-style-waves", "Water Buoyancy Physics"],
      ["Water Blend Distance", "setting-water-blend-distance", "River Lake Ocean Merge"],
    ]],
    ["playPreview", "Play Preview", [
      ["Play Frame Cap", "setting-play-frame-cap", "Automatic Display Refresh Rate Frames per Second FPS"],
      ["Follow System", "setting-play-follow-system", "Aspect Ratio"],
      ["Aspect Ratio", "setting-play-aspect-width", "Play Aspect Width Height"],
    ]],
  ]),
  ...category("textures", [
    ["encoding", "Encoding", [["Failed Encodes", "retry-texture-encoding", "Retry Texture Encoding"]]],
  ]),
  ...category("fonts", [
    ["defaults", "Defaults", [
      ["Default Font", "settings-default-font"],
      ["Global Fallback", "settings-global-fallback"],
    ]],
  ]),
  ...category("audio", [
    ["mixer", "Mixer", [["Audio Mixer", "settings-audio-mixer"]]],
    ["occlusion", "Occlusion", [["Occlusion", "settings-audio-occlusion", "Audio"]]],
    ["reverb", "Reverb", [
      ["Reverb Wet Scale", "settings-audio-reverb-wet-scale"],
      ["Reverb Decay Scale", "settings-audio-reverb-decay-scale"],
      ["Reverb Damping Scale", "settings-audio-reverb-damping-scale"],
    ]],
  ]),
  ...category("plugins", [
    ["contentBrowser", "Content Browser", [["Show Plugin Content", "settings-show-plugin-content"]]],
    ["installed", "Installed Plugins", [
      ["New Plugin", "settings-plugin-new"],
      ["Import Plugin", "settings-plugin-import"],
    ]],
  ]),
  ...category("extensions", [
    ["installed", "Installed Extensions", [
      ["New Extension", "settings-extension-new"],
      ["Import Extension", "settings-extension-import"],
      ["GLSL to Material"],
    ]],
  ]),
];

export const ENGINE_SETTING_FIELDS: SettingSearchField[] = [
  ...category("sourceControl", [
    ["accounts", "Accounts", [["GitHub GitLab Sign In Sign Out"]]],
    ["selfManagedGitLab", "Self-Managed GitLab", [
      ["Instance URL", "settings-source-control-gitlab-url"],
      ["Token", "settings-source-control-gitlab-token", "GitLab"],
    ]],
    ["otherHosts", "Other Git Hosts", [
      ["Host URL", "settings-source-control-host-url"],
      ["Token", "settings-source-control-host-token", "Host"],
    ]],
  ]),
  ...category("about", [
    ["build", "Build", [["Version and Build"]]],
    ["updates", "Updates", [["Automatic Updates", "setting-automatic-updates"]]],
  ]),
  ...category("packaging", [
    ["macSigning", "macOS Signing", [
      ["Signing Identity", "setting-mac-signing-identity"],
      ["Notarization Profile", "setting-mac-notary-profile"],
    ]],
    ["iosSigning", "iOS", [
      ["Team ID", "setting-ios-team"],
    ]],
    ["android", "Android", [
      ["JDK", "setting-android-java"],
      ["Android SDK", "setting-android-sdk"],
      ["Keystore", "setting-android-keystore"],
      ["Key Alias", "setting-android-alias"],
      ["Keystore Password", "setting-android-store-password"],
      ["Key Password", "setting-android-key-password"],
    ]],
  ]),
  ...category("interface", [
    ["density", "Density", [["Compact Mode", "setting-compact-mode"]]],
  ]),
  ...category("undo", [
    ["history", "History", [
      ["Undo History Length", "setting-undo-length"],
      ["Undo Memory Limit (MiB)", "setting-undo-memory-mb"],
    ]],
    ["saving", "Saving", [
      ["Auto-Save", "setting-autosave"],
      ["Auto-Save Interval", "setting-autosave-interval"],
    ]],
  ]),
  ...category("debugger", [
    ["simulation", "Simulation", [["Keep Simulation Changes", "setting-keep-simulation-changes"]]],
    ["session", "Session", [
      ["Pause on Errors", "setting-pause-simulation-on-errors"],
      ["Pause on Play", "setting-pause-on-play"],
      ["Play Toolbar", "setting-play-toolbar"],
    ]],
    ["profiler", "Profiler", [
      ["Recording Duration (Seconds)", "setting-profile-duration"],
      ["GPU Timing", "setting-profile-gpu"],
      ["Profile Retained Data Budget (MiB)", "setting-profile-budget-mib"],
    ]],
    ["trace", "Trace", [
      ["Trace Memory Budget (MiB)", "setting-trace-budget-mib"],
      ["Traces Kept", "setting-traces-kept"],
    ]],
    ["diagnostics", "Diagnostics", [
      ["Debug Mode", "setting-debug-mode"],
      ["Trace Graphics Errors", "setting-trace-graphics-errors"],
    ]],
  ]),
  ...category("viewport", [
    ["renderingOverrides", "Rendering Overrides", [
      ["Resolution Scale", "setting-editor-resolution-scale"],
      ["Post-Processing", "setting-post-processing"],
      ["Texture Budget (MiB)", "setting-texture-budget-mb"],
    ]],
    ["culling", "Culling", [
      ["Occlusion Culling", "setting-viewport-occlusion-culling"],
    ]],
    ["frameRate", "Frame Rate", [
      ["Viewport Frame Cap (FPS)", "setting-frame-cap"],
      ["Half Rate When Idle", "setting-viewport-idle-half-rate"],
      ["Camera Preview Frame Rate (FPS)", "setting-camera-preview-frame-rate"],
    ]],
    ["editorWorld", "Editor World", [
      ["Drop Editor World During Simulation and Play", "setting-drop-editor-world"],
    ]],
    ["cameraPlacement", "Camera and Placement", [
      ["Camera Speed", "setting-fly-speed"],
      ["Joystick", "setting-viewport-joystick"],
      ["Disable Joystick in 2D Views", "setting-disable-joystick-2d"],
      ["Drop Distance", "setting-drop-distance"],
      ["Place on Surfaces", "setting-place-on-surfaces"],
      ["Placement Trace Distance", "setting-placement-distance"],
      ["Stack New 2D Actors", "setting-stack-new-actors-2d"],
    ]],
  ]),
  ...category("scalability", [
    ["quality", "Quality", SCALABILITY_QUALITY_ROWS],
    ["shadows", "Shadows", SCALABILITY_SHADOW_ROWS],
  ]),
  ...category("graph", [
    ["addNode", "Add Node", [
      ["Add Node History", "setting-graph-add-node-history"],
      ["Clear Add Node History", "setting-graph-add-node-history-clear"],
    ]],
    ["canvas", "Canvas", [
      ["Graph Default Zoom", "setting-graph-default-zoom"],
      ["Read-Only Pin Defaults", "setting-read-only-pin-defaults"],
      ["Cut Links Tool", "setting-graph-cut-tool-mode"],
    ]],
  ]),
  ...category("accessibility", [
    ["display", "Display", [
      ["Text Size", "setting-text-size"],
      ["Reduce Motion", "setting-reduce-motion"],
    ]],
    ["touchInput", "Touch and Input", [
      ["Touch Target Size", "setting-touch-target-size"],
      ["Hold Time", "setting-hold-time"],
      ["Double-Tap Time", "setting-double-tap-time"],
      ["Number Snap Strength", "setting-number-snap-strength"],
      ["Viewport Zoom Buttons", "setting-viewport-zoom-buttons"],
      ["Auto-Correct", "setting-auto-correct"],
    ]],
    ["graphPins", "Graph Pins", [
      ["Tap to Connect Pins", "setting-tap-to-connect"],
      ["Large Pins", "setting-large-pins"],
      ["Pin Type Letters", "setting-pin-type-letters"],
    ]],
    ["graphNodes", "Graph Nodes", [
      ["Snapped Nodes", "setting-snapped-nodes"],
      ["Snap Grid Size (Pixels)", "setting-snap-grid-size"],
    ]],
    ["graphConnections", "Graph Connections", [
      ["Node Connection Assistant", "setting-graph-assistant"],
      ["Connection Distance (Pixels)", "setting-graph-distance"],
      ["Shake Nodes to Disconnect", "setting-graph-shake"],
    ]],
  ]),
  ...category("assets", [
    ["import", "Import", [
      ["Model Import Default Scale", "setting-model-import-scale"],
      ["Generate MSDF Atlas for Fonts", "setting-font-import-msdf"],
      ["HDR Import Face Size", "setting-hdr-import-face-size"],
    ]],
    ["editorTextures", "Editor Textures", [
      ["Editor Texture LOD", "setting-editor-texture-lod"],
      ["Editor Texture Quality", "setting-editor-texture-lod-quality", "LOD"],
    ]],
    ["audio", "Audio", [
      ["Audio Memory Budget", "setting-audio-budget"],
      ["Audio Budget (MiB)", "setting-audio-budget-mb"],
      ["Max Concurrent Voices", "setting-audio-max-voices", "Audio Max Voices"],
    ]],
  ]),
  ...category("thumbnails", [
    ["generation", "Generation", [["Generate Thumbnails", "setting-thumbnails"]]],
  ]),
  ...category("extensions", [
    ["library", "Library", [["Engine Extensions"]]],
  ]),
  { categoryId: "focus", label: "Keep Panels in Focus Mode" },
  ...category("keybinds", EDITOR_COMMAND_CATEGORIES.map((group) => [
    keybindSectionId(group),
    group,
    EDITOR_COMMANDS
      .filter((command) => command.category === group)
      .map((command) => [command.label, `keybind-${command.id}-record`] as const),
  ] as const)),
];
