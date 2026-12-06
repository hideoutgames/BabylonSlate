import { useEffect, useState } from "react";
import {
  NewspaperIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  CircleUserRoundIcon,
  Settings2Icon,
} from "lucide-react";
import { TablerLogin2Icon, TablerLogoutIcon } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@haptic/ui/components/dropdown-menu";
import { HomepageAccountCenter } from "./homepage-account-center";
import { HAPTIC_DISCORD_URL } from "./homepage-discord-badge";
import { DiscordIcon } from "../lib/discord-icon";
import {
  unconfiguredBilling,
  type AccountDetails,
  type BillingController,
  type NativeProfileEditing,
} from "./homepage-account-types";

function ProfileAvatar({
  imageUrl,
  className,
}: {
  imageUrl?: string;
  className: string;
}) {
  const [failedImage, setFailedImage] = useState<string>();
  return imageUrl && failedImage !== imageUrl ? (
    <img
      className={className}
      src={imageUrl}
      alt=""
      onError={() => setFailedImage(imageUrl)}
    />
  ) : (
    <CircleUserRoundIcon className={className} aria-hidden="true" />
  );
}

export function HomepageProfileMenu({
  disabled,
  name = "Guest",
  email,
  offline = false,
  imageUrl,
  details,
  nativeProfile,
  billing,
  onSignIn,
  onSignUp,
  onSignOut,
  onManageAccount,
  onEngineSettings,
  onChangelog,
  onOpenChange,
}: {
  disabled?: boolean;
  name?: string;
  email?: string;
  /** Signed in without reaching the account service; the status line says Offline. */
  offline?: boolean;
  imageUrl?: string;
  /** Extra account facts for the Account dialog. */
  details?: Pick<AccountDetails, "memberSince" | "lastSignInAt" | "signInMethods">;
  /** Profile editing for native accounts; the Account dialog shows it in place of Manage Account. */
  nativeProfile?: NativeProfileEditing;
  billing?: BillingController;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onSignOut?: () => Promise<void>;
  onManageAccount?: () => void;
  onEngineSettings?: () => void;
  onChangelog?: () => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const signedIn = Boolean(onSignOut);
  const status = offline
    ? "Offline"
    : (email ?? (signedIn ? "Signed In" : "Not Signed In"));
  useEffect(() => {
    onOpenChange?.(menuOpen || accountOpen);
  }, [menuOpen, accountOpen, onOpenChange]);
  const signOut = onSignOut
    ? () => {
        setBusy(true);
        setError(null);
        void onSignOut()
          .catch((cause: unknown) =>
            setError(
              cause instanceof Error ? cause.message : "Could not sign out.",
            ),
          )
          .finally(() => setBusy(false));
      }
    : undefined;
  return (
    <>
      <DropdownMenu onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          disabled={disabled || busy}
          render={
            <Button
              variant="ghost"
              size="sm"
              className="homepage-account"
              // Phones hide the name and status text, so the label carries them.
              aria-label={`${name}, ${status}`}
              data-testid="homepage-account"
            />
          }
        >
          <ProfileAvatar
            imageUrl={imageUrl}
            className="homepage-profile-avatar"
          />
          <span className="homepage-account-text">
            <span className="homepage-account-name">{name}</span>
            <span className="homepage-account-status">{status}</span>
          </span>
          <ChevronsUpDownIcon className="homepage-account-chevron" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="top"
          sideOffset={6}
          className="homepage-theme homepage-profile-menu"
          data-testid="homepage-profile-menu"
        >
          <DropdownMenuGroup>
            <DropdownMenuItem
              className="homepage-profile-menu-identity"
              data-testid="homepage-account-open"
              onClick={() => setAccountOpen(true)}
            >
              <ProfileAvatar
                imageUrl={imageUrl}
                className="homepage-profile-menu-avatar"
              />
              <span className="homepage-profile-menu-text">
                <span className="homepage-profile-menu-name">{name}</span>
                <span className="homepage-profile-menu-email">Manage Account</span>
              </span>
              <ChevronRightIcon className="homepage-profile-menu-chevron" />
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {onEngineSettings && (
              <DropdownMenuItem
                data-testid="engine-settings"
                onClick={onEngineSettings}
              >
                <Settings2Icon />
                Engine Settings
              </DropdownMenuItem>
            )}
            {onChangelog && (
              <DropdownMenuItem onClick={onChangelog}>
                <NewspaperIcon />
                Changelog
              </DropdownMenuItem>
            )}
            {/* The sidebar's Discord badge folds away on phones; this stays on every layout. */}
            <DropdownMenuItem
              onClick={() =>
                window.open(HAPTIC_DISCORD_URL, "_blank", "noopener,noreferrer")
              }
            >
              <DiscordIcon />
              Discord Server
            </DropdownMenuItem>
          </DropdownMenuGroup>
          {(onSignIn || onSignOut) && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                {onSignIn && (
                  <DropdownMenuItem onClick={onSignIn}>
                    <TablerLogin2Icon />
                    Sign In
                  </DropdownMenuItem>
                )}
                {signOut && (
                  <DropdownMenuItem disabled={busy} onClick={signOut}>
                    <TablerLogoutIcon />
                    Sign Out
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
            </>
          )}
          {error && (
            <p role="alert" className="p-2 text-xs text-destructive">
              {error}
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <HomepageAccountCenter
        open={accountOpen}
        onOpenChange={setAccountOpen}
        account={{ name, status, email, imageUrl, ...details }}
        nativeProfile={nativeProfile}
        billing={billing ?? unconfiguredBilling()}
        busy={busy}
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onSignOut={signOut}
        onManageAccount={onManageAccount}
      />
    </>
  );
}
