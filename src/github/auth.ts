import { GitHubAuthService } from './repositories';
import { StorageService } from '../shared/storage';
import { GitHubUser } from '../shared/types';
import { GITHUB_CLIENT_ID, GITHUB_OAUTH_SCOPE } from '../shared/constants';
import { pollForToken, requestDeviceCode } from './device-flow';

/** Sign-in state kept only in the background (device_code never leaves it). */
interface PendingDeviceFlow {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  interval: number;
  nextPollAt: number;
}

export interface DeviceFlowStart {
  success: boolean;
  userCode?: string;
  verificationUri?: string;
  expiresAt?: number;
  interval?: number;
  error?: string;
}

export interface DeviceFlowPoll {
  status: 'pending' | 'success' | 'expired' | 'denied' | 'error' | 'idle';
  interval?: number;
  user?: GitHubUser;
  error?: string;
}

const SESSION_KEY = 'lc_gh_device_flow';
let memoryState: PendingDeviceFlow | null = null;

// chrome.storage.session survives service-worker restarts but not browser restarts,
// and is not readable by content scripts.
async function loadState(): Promise<PendingDeviceFlow | null> {
  if (typeof chrome !== 'undefined' && chrome.storage?.session) {
    const res = await chrome.storage.session.get(SESSION_KEY);
    return (res[SESSION_KEY] as PendingDeviceFlow) || null;
  }
  return memoryState;
}

async function saveState(state: PendingDeviceFlow | null): Promise<void> {
  memoryState = state;
  if (typeof chrome !== 'undefined' && chrome.storage?.session) {
    if (state) await chrome.storage.session.set({ [SESSION_KEY]: state });
    else await chrome.storage.session.remove(SESSION_KEY);
  }
}

export class GitHubDeviceAuth {
  static isConfigured(): boolean {
    return /^[A-Za-z0-9._-]{8,64}$/.test(GITHUB_CLIENT_ID);
  }

  /** Requests a user code from GitHub. The UI shows it and polls via poll(). */
  static async start(): Promise<DeviceFlowStart> {
    if (!this.isConfigured()) {
      return {
        success: false,
        error: 'This build has no GitHub OAuth client ID. Set VITE_GITHUB_CLIENT_ID in .env and run "npm run build" again.',
      };
    }
    try {
      const code = await requestDeviceCode(GITHUB_CLIENT_ID, GITHUB_OAUTH_SCOPE);
      const now = Date.now();
      const state: PendingDeviceFlow = {
        deviceCode: code.deviceCode,
        userCode: code.userCode,
        verificationUri: code.verificationUri,
        expiresAt: now + code.expiresIn * 1000,
        interval: code.interval,
        nextPollAt: now + code.interval * 1000,
      };
      await saveState(state);
      return {
        success: true,
        userCode: state.userCode,
        verificationUri: state.verificationUri,
        expiresAt: state.expiresAt,
        interval: state.interval,
      };
    } catch (err) {
      return { success: false, error: (err as Error).message || 'Could not start GitHub sign-in.' };
    }
  }

  /** One poll step. Respects GitHub's minimum interval even if called too early. */
  static async poll(): Promise<DeviceFlowPoll> {
    const state = await loadState();
    if (!state) return { status: 'idle' };

    const now = Date.now();
    if (now > state.expiresAt) {
      await saveState(null);
      return { status: 'expired', error: 'The sign-in code expired before it was approved. Start the connection again.' };
    }
    if (now < state.nextPollAt) {
      return { status: 'pending', interval: state.interval };
    }

    let outcome;
    try {
      outcome = await pollForToken(GITHUB_CLIENT_ID, state.deviceCode, state.interval);
    } catch {
      // Temporary network trouble: keep waiting rather than abandoning the sign-in.
      await saveState({ ...state, nextPollAt: Date.now() + state.interval * 1000 });
      return { status: 'pending', interval: state.interval };
    }

    if (outcome.status === 'pending') {
      await saveState({ ...state, interval: outcome.interval, nextPollAt: Date.now() + outcome.interval * 1000 });
      return { status: 'pending', interval: outcome.interval };
    }

    await saveState(null);
    if (outcome.status !== 'success') {
      return { status: outcome.status, error: outcome.error };
    }

    try {
      const user = await GitHubAuthService.validateAndGetUser(outcome.token);
      // A different GitHub account invalidates the previous repository verification.
      const previousUser = await StorageService.getGitHubUser();
      const sameUser = !!previousUser && previousUser.login.toLowerCase() === user.login.toLowerCase();
      const current = await StorageService.getSettings();
      await StorageService.saveSettings(
        sameUser
          ? { githubToken: outcome.token }
          : { githubToken: outcome.token, repoConfig: { ...current.repoConfig, verified: false, verifiedAt: undefined } }
      );
      await StorageService.saveGitHubUser(user);
      return { status: 'success', user };
    } catch (err) {
      return { status: 'error', error: `GitHub identity verification failed: ${(err as Error).message}` };
    }
  }

  static async cancel(): Promise<void> {
    await saveState(null);
  }
}
