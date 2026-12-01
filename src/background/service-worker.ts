import { CONTENT_SCRIPT_MESSAGES, MAX_CODE_LENGTH, MESSAGES, STORAGE_KEYS } from '../shared/constants';
import { StorageService } from '../shared/storage';
import { GitHubRepositoriesService } from '../github/repositories';
import { GitHubDeviceAuth } from '../github/auth';
import { SyncManager } from '../sync/sync-manager';
import { ExtensionSettings, SettingsUpdate, SyncRequest } from '../shared/types';
import { sanitizeRootFolder } from '../utils/sanitize';

const RETRY_ALARM = 'AUTO_RETRY_PENDING_QUEUE';
const LEGACY_SETTING_KEYS = ['syncOnlyAccepted', 'oauthBrokerUrl', 'authMethod'];

export type SenderKind = 'extension' | 'content' | null;

/**
 * Classifies who sent a runtime message. Only this extension's own pages and its
 * content script on leetcode.com are trusted, and they get different privileges.
 */
export function classifySender(sender: chrome.runtime.MessageSender, runtimeId: string, extensionOrigin: string): SenderKind {
  if (!sender || sender.id !== runtimeId) return null;
  const url = sender.url || '';
  if (url.startsWith(extensionOrigin)) return 'extension';
  try {
    if (sender.tab && new URL(url).hostname === 'leetcode.com') return 'content';
  } catch {
    return null;
  }
  return null;
}

export function isMessageAllowed(type: string, kind: SenderKind): boolean {
  if (kind === 'extension') return Object.values(MESSAGES).includes(type as any);
  if (kind === 'content') return CONTENT_SCRIPT_MESSAGES.has(type);
  return false;
}

const isStr = (v: unknown, max = 1000): v is string => typeof v === 'string' && v.length <= max;
const isOptStr = (v: unknown, max = 1000) => v === undefined || v === null || isStr(v, max);
const isOptBool = (v: unknown) => v === undefined || typeof v === 'boolean';

export function validatePayload(type: string, payload: any): string | null {
  switch (type) {
    case MESSAGES.GET_DIRECTORY_STATE:
      if (!payload || !isStr(payload.problemId, 32) || !isStr(payload.problemSlug, 200)) {
        return 'Invalid payload for GET_DIRECTORY_STATE: problemId and problemSlug must be strings';
      }
      return null;

    case MESSAGES.SYNC_SOLUTION: {
      const sub = payload?.submission;
      const problem = sub?.problem;
      if (
        !sub ||
        !isStr(sub.code, MAX_CODE_LENGTH) ||
        !sub.code.length ||
        !isStr(sub.language, 50) ||
        !problem ||
        !isStr(problem.id, 32) ||
        !problem.id ||
        !isStr(problem.slug, 200) ||
        !problem.slug ||
        !isStr(problem.title, 300) ||
        !isOptStr(sub.runtime, 50) ||
        !isOptStr(sub.memory, 50) ||
        !isOptStr(payload.customSolutionName, 100) ||
        !isOptStr(payload.overwriteSha, 64) ||
        !isOptBool(payload.forceSaveAnyway)
      ) {
        return 'Invalid payload for SYNC_SOLUTION: submission with code, language and problem (id, slug, title) required';
      }
      return null;
    }

    case MESSAGES.FETCH_BRANCHES:
    case MESSAGES.VERIFY_AND_LINK_REPOSITORY:
      if (!payload || !isStr(payload.owner, 100) || !isStr(payload.repo, 100) || !payload.owner || !payload.repo) {
        return `Invalid payload for ${type}: owner and repo must be strings`;
      }
      return null;

    case MESSAGES.RETRY_QUEUE_ITEM:
    case MESSAGES.CLEAR_QUEUE_ITEM:
      if (!payload || !isStr(payload.id, 100)) {
        return `Invalid payload for ${type}: id must be a string`;
      }
      return null;

    case MESSAGES.SAVE_SETTINGS:
      if (!payload || typeof payload !== 'object') {
        return 'Invalid payload for SAVE_SETTINGS: settings payload required';
      }
      return null;

    default:
      return null;
  }
}

