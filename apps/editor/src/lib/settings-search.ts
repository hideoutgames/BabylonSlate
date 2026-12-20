import { EDITOR_COMMANDS, EDITOR_COMMAND_CATEGORIES } from "./editor-keybinds";

export type SettingSearchField = {
  categoryId: string;
  /** The sub-category that holds the control; choosing the result opens it. */
  sectionId?: string;
  sectionTitle?: string;
  label: string;
  targetId?: string;
};

type SearchRow = readonly [label: string, targetId?: string];
type SearchSection = readonly [sectionId: string, sectionTitle: string, rows: readonly SearchRow[]];

/** Keybinds sub-category id for an editor command category ("Content Browser" → "contentBrowser"). */
export function keybindSectionId(category: string): string {
  const [first = "", ...rest] = category.split(/\s+/);
  return first.toLowerCase() + rest.map((word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase()).join("");
}

function category(categoryId: string, sections: readonly SearchSection[]): SettingSearchField[] {
  return sections.flatMap(([sectionId, sectionTitle, rows]) =>
    rows.map(([label, targetId]) => ({ categoryId, sectionId, sectionTitle, label, targetId })),
  );
}

// Search names describe the visible controls. Targets are their accessible HTML
// IDs, so choosing a result reveals the control without changing its value.
// Section ids and titles match the `SettingsSection`s that render the controls.
export const PROJECT_SETTING_FIELDS: SettingSearchField[] = [
  ...category("general", [
    ["storage", "Storage", [["Clean Unused Project Storage", "clean-unused-project-storage"]]],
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
      ["Mode Off Manual", "settings-source-control-mode"],
      ["Repository", "settings-source-control-url"],
      ["Branch", "settings-source-control-branch"],
      ["Account Sign In", "settings-source-control-account"],
    ]],
    ["locking", "Locking", [
      ["Lock on Edit Ask Always Never", "settings-source-control-lock-on-edit"],
    ]],
  ]),
  ...category("export", [
    ["gamePackaging", "Game Packaging", [
      ["Bundle Debugger", "setting-export-debugger"],
      ["File Count Warn", "setting-export-file-warn"],
      ["File Count Fail", "setting-export-file-fail"],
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
    ["projectBackup", "Project Backup", [["Export Project Backup", "export-project"]]],
  ]),
  ...category("game", [
    ["startup", "Startup", [
      ["Startup Scene", "settings-startup-scene"],
      ["Game Instance", "settings-game-instance"],
    ]],
    ["twoD", "2D", [
      ["Pixels per Unit", "pixels-per-unit"],
      ["Pixel Perfect", "settings-pixel-perfect"],
      ["Nearest Texture Filtering", "settings-nearest-textures"],
    ]],
    ["sortingLayers", "Sorting Layers", [["Sorting Layers"]]],
  ]),
  ...category("colorPalettes", [
    ["palettes", "Palettes", [["Palettes Add Palette Export Palette Load Palette", "settings-color-palettes"]]],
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
      ["Render Mode PBR CEL", "setting-render-mode"],
      ["Anti-Aliasing Method MSAA FXAA Off Antialiasing", "setting-anti-aliasing-method"],
      ["Occlusion Culling", "setting-occlusion-culling"],
      ["Large World Rendering Floating Origin", "setting-render-large-world"],
    ]],
    ["shadows", "Shadows", [
      ["Shadow Filter PCF PCSS Contact Hardening", "project-shadow-filter"],
      ["Contact Hardening Size Softness", "project-shadow-softness"],
      ["Automatic Shadow Bias", "project-shadow-autoBias"],
      ["Shadow Depth Bias", "project-shadow-depthBias"],
      ["Shadow Normal Bias", "project-shadow-normalBias"],
      ["Shadow Distance Fade", "project-shadow-fadeFraction"],
    ]],
    ["environment", "Environment Lighting", [
      ["Image-Based Lighting IBL Environment", "project-environment-enabled"],
      ["Environment Intensity", "project-environment-intensity"],
      ["Environment Rotation", "project-environment-rotationYDegrees"],
      ["CEL Environment Strength", "project-environment-celStrength"],
    ]],
    ["postProcessing", "Post Processing", [
      ["Color Pipeline Legacy Scene Linear", "project-effects-pipeline"],
      ["Tone Mapping", "project-effects-tone-mapping"],
      ["Exposure", "project-effects-exposure"],
      ["Contrast", "project-effects-contrast"],
      ["White Balance Temperature Tint Kelvin", "project-effects-white-balance"],
      ["Bloom", "project-effects-bloom"],
      ["Ambient Occlusion SSAO AO", "project-effects-ambient-occlusion"],
      ["Real-Time Reflections Screen Space SSR", "project-effects-reflections"],
      ["Volumetric Fog Lighting Light Beams Density", "project-effects-volumetric"],
      ["Bloom Threshold", "project-effects-bloom-threshold"],
      ["Bloom Weight", "project-effects-bloom-weight"],
      ["Bloom Kernel", "project-effects-bloom-kernel"],
      ["Bloom Scale", "project-effects-bloom-scale"],
      ["Vignette", "project-effects-vignette"],
      ["Vignette Weight", "project-effects-vignette-weight"],
      ["Vignette Color", "project-effects-vignette-color"],
      ["Color Grading LUT Lookup Table", "project-effects-color-grading"],
      ["FSR Upscaling Render Scale Sharpness Resolution", "project-effects-upscaling"],
    ]],
    ["sceneLayerPostProcessing", "Scene Layer Post-Processing", [
      ["Scene Layer Post-Process Passes HUD Material"],
    ]],
    ["cel", "CEL Shading", [
      ["CEL Outlines", "project-cel-outlinesEnabled"],
      ["CEL Outline Color", "project-cel-outlineColor"],
      ["CEL Outline Width", "project-cel-outlineWidth"],
      ["CEL Outline Distance Fade", "project-cel-outlineDistanceFadeEnabled"],
      ["CEL Outline Fade Start Distance", "project-cel-outlineFadeStart"],
      ["CEL Outline Fade End Distance", "project-cel-outlineFadeEnd"],
    ]],
    ["resolution", "Resolution", [
      ["Custom Render Resolution", "setting-render-custom"],
      ["Render Width", "setting-render-width"],
      ["Render Height", "setting-render-height"],
      ["Black Bars", "setting-render-black-bars"],
      ["Upscaling", "setting-render-upscaling"],
      ["Native Resolution Scene Layers Sharp UI Text", "setting-render-native-layers"],
    ]],
    ["water", "Water", [
      ["Water Blend Distance River Lake Ocean Merge", "setting-water-blend-distance"],
    ]],
    ["playPreview", "Play Preview", [
      ["Play Frame Cap Display Refresh Rate Frames per Second", "setting-play-frame-cap"],
      ["Follow System Aspect Ratio", "setting-play-follow-system"],
      ["Play Aspect Width", "setting-play-aspect-width"],
      ["Play Aspect Height", "setting-play-aspect-height"],
    ]],
  ]),
  ...category("textures", [
    ["encoding", "Encoding", [["Retry Texture Encoding", "retry-texture-encoding"]]],
  ]),
  ...category("fonts", [
    ["defaults", "Defaults", [
      ["Default Font", "settings-default-font"],
      ["Global Fallback", "settings-global-fallback"],
    ]],
  ]),
  ...category("audio", [
    ["mixer", "Mixer", [["Audio Mixer", "settings-audio-mixer"]]],
    ["occlusion", "Occlusion", [["Audio Occlusion", "settings-audio-occlusion"]]],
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
      ["GitLab Token", "settings-source-control-gitlab-token"],
    ]],
    ["otherHosts", "Other Git Hosts", [
      ["Host URL", "settings-source-control-host-url"],
      ["Host Token", "settings-source-control-host-token"],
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
      ["Undo Memory Limit (MB)", "setting-undo-memory-mb"],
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
      ["Override Scalability", "setting-rendering-overrides"],
      ["Hardware Scaling Level", "setting-hardware-scale"],
      ["Post-Processing", "setting-post-processing"],
    ]],
    ["culling", "Culling", [
      ["Occlusion Culling", "setting-viewport-occlusion-culling"],
    ]],
    ["frameRate", "Frame Rate", [
      ["Viewport Frame Cap", "setting-frame-cap"],
      ["Half Rate When Idle", "setting-viewport-idle-half-rate"],
      ["Camera Preview Frame Rate", "setting-camera-preview-frame-rate"],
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
    ["quality", "Quality", [
      ["Overall Quality", "quality-all"],
      ["Shadows Quality", "quality-shadows"],
      ["Resolution Quality", "quality-resolution"],
      ["Textures Quality", "quality-textures"],
      ["Geometry Quality", "quality-geometry"],
      ["Water Quality", "quality-water"],
      ["Post Processing Quality", "quality-postprocessing"],
      ["Lighting Quality", "quality-lighting"],
      ["Resolution Scale", "quality-resolution-scale"],
      ["Texture LOD Bias", "quality-textures-lod"],
      ["Texture Anisotropy", "quality-textures-anisotropy"],
      ["Texture Budget MiB", "quality-textures-budget"],
      ["Auto LOD Level of Detail", "quality-geometry-lod"],
      ["LOD Distance Scale", "quality-geometry-distance"],
      ["Mirror Reflections", "quality-geometry-mirrors"],
      ["Water Shading Detail", "quality-water-shading"],
      ["Water Mesh Density Surface Resolution", "quality-water-mesh"],
      ["Water Contact Resolution Foam", "quality-water-contact"],
      ["Water Refraction", "quality-water-refraction"],
      ["Water Refraction Resolution Scene Copy", "quality-water-refraction-scale"],
      ["Water Reflections Sky Only Screen Space Planar", "quality-water-reflections"],
      ["Water Reflection Steps", "quality-water-reflection-steps"],
      ["Water Planar Resolution Reflection", "quality-water-planar-scale"],
      ["Water FFT Size", "quality-water-fft-size"],
      ["Water FFT Cascades", "quality-water-fft-cascades"],
      ["Post Processing Resolution Scale", "quality-postprocessing-scale"],
      ["Allow Ambient Occlusion Quality", "quality-postprocessing-ambientOcclusion"],
      ["Allow Reflections Quality", "quality-postprocessing-reflections"],
      ["Anti-Aliasing Quality MSAA FXAA Antialiasing", "quality-postprocessing-antialiasing"],
      ["Allow Volumetric Lighting Quality", "quality-postprocessing-volumetricLighting"],
      ["Ambient Occlusion Detail Samples Blur Quality", "quality-postprocessing-ambient-occlusion-detail"],
      ["Volumetric Detail Fog Steps Resolution Quality", "quality-postprocessing-volumetric-detail"],
      ["Local Light Budget Auto Manual", "quality-lighting-mode"],
      ["Local Light Budget", "quality-lighting-budget"],
    ]],
    ["shadows", "Shadows", [
      ["Shadows Enabled", "device-shadow-enabled"],
      ["Shadow Distance", "device-shadow-distance"],
      ["Directional Map Size", "device-shadow-mapSize"],
      ["First Cascade Detail", "device-shadow-firstCascadeScale"],
      ["Shadow Cascades", "device-shadow-cascades"],
      ["Shadow Filter Quality", "device-shadow-filterQuality"],
      ["Screen-Space Shadows", "device-shadow-screenShadows"],
      ["Reflection Shadows", "device-shadow-reflections"],
      ["Local Shadow Budget Mode Auto Manual", "device-shadow-localLightMode"],
      ["Local Shadow Light Budget", "device-shadow-maxLocalLights"],
      ["Local Shadow Map Size", "device-shadow-localMapSize"],
    ]],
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
      ["Editor Texture LOD Quality", "setting-editor-texture-lod-quality"],
      ["Texture Budget", "setting-texture-budget"],
      ["Texture Budget MB", "setting-texture-budget-mb"],
    ]],
    ["audio", "Audio", [
      ["Audio Budget", "setting-audio-budget"],
      ["Audio Budget MB", "setting-audio-budget-mb"],
      ["Audio Max Voices", "setting-audio-max-voices"],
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
