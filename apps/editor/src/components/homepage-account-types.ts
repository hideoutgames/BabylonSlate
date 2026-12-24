import type { MouseEvent, ReactElement } from "react";
import type {
  NativeClerkReverification,
  NativeClerkSession,
} from "../services/native-clerk";

/** What the launcher calls a native account: full name, else username, else email. */
export function nativeAccountName(
  session: Pick<NativeClerkSession, "name" | "username" | "email">,
): string {
  return session.name || session.username || session.email;
}

/** Profile changes on a native account; each settles after Clerk has answered. */
export interface NativeProfileActions {
  updateName: (name: { firstName: string; lastName: string }) => Promise<void>;
  setImage: (file: File) => Promise<void>;
  removeImage: () => Promise<void>;
  /** Emails the code that deleting the account requires; pass the pending verification to send it again. */
  sendDeleteCode: (
    pending?: NativeClerkReverification,
  ) => Promise<NativeClerkReverification>;
  /** Checks the emailed code with Clerk and only then deletes. Also signs the account out of this device. */
  deleteAccount: (
    pending: NativeClerkReverification,
    code: string,
  ) => Promise<void>;
  /**
   * Pauses the mobile session check until the returned release is called: a
   * check that signs out unmounts the launcher, which would drop a picked file
   * or a form being filled in. With `checkWhenReleased`, a check that came due while held
   * runs as soon as this hold ends and no other hold remains (for forms; a file
   * picker's hold leaves the check to the next focus).
   */
  holdSessionCheck: (options?: { checkWhenReleased?: boolean }) => () => void;
}

/**
 * What the Account dialog edits for accounts on the email-code client
 * (desktop, iOS, Android). On the web, Clerk's own account screen does this.
 */
export interface NativeProfileEditing extends NativeProfileActions {
  firstName: string;
  lastName: string;
  hasImage: boolean;
  /** Clerk's `delete_self_enabled`; the dashboard decides whether people may delete themselves. */
  canDelete: boolean;
}

/** A plan action button that billing wraps with its own click handler. */
export type BillingButton = ReactElement<{
  onClick?: (event: MouseEvent) => void;
  disabled?: boolean;
}>;

/** What the Account dialog shows about the signed-in person. */
export interface AccountDetails {
  name: string;
  /** "Signed In", "Not Signed In" or a provider-specific description. */
  status: string;
  email?: string;
  imageUrl?: string;
  memberSince?: Date;
  lastSignInAt?: Date;
  /** Human-readable sign-in methods, such as "Email" or "Google". */
  signInMethods?: string[];
}

export type HapticPlanId = "free" | "pro" | "enterprise";

/** One Haptic Pro plan Subscribe can buy. */
export interface BillingPlanOption {
  /** RevenueCat package identifier. */
  id: string;
  /** "Monthly" or "Annual". */
  period: string;
  /** The store's localized price, verbatim. */
  price: string;
}

/**
 * Billing for the signed-in account, through RevenueCat on every host. Without
 * keys, purchases stay unavailable and `unavailableReason` says why.
 */
export interface BillingController {
  unavailableReason: string | null;
  /** Why the last purchase or restore failed. Billing still works, so the person can try again. */
  actionError?: string | null;
  currentPlan: HapticPlanId;
  /** Provider status for the current paid plan, such as "Active" or "Past Due". */
  status?: string;
  renewsAt?: Date;
  /**
   * Haptic Pro's plans in the current offering, Monthly first; undefined while
   * they load, when the load failed, or without an account or keys.
   */
  plans?: BillingPlanOption[];
  /** The plan Subscribe buys: Monthly unless the person picked another. */
  selectedPlan?: string;
  onSelectPlan?: (id: string) => void;
  /** Called when the Subscription page shows; retries a load that failed and drops an old `actionError`. */
  onShow?: () => void;
  /** Wraps the Haptic Pro button so it opens the provider's checkout for the selected plan. */
  renderSubscribe?: (button: BillingButton) => ReactElement;
  /** Wraps the Manage Billing button so it opens the provider's billing page. */
  renderManage?: (button: BillingButton) => ReactElement;
  /** Store builds must offer restoring purchases made on another install. */
  onRestore?: () => void;
}

/** Billing before RevenueCat keys are configured for this build. */
export function unconfiguredBilling(): BillingController {
  return {
    currentPlan: "free",
    unavailableReason: "Subscriptions are not set up for this build yet.",
  };
}