/** Builds a settings patch from user preferences. Repository identity can only change via verification. */
export function buildSettingsPatch(update: SettingsUpdate, current: ExtensionSettings): Partial<ExtensionSettings> {
  const patch: Partial<ExtensionSettings> = {};
  const bools = [
    'autoSync',
    'duplicateDetection',
    'generateProblemReadme',
    'updateRootReadme',
    'includeRuntimeInReadme',
    'includeMemoryInReadme',
    'ownerOnlyMode',
  ] as const;
  for (const key of bools) {
    if (typeof update[key] === 'boolean') patch[key] = update[key];
  }
  if (update.theme === 'light' || update.theme === 'dark' || update.theme === 'system') {
    patch.theme = update.theme;
  }

  if (update.unlinkRepository) {
    patch.repoConfig = { owner: '', repo: '', branch: 'main', rootFolder: '', verified: false, verifiedAt: undefined };
    return patch;
  }

  const repoConfig = { ...current.repoConfig };
  if (typeof update.branch === 'string' && update.branch.trim()) repoConfig.branch = update.branch.trim();
  if (typeof update.rootFolder === 'string') repoConfig.rootFolder = sanitizeRootFolder(update.rootFolder);
  // Turning owner-only mode on (or off) changes what counts as authorized: force a re-check.
  if (typeof update.ownerOnlyMode === 'boolean' && update.ownerOnlyMode !== !!current.ownerOnlyMode) {
    repoConfig.verifiedAt = undefined;
  }
  patch.repoConfig = repoConfig;
  return patch;
}

async function scheduleRetryAlarm(): Promise<void> {
  if (chrome.alarms) {
    await chrome.alarms.create(RETRY_ALARM, { periodInMinutes: 5 });
  }
}

async function migrateLegacySettings(): Promise<void> {
  const raw = (await chrome.storage.local.get(STORAGE_KEYS.SETTINGS))[STORAGE_KEYS.SETTINGS];
  if (raw && LEGACY_SETTING_KEYS.some((k) => k in raw)) {
    for (const k of LEGACY_SETTING_KEYS) delete raw[k];
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: raw });
  }
}

