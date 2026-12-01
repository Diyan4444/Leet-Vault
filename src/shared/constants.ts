import { ExtensionSettings } from './types';

export const DEFAULT_SETTINGS: ExtensionSettings = {
  repoConfig: {
    owner: '',
    repo: '',
    branch: 'main',
    rootFolder: '',
  },
  autoSync: false,
  duplicateDetection: true,
  generateProblemReadme: true,
  updateRootReadme: true,
  includeRuntimeInReadme: true,
  includeMemoryInReadme: true,
  theme: 'system',
  ownerOnlyMode: false,
};

/**
 * Client ID of the GitHub OAuth app used for sign-in (GitHub Device Flow).
 * A client ID is public, not a secret. Each self-hoster creates their own OAuth app
 * and sets VITE_GITHUB_CLIENT_ID in .env before building; the build fails without it.
 */
// Written as a plain `import.meta.env.X` access so Vite can inline it at build time.
export const GITHUB_CLIENT_ID: string = (import.meta.env.VITE_GITHUB_CLIENT_ID || '').trim();

/** "repo" lets Leet-Vault write to private repositories too. */
export const GITHUB_OAUTH_SCOPE = 'repo';

/** Upper bound on accepted source size (LeetCode itself caps submissions far below this). */
export const MAX_CODE_LENGTH = 512 * 1024;

/** How long a successful write-access verification is trusted before re-checking. */
export const VERIFICATION_TTL_MS = 10 * 60 * 1000;

export const STORAGE_KEYS = {
  SETTINGS: 'lc_gh_settings',
  GITHUB_USER: 'lc_gh_user',
  SYNC_HISTORY: 'lc_gh_history',
  PENDING_QUEUE: 'lc_gh_pending_queue',
} as const;

export const MESSAGES = {
  // LeetCode content script -> Background
  GET_DIRECTORY_STATE: 'LC_GET_DIRECTORY_STATE',
  SYNC_SOLUTION: 'LC_SYNC_SOLUTION',

  // Shared (content script + extension pages)
  OPEN_OPTIONS_PAGE: 'LC_OPEN_OPTIONS_PAGE',
  GET_STATUS: 'LC_GET_STATUS',

  // Extension pages only (popup / options) -> Background
  SAVE_SETTINGS: 'LC_SAVE_SETTINGS',
  START_DEVICE_FLOW: 'LC_START_DEVICE_FLOW',
  POLL_DEVICE_FLOW: 'LC_POLL_DEVICE_FLOW',
  CANCEL_DEVICE_FLOW: 'LC_CANCEL_DEVICE_FLOW',
  FETCH_REPOSITORIES: 'LC_FETCH_REPOSITORIES',
  FETCH_BRANCHES: 'LC_FETCH_BRANCHES',
  VERIFY_AND_LINK_REPOSITORY: 'LC_VERIFY_AND_LINK_REPOSITORY',
  DISCONNECT_GITHUB: 'LC_DISCONNECT_GITHUB',
  GET_PENDING_QUEUE: 'LC_GET_PENDING_QUEUE',
  RETRY_QUEUE_ITEM: 'LC_RETRY_QUEUE_ITEM',
  CLEAR_QUEUE_ITEM: 'LC_CLEAR_QUEUE_ITEM',
} as const;

/** Messages a LeetCode content script is allowed to send to the background worker. */
export const CONTENT_SCRIPT_MESSAGES: ReadonlySet<string> = new Set([
  MESSAGES.GET_DIRECTORY_STATE,
  MESSAGES.SYNC_SOLUTION,
  MESSAGES.OPEN_OPTIONS_PAGE,
  MESSAGES.GET_STATUS,
]);
