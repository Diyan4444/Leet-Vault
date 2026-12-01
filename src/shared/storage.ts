import {
  ExtensionSettings,
  GitHubUser,
  SyncHistoryItem,
  PendingQueueItem,
  ConnectionState,
  PublicSettings,
} from './types';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from './constants';

function hasStorage(): boolean {
  return typeof chrome !== 'undefined' && !!chrome.storage?.local;
}

/**
 * Serializes read-modify-write cycles on chrome.storage within this JS context.
 * Without it, two concurrent updates (e.g. an alarm retry and a manual retry)
 * read the same snapshot and the second write silently discards the first.
 */
let lockChain: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = lockChain.then(fn, fn);
  lockChain = run.catch(() => undefined);
  return run;
}

/** Strips the GitHub token so settings can be handed to any non-background context. */
export function toPublicSettings(settings: ExtensionSettings): PublicSettings {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { githubToken: _omit, ...rest } = settings;
  return rest;
}

function mergeSettings(stored: Partial<ExtensionSettings> | undefined): ExtensionSettings {
  const s = stored || {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    repoConfig: { ...DEFAULT_SETTINGS.repoConfig, ...(s.repoConfig || {}) },
  };
}

export class StorageService {
  static async getSettings(): Promise<ExtensionSettings> {
    if (!hasStorage()) return mergeSettings(undefined);
    const result = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    return mergeSettings(result[STORAGE_KEYS.SETTINGS]);
  }

  static saveSettings(settings: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
    return withLock(async () => {
      const current = await this.getSettings();
      const updated: ExtensionSettings = { ...current, ...settings };
      if (settings.repoConfig) {
        updated.repoConfig = { ...current.repoConfig, ...settings.repoConfig };
      }
      if (hasStorage()) {
        await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: updated });
      }
      return updated;
    });
  }

  static async getGitHubUser(): Promise<GitHubUser | null> {
    if (!hasStorage()) return null;
    const result = await chrome.storage.local.get(STORAGE_KEYS.GITHUB_USER);
    return result[STORAGE_KEYS.GITHUB_USER] || null;
  }

  static async saveGitHubUser(user: GitHubUser | null): Promise<void> {
    if (hasStorage()) {
      await chrome.storage.local.set({ [STORAGE_KEYS.GITHUB_USER]: user });
    }
  }

  static async getSyncHistory(): Promise<SyncHistoryItem[]> {
    if (!hasStorage()) return [];
    const result = await chrome.storage.local.get(STORAGE_KEYS.SYNC_HISTORY);
    return result[STORAGE_KEYS.SYNC_HISTORY] || [];
  }

  /** Prepends an item to sync history (keeps the latest 50). */
  static addSyncHistory(item: SyncHistoryItem): Promise<void> {
    return withLock(async () => {
      const history = await this.getSyncHistory();
      const updated = [item, ...history.filter((h) => h.id !== item.id)].slice(0, 50);
      if (hasStorage()) {
        await chrome.storage.local.set({ [STORAGE_KEYS.SYNC_HISTORY]: updated });
      }
    });
  }

  static async getPendingQueue(): Promise<PendingQueueItem[]> {
    if (!hasStorage()) return [];
    const result = await chrome.storage.local.get(STORAGE_KEYS.PENDING_QUEUE);
    return result[STORAGE_KEYS.PENDING_QUEUE] || [];
  }

  private static async writeQueue(queue: PendingQueueItem[]): Promise<void> {
    if (hasStorage()) {
      await chrome.storage.local.set({ [STORAGE_KEYS.PENDING_QUEUE]: queue });
    }
  }

  static enqueuePendingItem(item: PendingQueueItem): Promise<void> {
    return withLock(async () => {
      const queue = await this.getPendingQueue();
      await this.writeQueue([...queue.filter((q) => q.id !== item.id), item]);
    });
  }

  /**
   * Applies a patch to one queue item against the *current* stored queue,
   * so items enqueued meanwhile are never lost. No-op if the item is gone.
   */
  static updatePendingItem(id: string, patch: Partial<PendingQueueItem>): Promise<void> {
    return withLock(async () => {
      const queue = await this.getPendingQueue();
      if (!queue.some((q) => q.id === id)) return;
      await this.writeQueue(queue.map((q) => (q.id === id ? { ...q, ...patch, id } : q)));
    });
  }

  static removePendingItem(id: string): Promise<void> {
    return withLock(async () => {
      const queue = await this.getPendingQueue();
      await this.writeQueue(queue.filter((item) => item.id !== id));
    });
  }

  /**
   * Batch read of settings, user, queue and history. Settings are returned
   * WITHOUT the token, so the result is safe to send to any extension context.
   */
  static async getAuthoritativeStatus(): Promise<{
    connection: ConnectionState;
    settings: PublicSettings;
    user: GitHubUser | null;
    pendingQueue: PendingQueueItem[];
    recentSolutions: SyncHistoryItem[];
  }> {
    if (!hasStorage()) {
      return {
        connection: { connected: false, repositoryVerified: false, hasPushAccess: false },
        settings: toPublicSettings(mergeSettings(undefined)),
        user: null,
        pendingQueue: [],
        recentSolutions: [],
      };
    }

    const res = await chrome.storage.local.get([
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.GITHUB_USER,
      STORAGE_KEYS.PENDING_QUEUE,
      STORAGE_KEYS.SYNC_HISTORY,
    ]);

    const settings = mergeSettings(res[STORAGE_KEYS.SETTINGS]);
    const user: GitHubUser | null = res[STORAGE_KEYS.GITHUB_USER] || null;
    const pendingQueue: PendingQueueItem[] = res[STORAGE_KEYS.PENDING_QUEUE] || [];
    const recentSolutions: SyncHistoryItem[] = res[STORAGE_KEYS.SYNC_HISTORY] || [];

    const repoCfg = settings.repoConfig;
    const connection: ConnectionState = {
      connected: !!(settings.githubToken && user),
      githubUserId: user?.id,
      githubUsername: user?.login,
      githubAvatarUrl: user?.avatarUrl,
      repositoryOwner: repoCfg.owner,
      repositoryName: repoCfg.repo,
      repositoryUrl: repoCfg.owner && repoCfg.repo ? `https://github.com/${repoCfg.owner}/${repoCfg.repo}` : '',
      repositoryVerified: !!repoCfg.verified,
      hasPushAccess: !!repoCfg.verified,
      isOwner: !!(user && repoCfg.owner && user.login.toLowerCase() === repoCfg.owner.toLowerCase()),
      selectedBranch: repoCfg.branch || 'main',
      verifiedAt: repoCfg.verifiedAt,
      lastVerifiedAt: repoCfg.verifiedAt,
    };

    return { connection, settings: toPublicSettings(settings), user, pendingQueue, recentSolutions };
  }
}
