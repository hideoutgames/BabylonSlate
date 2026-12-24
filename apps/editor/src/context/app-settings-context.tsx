import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  createAppSettingsStore,
  defaultEngineSettings,
  ENGINE_SETTINGS_CHANGED_EVENT,
  reportAppSettingsSaveFailure,
  resolveCompactMode,
  type AppSettingsStore,
  type EngineSettings,
} from "@haptic/vfs";

import { GraphInteractionSettingsContext } from "@haptic/graph-ui";

export type AppSettingsSnapshot = {
  settings: EngineSettings;
  version: number;
  hydrated: boolean;
};

type Listener = (snapshot: AppSettingsSnapshot) => void;

export class AppSettingsOwner {
  private readonly store: AppSettingsStore;
  private snapshot: AppSettingsSnapshot = {
    settings: defaultEngineSettings(),
    version: 0,
    hydrated: false,
  };
  private readonly listeners = new Set<Listener>();
  private generation = 0;

  constructor(store: AppSettingsStore) {
    this.store = store;
  }

  getSnapshot = (): AppSettingsSnapshot => this.snapshot;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  };

  hydrate = async (): Promise<void> => {
    const generation = this.generation;
    const settings = await this.store.load();
    if (generation !== this.generation) return;
    this.publish(settings, true);
  };

  receiveUpdate = (
    patch: Partial<EngineSettings> & {
      theme?: EngineSettings["appearance"]["theme"];
    },
  ): void => {
    this.generation += 1;
    // Store events carry the full appearance plus a top-level `theme`; a
    // theme-only event keeps the rest of the current appearance.
    const { theme, ...settings } = patch;
    const appearance = {
      ...(settings.appearance ?? this.snapshot.settings.appearance),
      ...(theme ? { theme } : {}),
    };
    this.publish(
      { ...this.snapshot.settings, ...settings, appearance },
      this.snapshot.hydrated,
    );
  };

  /** A change that cannot be stored is told to the user here, so a caller with nothing to add may leave the rejection. */
  update = (mutate: (settings: EngineSettings) => void): Promise<void> => {
    const saved = this.save(mutate);
    saved.catch((error: unknown) => reportAppSettingsSaveFailure(error, false));
    return saved;
  };

  private async save(mutate: (settings: EngineSettings) => void): Promise<void> {
    const generation = this.generation;
    const settings = await this.store.update(mutate);
    // Browser stores publish the completed update. Keep non-browser/test stores
    // reactive without publishing the same logical update twice.
    if (generation === this.generation) this.receiveUpdate(settings);
  }

  private publish(settings: EngineSettings, hydrated: boolean): void {
    this.snapshot = {
      settings,
      version: this.snapshot.version + 1,
      hydrated,
    };
    this.listeners.forEach((listener) => listener(this.snapshot));
  }
}

const fallbackOwner = new AppSettingsOwner(createAppSettingsStore());
let activeOwner = fallbackOwner;

export function subscribeAppSettings(listener: Listener): () => void {
  return activeOwner.subscribe(listener);
}

/** Current settings outside React rendering, for event handlers. */
export function getAppSettingsSnapshot(): AppSettingsSnapshot {
  return activeOwner.getSnapshot();
}

/**
 * Test seam: publishes `patch` from the active owner, which is the module's
 * fallback owner when no `AppSettingsProvider` is mounted. Tests of lib code
 * and of components rendered without a provider set settings through it; it
 * lives here because the active owner is module state.
 */
export function receiveActiveAppSettingsUpdate(
  patch: Partial<EngineSettings> & {
    theme?: EngineSettings["appearance"]["theme"];
  },
): void {
  activeOwner.receiveUpdate(patch);
}

/** Saves settings from an event handler, through the active provider, without subscribing a component to them. */
export function updateAppSettings(mutate: (settings: EngineSettings) => void): Promise<void> {
  return activeOwner.update(mutate);
}

export function updateActiveViewportPrefs(
  patch: Pick<
    Partial<EngineSettings>,
    | "viewportFlySpeed"
    | "viewportGridSize"
    | "viewportSnapTranslate"
    | "viewportSnapRotateDeg"
    | "viewportSnapScale"
    | "viewportShowFps"
    | "viewportJoystickEnabled"
  >,
): Promise<void> {
  return activeOwner.update((settings) => Object.assign(settings, patch));
}