async function handleMessage(message: any, kind: SenderKind): Promise<unknown> {
  const type = message?.type;
  const payload = message?.payload;

  if (!isMessageAllowed(type, kind)) {
    return { error: 'Message not permitted from this context.' };
  }
  const validationError = validatePayload(type, payload);
  if (validationError) return { error: validationError };

  switch (type) {
    case MESSAGES.OPEN_OPTIONS_PAGE:
      await chrome.runtime.openOptionsPage();
      return { success: true };

    case MESSAGES.GET_STATUS: {
      const { connection, settings, user, pendingQueue, recentSolutions } = await StorageService.getAuthoritativeStatus();
      const base = {
        isConnected: connection.connected,
        isRepoVerified: connection.repositoryVerified,
        settings,
      };
      if (kind === 'content') return base;
      return {
        ...base,
        user,
        connectionState: connection,
        recentSolutions: recentSolutions.slice(0, 5),
        pendingQueue,
      };
    }

    case MESSAGES.SAVE_SETTINGS: {
      const current = await StorageService.getSettings();
      const patch = buildSettingsPatch(payload as SettingsUpdate, current);
      const cfg = patch.repoConfig;
      if (
        cfg &&
        current.githubToken &&
        cfg.owner &&
        cfg.repo &&
        cfg.branch !== current.repoConfig.branch &&
        !(await GitHubRepositoriesService.getBranch(current.githubToken, cfg.owner, cfg.repo, cfg.branch))
      ) {
        return { success: false, error: `Branch "${cfg.branch}" does not exist in ${cfg.owner}/${cfg.repo}.` };
      }
      await StorageService.saveSettings(patch);
      return { success: true };
    }

    case MESSAGES.GET_DIRECTORY_STATE:
      return { state: await SyncManager.getProblemDirectoryState(payload.problemId, payload.problemSlug) };

    case MESSAGES.SYNC_SOLUTION: {
      const request: SyncRequest = {
        submission: payload.submission,
        customSolutionName: payload.customSolutionName || '',
        overwriteSha: payload.overwriteSha || undefined,
        forceSaveAnyway: !!payload.forceSaveAnyway,
      };
      return { result: await SyncManager.syncSolution(request) };
    }

    case MESSAGES.START_DEVICE_FLOW:
      return GitHubDeviceAuth.start();

    case MESSAGES.POLL_DEVICE_FLOW:
      return GitHubDeviceAuth.poll();

    case MESSAGES.CANCEL_DEVICE_FLOW:
      await GitHubDeviceAuth.cancel();
      return { success: true };

    case MESSAGES.FETCH_REPOSITORIES: {
      const settings = await StorageService.getSettings();
      if (!settings.githubToken) return { repos: [] };
      return { repos: await GitHubRepositoriesService.listRepositories(settings.githubToken) };
    }

    case MESSAGES.FETCH_BRANCHES: {
      const settings = await StorageService.getSettings();
      if (!settings.githubToken) return { branches: [] };
      return {
        branches: await GitHubRepositoriesService.listBranches(settings.githubToken, payload.owner, payload.repo),
      };
    }

    case MESSAGES.VERIFY_AND_LINK_REPOSITORY: {
      const { owner, repo, branch, rootFolder } = payload;
      const settings = await StorageService.getSettings();
      const user = await StorageService.getGitHubUser();

      if (!settings.githubToken) {
        return { success: false, error: 'GitHub account not authenticated. Please connect your GitHub account first.' };
      }

      const verification = await GitHubRepositoriesService.verifyRepoWriteAccess(settings.githubToken, owner, repo, {
        ownerOnly: settings.ownerOnlyMode,
        currentUsername: user?.login,
      });

      if (!verification.hasWriteAccess) {
        await StorageService.saveSettings({
          repoConfig: { ...settings.repoConfig, verified: false, verifiedAt: undefined },
        });
        return { success: false, error: verification.error || 'Repository access denied. Write permission required.' };
      }

      const sameRepo =
        settings.repoConfig.owner.toLowerCase() === owner.toLowerCase() &&
        settings.repoConfig.repo.toLowerCase() === repo.toLowerCase();
      let targetBranch = verification.repoItem?.default_branch || 'main';
      if (typeof branch === 'string' && branch && sameRepo) {
        // Keep the user's branch choice only when it belongs to this repository.
        const exists = await GitHubRepositoriesService.getBranch(settings.githubToken, owner, repo, branch);
        if (exists) targetBranch = branch;
      }

      await StorageService.saveSettings({
        repoConfig: {
          owner,
          repo,
          branch: targetBranch,
          rootFolder: sanitizeRootFolder(typeof rootFolder === 'string' ? rootFolder : ''),
          verified: true,
          verifiedAt: Date.now(),
        },
      });
      return { success: true, isOwner: verification.isOwner, branch: targetBranch };
    }

    case MESSAGES.DISCONNECT_GITHUB:
      await StorageService.saveGitHubUser(null);
      await StorageService.saveSettings({
        githubToken: undefined,
        repoConfig: { owner: '', repo: '', branch: 'main', rootFolder: '', verified: false, verifiedAt: undefined },
      });
      return { success: true };

    case MESSAGES.GET_PENDING_QUEUE:
      return { queue: await StorageService.getPendingQueue() };

    case MESSAGES.RETRY_QUEUE_ITEM:
      return { result: await SyncManager.retryPendingItem(payload.id) };

    case MESSAGES.CLEAR_QUEUE_ITEM:
      await StorageService.removePendingItem(payload.id);
      return { success: true };

    default:
      return { error: `Unknown message type: ${type}` };
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onInstalled?.addListener(async () => {
    await migrateLegacySettings().catch(() => undefined);
    await scheduleRetryAlarm();
  });

  chrome.runtime.onStartup?.addListener(async () => {
    await scheduleRetryAlarm();
    await SyncManager.processPendingQueueAutoRetry().catch((err) =>
      console.warn('[Leet-Vault] Startup auto-retry error:', err)
    );
  });

  chrome.alarms?.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== RETRY_ALARM) return;
    await SyncManager.processPendingQueueAutoRetry().catch((err) =>
      console.warn('[Leet-Vault] Auto-retry error:', err)
    );
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const kind = classifySender(sender, chrome.runtime.id, chrome.runtime.getURL(''));
    handleMessage(message, kind)
      .then(sendResponse)
      .catch((err: unknown) => {
        console.error('[Leet-Vault] Error handling message:', message?.type, err);
        sendResponse({ error: (err as Error)?.message || 'Unexpected error' });
      });
    return true; // keep the channel open for the async response
  });
}
