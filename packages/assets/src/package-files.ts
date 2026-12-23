/** Marker file so empty folders survive Git and remount scans. */
export const FOLDER_MARKER_NAME = ".haptic-folder";
/** The content store of a project, plugin or extension folder, relative to it. */
export const BLOBS_DIR = "assets/.blobs";

/** Private keys and signing files, by the names key tools give them. */
const PRIVATE_KEY_FILE = /^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$|\.(?:pem|key|p12|pfx|mobileprovision)$/i;

/**
 * Whether a package leaves out this file or folder of a plugin or extension folder (`path` relative to it), as it may
 * hold credentials or only matter on this disk: every file and folder whose name starts with a dot (`.git`, `.env`,
 * `.npmrc`, `.DS_Store`), except the content store and the markers that keep empty content folders, and private key
 * files. Asked of a folder before what it holds. The engine's build packs its bundled plugins by the same rule.
 */
export function leftOutOfPackage(path: string, isDir: boolean): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name.startsWith(".")) return isDir ? path !== BLOBS_DIR : name !== FOLDER_MARKER_NAME;
  return !isDir && PRIVATE_KEY_FILE.test(name);
}
