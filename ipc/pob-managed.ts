// Managed PoB2 copy (docs/decisoes.md D36): contract between main/src/pob/pob-managed*.cjs and the settings screen.
// The page never names a folder or an address: it asks to download, to go back a version or to pick another base
// folder (in the system dialog), and reads the state back.

type Unsub = () => void;

/** Where the Build Lab's PoB2 comes from: the player's own folder (never changed by the app) or the app's copy. */
export type PobManagedSource = 'folder' | 'managed';

export type PobManagedErrorCode =
  | 'OFFLINE'
  | 'HTTP'
  | 'RATE_LIMITED'
  | 'NOT_FOUND'
  | 'UNTRUSTED_HOST'
  | 'MANIFEST_INVALID'
  | 'UNSAFE_NAME'
  | 'INTEGRITY'
  | 'TOO_LARGE'
  | 'NO_SPACE'
  | 'INVALID_INSTALL'
  | 'SMOKE_FAILED'
  | 'CANCELLED'
  | 'BUSY'
  | 'NO_PREVIOUS'
  | 'ENGINE_BUSY'
  | 'BAD_DIR'
  | 'INVALID';

export interface PobManagedJob {
  /** checking = reading the published list; downloading; verifying = the folder as a whole; testing = one calculation. */
  phase: 'checking' | 'downloading' | 'verifying' | 'testing';
  version: string | null;
  filesDone: number;
  filesTotal: number;
  /** Bytes downloaded so far in this run. */
  bytes: number;
  /** Files taken from a version already on disk instead of the network. */
  reused: number;
  startedAt: number;
  /** Started by "update by itself", not by a click. */
  auto: boolean;
}

export interface PobManagedStatus {
  source: PobManagedSource;
  autoUpdate: boolean;
  /** Folder that holds one folder per version. */
  baseDir: string;
  /** True when the player picked the base folder. */
  customDir: boolean;
  /** The version in use. */
  current: { version: string; path: string; installedAt: number | null; bytes: number | null; files: number | null } | null;
  /** The version kept to go back to. */
  previous: { version: string } | null;
  /** The newest published version the app saw, and when. */
  latest: { version: string; checkedAt: number } | null;
  updateAvailable: boolean;
  /** A version that failed its check or its test calculation: the automatic update leaves it alone. */
  rejected: { version: string; code: string; at: number } | null;
  /** The version the player went back from: the automatic update leaves it alone. */
  held: string | null;
  /** Downloaded and tested, waiting for the engine to be free to become the version in use. */
  pending: { version: string } | null;
  job: PobManagedJob | null;
  lastError: { code: PobManagedErrorCode; message: string; version: string | null; at: number; details?: Record<string, unknown> | null } | null;
  /** The last look at the published version failed (the installed one keeps working). */
  checkError: { code: PobManagedErrorCode; at: number } | null;
}

export type PobManagedReply = { ok: true; status: PobManagedStatus } | { ok: false; code: PobManagedErrorCode; error: string; status: PobManagedStatus };

export interface PobManagedApi {
  status(): Promise<PobManagedReply>;
  /** One request for the published version, on the player's click. */
  check(): Promise<PobManagedReply>;
  set(patch: { source?: PobManagedSource; autoUpdate?: boolean }): Promise<PobManagedReply>;
  /** Starts the download in the background; progress and the end come through onChanged. */
  install(): Promise<PobManagedReply>;
  cancel(): Promise<PobManagedReply>;
  /** "Use the previous version". */
  rollback(): Promise<PobManagedReply>;
  /** Opens the system dialog to pick another base folder; `true` goes back to the default one. */
  pickDir(reset?: boolean): Promise<PobManagedReply>;
  onChanged(cb: (status: PobManagedStatus) => void): Unsub;
}