type AppSettingsContextValue = AppSettingsSnapshot & {
  updateSettings: AppSettingsOwner["update"];
  updateDebuggerDefaults: (
    patch: Partial<EngineSettings["debuggerDefaults"]>,
  ) => Promise<void>;
};

const AppSettingsContext = createContext<AppSettingsContextValue | null>(null);
/** Stable per provider: selector hooks subscribe to their own provider's owner. */
const AppSettingsOwnerContext = createContext<AppSettingsOwner | null>(null);

export function AppSettingsProvider({
  children,
  store,
}: {
  children: ReactNode;
  store?: AppSettingsStore;
}) {
  const ownerRef = useRef<AppSettingsOwner | null>(null);
  if (!ownerRef.current)
    ownerRef.current = new AppSettingsOwner(store ?? createAppSettingsStore());
  const owner = ownerRef.current;
  const [snapshot, setSnapshot] = useState(owner.getSnapshot);

  useEffect(() => {
    activeOwner = owner;
    const unsubscribe = owner.subscribe(setSnapshot);
    const onSettings = (event: Event) => {
      const detail = (
        event as CustomEvent<
          Partial<EngineSettings> & {
            theme?: EngineSettings["appearance"]["theme"];
          }
        >
      ).detail;
      if (detail) owner.receiveUpdate(detail);
    };
    window.addEventListener(ENGINE_SETTINGS_CHANGED_EVENT, onSettings);
    void owner.hydrate();
    return () => {
      unsubscribe();
      window.removeEventListener(ENGINE_SETTINGS_CHANGED_EVENT, onSettings);
      if (activeOwner === owner) activeOwner = fallbackOwner;
    };
  }, [owner]);

  const updateSettings = useCallback(
    (mutate: (settings: EngineSettings) => void) => owner.update(mutate),
    [owner],
  );
  const updateDebuggerDefaults = useCallback(
    (patch: Partial<EngineSettings["debuggerDefaults"]>) =>
      owner.update((settings) =>
        Object.assign(settings.debuggerDefaults, patch),
      ),
    [owner],
  );
  const value = useMemo(
    () => ({
      ...snapshot,
      updateSettings,
      updateDebuggerDefaults,
    }),
    [snapshot, updateSettings, updateDebuggerDefaults],
  );
  const {
    graphAssistantEnabled: assistantEnabled,
    graphAssistantDistance: assistantDistance,
    graphShakeEnabled: shakeEnabled,
    readOnlyPinDefaults,
    graphAddNodeHistoryEnabled: addNodeHistoryEnabled,
    graphTapToConnect: tapToConnectEnabled,
    graphPinScale: pinScale,
    graphPinTypeLetters: pinTypeLetters,
    graphSnapNodes,
    graphSnapGridSize,
    graphCutToolMode,
  } = snapshot.settings;
  const nodeSnapGrid = graphSnapNodes ? graphSnapGridSize : 0;
  const cutToolOneShot = graphCutToolMode === "oneShot";
  const graphInteractions = useMemo(
    () => ({ assistantEnabled, assistantDistance, shakeEnabled, readOnlyPinDefaults, addNodeHistoryEnabled, tapToConnectEnabled, pinScale, pinTypeLetters, nodeSnapGrid, cutToolOneShot }),
    [assistantEnabled, assistantDistance, shakeEnabled, readOnlyPinDefaults, addNodeHistoryEnabled, tapToConnectEnabled, pinScale, pinTypeLetters, nodeSnapGrid, cutToolOneShot],
  );
  return (
    <AppSettingsContext.Provider value={value}>
      <AppSettingsOwnerContext.Provider value={owner}>
      <GraphInteractionSettingsContext.Provider value={graphInteractions}>
        {children}
      </GraphInteractionSettingsContext.Provider>
      </AppSettingsOwnerContext.Provider>
    </AppSettingsContext.Provider>
  );
}

