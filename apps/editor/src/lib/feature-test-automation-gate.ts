import { getHostPlatform } from "@haptic/vfs";
import { getBuildIdentity } from "./build-identity";

/**
 * Whether this app may start a check on its own when it finds a request file (`feature-test-automation.ts`): the iOS
 * app only, in a development build or a test-channel one. A release build never does, and never looks at the folder.
 * Home asks this before it loads any of the automation.
 */
export function featureTestAutomationAllowed(): boolean {
  if (getHostPlatform() !== "ios") return false;
  const identity = getBuildIdentity();
  return identity === null || identity.channel === "test";
}

/** The folder a request that could not be read is answered in (`runs/invalid`), so no run may take its name. */
export const INVALID_RUN = "invalid";
