import { Component, useSyncExternalStore, type ReactNode } from "react";
import { useRegistryState } from "../context/document-context";
import type { ExtensionNodeBody, ExtensionPropertyEditor } from "../lib/editor-extension-host";

/**
 * The project's extension service, re-rendering the caller whenever an
 * extension registers or removes a property editor or node body (`uiRevision`).
 */
export function useExtensionUiService() {
  const { extensionService } = useRegistryState();
  useSyncExternalStore(extensionService.subscribe, () => extensionService.getSnapshot().uiRevision);
  return extensionService;
}

/** The property editor an active extension registered as `id`, or undefined; re-renders when registrations change. */
export function useExtensionPropertyEditor(extensionGuid: string, id: string): ExtensionPropertyEditor | undefined {
  return useExtensionUiService().propertyEditor(extensionGuid, id);
}

/** The graph node body an active extension registered as `id`, or undefined; re-renders when registrations change. */
export function useExtensionNodeBody(extensionGuid: string, id: string): ExtensionNodeBody | undefined {
  return useExtensionUiService().nodeBody(extensionGuid, id);
}

interface ExtensionComponentBoundaryProps {
  children: ReactNode;
  /** Shown in place of the children once they throw. */
  fallback: ReactNode;
  /** Called when the children throw. */
  onError?: (error: Error) => void;
  /** A different key (another component, a re-registration) renders the children again. */
  resetKey?: unknown;
}

interface ExtensionComponentBoundaryState {
  failed: boolean;
  resetKey: unknown;
}

/**
 * Keeps an extension's React component from taking down the editor: once it
 * throws while rendering, `fallback` shows until `resetKey` changes.
 */
export class ExtensionComponentBoundary extends Component<ExtensionComponentBoundaryProps, ExtensionComponentBoundaryState> {
  state: ExtensionComponentBoundaryState = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromProps(props: ExtensionComponentBoundaryProps, state: ExtensionComponentBoundaryState): Partial<ExtensionComponentBoundaryState> | null {
    return Object.is(props.resetKey, state.resetKey) ? null : { failed: false, resetKey: props.resetKey };
  }

  static getDerivedStateFromError(): Partial<ExtensionComponentBoundaryState> {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    this.props.onError?.(error);
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
