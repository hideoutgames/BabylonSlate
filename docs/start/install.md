# Platforms and Install

Haptic runs on iPad, iPhone, Android, Mac, Windows, Linux and in a web browser, with the same editor on every platform.

## Supported platforms

| Platform | Requirements and notes |
| --- | --- |
| iPad | iPadOS 26 or later. The editor runs in landscape. |
| iPhone | iOS 26 or later. Portrait and landscape, with the compact phone layout. |
| Android | Android 7.0 or later. Phones use the compact phone layout; tablets use the full layout. |
| Mac | Desktop app for Apple silicon and Intel Macs. |
| Windows | Desktop app for 64-bit Windows, installed with a standard installer. |
| Linux | Desktop app for 64-bit Linux, packaged as an AppImage. |
| Web | Runs in a current browser. Projects are kept in the browser's own storage on that device. |

Every platform opens the same project format, so you can move a project between devices. See [Where Projects Live](../projects/storage.md) for what each platform stores and where.

## Differences between platforms

- **Source Control** (Git LFS file locking) is available in the iPad, iPhone, Android and desktop apps, not on the web.
- **Choose Folder** (keeping a project in a folder you pick, such as iCloud Drive or a Git working copy) is available in the apps. On the web, use **Export Project** and **Import ZIP** to move projects in and out.
- Phones and narrow windows use the phone layout, which shows one window at a time. See [Windows and Layout](../editor/index.md).

## Accounts and sign-in

| Platform | Sign-in |
| --- | --- |
| Web and desktop | Optional. You can create and open projects as a guest, or sign in with GitHub, Discord, Google or an email code. |
| iPad, iPhone and Android | Required before the project list appears. Sign in with GitHub, Discord or Google when they are offered, or with your email address and a verification code. |

The mobile apps keep you signed in across restarts and app updates until you sign out or your session expires. Your projects stay on the device. Once you have signed in, you can open your projects without a connection: your name shows **Offline** under it, and Haptic checks your account again in the background when you are back online. Signing out works offline too.

Open the account menu from your name at the bottom of the Project Browser sidebar. It offers **Manage Account**, **Engine Settings**, **Changelog**, **Discord Server**, and **Sign In** or **Sign Out**. **Discord Server** opens the Haptic community on Discord; above your name, **Join our Discord** does the same, except on phones. Once you are signed in, **Join our Discord** goes away after you first use it on that device.

**Manage Account** opens the **Account** window:

| Section | What it holds |
| --- | --- |
| Account | Your name, email and sign-in methods, and **Sign Out**. On the web, **Manage Account** changes your name, picture and connected accounts, or deletes your account. In the desktop and mobile apps you change your **First Name**, **Last Name** and profile picture here, and **Delete Account** appears when your account can be deleted. Guests can sign in or create an account here. |
| Subscription | Your current plan, the Haptic plans, and **Manage Billing**. To subscribe to Haptic Pro, choose **Monthly** or **Annual** (each shows the store's price, after **Loading Prices…** while Haptic asks the store) and select **Subscribe**. Store builds also offer **Restore Purchases**. |
| Application | **Theme** (the editor's colors; see [Theme](../editor/settings.md#theme)), **Compact Mode**, **Automatic Updates** for the desktop app, and **Third-Party Notices** under **Legal**. |

Deleting your account removes it permanently and signs you out. Projects stored on your device are not deleted.

Deleting your account does not cancel a subscription. Cancel it first: with **Manage Billing** under **Subscription**, or, in the iPad, iPhone and Android apps, with **Manage Subscriptions** in the delete confirmation, which opens the App Store or Google Play.

In the desktop and mobile apps, **Delete Account** asks you to confirm and then to enter a code that Haptic emails to your account address, so someone using your unlocked device cannot delete the account. If you signed in on the web with GitHub, Discord or Google, the code still goes to the email address on your account.

Signing in does not sync projects. Projects stay where you saved them.

## Updates

The desktop app can download new releases and install them when you quit: on Windows, on Linux when you run the AppImage, and with signed macOS builds. Turn this on or off with **Automatic Updates** in **Engine Settings > About** or in **Manage Account > Application** in the Project Browser. It is on by default.

While a new release downloads, **Downloading Update** shows its progress above your name in the Project Browser sidebar. When it is ready, **Restart to Update** appears there instead: choose it to install the update and reopen Haptic straight away, or keep working and it installs when you next quit. Hover over it to see the new version.

The first time you open Haptic after an update, it shows the new version's changes in a window titled with the build, such as **Release 1.0.2**; a fresh install opens straight to the Project Browser. To read the changes again, choose **Changelog** in the account menu. Release notes are included in the app, so they work offline.

## Next steps

- [Create your first project](first-project.md)
- [Take the editor tour](editor-tour.md)
