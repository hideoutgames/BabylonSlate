import { callMain } from "./electron-call";
import type { SecretStore } from "./secret-store";
import {
  getElectronSecretsBridge,
  type ElectronSecretsBridge,
} from "./platform";

export class ElectronSecretStore implements SecretStore {
  readonly available: boolean;
  private readonly bridge: ElectronSecretsBridge | null;

  constructor(
    bridge: ElectronSecretsBridge | null = getElectronSecretsBridge(),
  ) {
    this.bridge = bridge;
    this.available = bridge !== null;
  }

  async get(key: string): Promise<string | null> {
    const bridge = this.bridge;
    if (!bridge) return null;
    return callMain(() => bridge.get(key));
  }

  async set(key: string, value: string): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) {
      throw new Error("Electron secrets bridge is not installed");
    }
    await callMain(() => bridge.set(key, value));
  }

  async delete(key: string): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) return;
    await callMain(() => bridge.delete(key));
  }
}