/** Trace Graphics Errors, effective only in Debug Mode; re-renders only when it changes. */
export function useGraphicsErrorTrace(): boolean {
  return useSettingSelector((settings) => settings.debugMode && settings.traceGraphicsErrors);
}

/** Effective Compact Mode application setting; re-renders only when it changes. */
export function useCompactMode(): boolean {
  return useSettingSelector(resolveCompactMode);
}

/** Accessibility **Viewport Zoom Buttons**; re-renders only when it changes. */
export function useViewportZoomButtons(): boolean {
  return useSettingSelector((settings) => settings.viewportZoomButtons);
}

/** Particle previews' **Loop Preview** toggle, shared by every particle preview; re-renders only when it changes. */
export function useParticlePreviewLoop(): boolean {
  return useSettingSelector((settings) => settings.particlePreviewLoop);
}

/** Viewport **Joystick** (Engine Settings and every viewport's Viewport Settings menu); re-renders only when it changes. */
export function useViewportJoystickEnabled(): boolean {
  return useSettingSelector((settings) => settings.viewportJoystickEnabled);
}

/** Viewport **Disable Joystick in 2D Views**; re-renders only when it changes. */
export function useDisableJoystickIn2D(): boolean {
  return useSettingSelector((settings) => settings.viewportDisableJoystickIn2D);
}

/**
 * This device's Auto-Save Interval in milliseconds, or null while Auto-Save is
 * off (Engine Settings, every project); re-renders only when it changes.
 */
export function useAutoSaveIntervalMs(): number | null {
  const ms = useSettingSelector((settings) => (settings.autoSave ? settings.autoSaveIntervalMinutes * 60_000 : 0));
  return ms > 0 ? ms : null;
}

/** Debug Mode Engine Setting; re-renders only when it changes. */
export function useDebugMode(): boolean {
  return useSettingSelector((settings) => settings.debugMode);
}

/**
 * The Git benchmark run this device has not seen end (its stage and start), or
 * null: the one running now, or one the app did not survive. Re-renders only
 * when it changes.
 */
export function useGitBenchmarkRun(): EngineSettings["gitBenchmarkRun"] {
  const key = useSettingSelector((settings) => (settings.gitBenchmarkRun ? JSON.stringify(settings.gitBenchmarkRun) : ""));
  return useMemo(() => (key ? (JSON.parse(key) as EngineSettings["gitBenchmarkRun"]) : null), [key]);
}

/**
 * This device's Scalability (Engine Settings); re-renders only when its values change. The open project's resolved
 * render settings come from `useRenderSettings`, which builds on it.
 */
export function useScalabilitySettings(): EngineSettings["scalability"] {
  const key = useSettingSelector((settings) => JSON.stringify(settings.scalability));
  return useMemo(() => JSON.parse(key) as EngineSettings["scalability"], [key]);
}

/**
 * One primitive setting, re-rendering only when it changes. Inside a provider
 * it subscribes to that provider's owner: a child's effects run before the
 * provider's, so the module's active owner is still the fallback when a
 * component mounted with the provider subscribes.
 */
function useSettingSelector<T extends string | number | boolean>(select: (settings: EngineSettings) => T): T {
  const owner = useContext(AppSettingsOwnerContext);
  const read = () => select((owner ?? activeOwner).getSnapshot().settings);
  return useSyncExternalStore(owner?.subscribe ?? subscribeAppSettings, read, read);
}

const fallbackUpdateSettings: AppSettingsContextValue["updateSettings"] = (mutate) =>
  activeOwner.update(mutate);

const fallbackUpdateDebuggerDefaults: AppSettingsContextValue["updateDebuggerDefaults"] = (patch) =>
  activeOwner.update((settings) => Object.assign(settings.debuggerDefaults, patch));

export function useAppSettings(): AppSettingsContextValue {
  const value = useContext(AppSettingsContext);
  const snapshot = useSyncExternalStore(
    subscribeAppSettings,
    getAppSettingsSnapshot,
    getAppSettingsSnapshot,
  );
  return (
    value ?? {
      ...snapshot,
      updateSettings: fallbackUpdateSettings,
      updateDebuggerDefaults: fallbackUpdateDebuggerDefaults,
    }
  );
}
