import { describe, it, expect, beforeEach } from 'vitest';
import { MESSAGES, CONTENT_SCRIPT_MESSAGES, MAX_CODE_LENGTH } from '../src/shared/constants';
import {
  validatePayload,
  classifySender,
  isMessageAllowed,
  buildSettingsPatch,
} from '../src/background/service-worker';
import { StorageService, toPublicSettings } from '../src/shared/storage';
import { DEFAULT_SETTINGS } from '../src/shared/constants';
import { installChromeStorage, defaultStorage } from './helpers/fake-env';

const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
const EXT_ORIGIN = `chrome-extension://${EXT_ID}/`;

const validSync = () => ({
  submission: {
    code: 'class Solution {}',
    language: 'cpp',
    problem: { id: '912', slug: 'sort-an-array', title: 'Sort an Array' },
  },
  customSolutionName: 'Heap Sort',
});

describe('Sender classification and message authorization', () => {
  it('trusts extension pages', () => {
    expect(classifySender({ id: EXT_ID, url: `${EXT_ORIGIN}src/options/options.html` } as any, EXT_ID, EXT_ORIGIN)).toBe('extension');
  });

  it('treats leetcode.com tabs as content scripts', () => {
    const sender = { id: EXT_ID, url: 'https://leetcode.com/problems/two-sum/', tab: { id: 1 } } as any;
    expect(classifySender(sender, EXT_ID, EXT_ORIGIN)).toBe('content');
  });

  it('rejects other extensions and other sites', () => {
    expect(classifySender({ id: 'other', url: `${EXT_ORIGIN}x` } as any, EXT_ID, EXT_ORIGIN)).toBeNull();
    expect(classifySender({ id: EXT_ID, url: 'https://evil.com/', tab: { id: 1 } } as any, EXT_ID, EXT_ORIGIN)).toBeNull();
    expect(classifySender({ id: EXT_ID, url: 'https://leetcode.com.evil.com/', tab: { id: 1 } } as any, EXT_ID, EXT_ORIGIN)).toBeNull();
  });

  it('limits content scripts to the allow-list', () => {
    for (const type of Object.values(MESSAGES)) {
      expect(isMessageAllowed(type, 'extension')).toBe(true);
      expect(isMessageAllowed(type, 'content')).toBe(CONTENT_SCRIPT_MESSAGES.has(type));
      expect(isMessageAllowed(type, null)).toBe(false);
    }
    for (const privileged of [
      MESSAGES.SAVE_SETTINGS,
      MESSAGES.START_DEVICE_FLOW,
      MESSAGES.VERIFY_AND_LINK_REPOSITORY,
      MESSAGES.DISCONNECT_GITHUB,
      MESSAGES.FETCH_REPOSITORIES,
      MESSAGES.RETRY_QUEUE_ITEM,
      MESSAGES.CLEAR_QUEUE_ITEM,
    ]) {
      expect(isMessageAllowed(privileged, 'content')).toBe(false);
    }
  });

  it('removed legacy messages are not accepted from anyone', () => {
    for (const legacy of ['LC_VALIDATE_GITHUB_TOKEN', 'LC_GET_SETTINGS', 'OPEN_OPTIONS_PAGE']) {
      expect(isMessageAllowed(legacy, 'extension')).toBe(false);
      expect(isMessageAllowed(legacy, 'content')).toBe(false);
    }
  });
});

describe('Payload validation', () => {
  it('accepts parameterless commands', () => {
    for (const type of [MESSAGES.GET_STATUS, MESSAGES.START_DEVICE_FLOW, MESSAGES.DISCONNECT_GITHUB, MESSAGES.OPEN_OPTIONS_PAGE]) {
      expect(validatePayload(type, undefined)).toBeNull();
    }
  });

  it('requires payloads where needed', () => {
    for (const type of [
      MESSAGES.GET_DIRECTORY_STATE,
      MESSAGES.SYNC_SOLUTION,
      MESSAGES.FETCH_BRANCHES,
      MESSAGES.VERIFY_AND_LINK_REPOSITORY,
      MESSAGES.RETRY_QUEUE_ITEM,
      MESSAGES.CLEAR_QUEUE_ITEM,
      MESSAGES.SAVE_SETTINGS,
    ]) {
      expect(validatePayload(type, undefined)).toBeTruthy();
      expect(validatePayload(type, null)).toBeTruthy();
    }
  });

  it('accepts a well-formed SYNC_SOLUTION', () => {
    expect(validatePayload(MESSAGES.SYNC_SOLUTION, validSync())).toBeNull();
  });

  it('rejects malformed or oversized SYNC_SOLUTION payloads', () => {
    const noTitle = validSync();
    (noTitle.submission.problem as any).title = undefined;
    expect(validatePayload(MESSAGES.SYNC_SOLUTION, noTitle)).toBeTruthy();

    const empty = validSync();
    empty.submission.code = '';
    expect(validatePayload(MESSAGES.SYNC_SOLUTION, empty)).toBeTruthy();

    const huge = validSync();
    huge.submission.code = 'x'.repeat(MAX_CODE_LENGTH + 1);
    expect(validatePayload(MESSAGES.SYNC_SOLUTION, huge)).toBeTruthy();

    const longName = validSync();
    longName.customSolutionName = 'a'.repeat(101);
    expect(validatePayload(MESSAGES.SYNC_SOLUTION, longName)).toBeTruthy();

    const badForce = { ...validSync(), forceSaveAnyway: 'yes' };
    expect(validatePayload(MESSAGES.SYNC_SOLUTION, badForce)).toBeTruthy();
  });

  it('validates other payload shapes', () => {
    expect(validatePayload(MESSAGES.GET_DIRECTORY_STATE, { problemId: 912, problemSlug: 'x' })).toBeTruthy();
    expect(validatePayload(MESSAGES.GET_DIRECTORY_STATE, { problemId: '912', problemSlug: 'x' })).toBeNull();
    expect(validatePayload(MESSAGES.FETCH_BRANCHES, { owner: '', repo: 'r' })).toBeTruthy();
    expect(validatePayload(MESSAGES.VERIFY_AND_LINK_REPOSITORY, { owner: 'o', repo: 'r' })).toBeNull();
    expect(validatePayload(MESSAGES.RETRY_QUEUE_ITEM, { id: 5 })).toBeTruthy();
    expect(validatePayload(MESSAGES.CLEAR_QUEUE_ITEM, { id: 'q' })).toBeNull();
  });
});

describe('Settings exposure and updates', () => {
  beforeEach(() => {
    installChromeStorage(defaultStorage());
  });

  it('never includes the token in public settings or status', async () => {
    const status = await StorageService.getAuthoritativeStatus();
    expect(status.connection.connected).toBe(true);
    expect('githubToken' in status.settings).toBe(false);
    expect(JSON.stringify(status)).not.toContain('gho_test');
    expect('githubToken' in toPublicSettings({ ...DEFAULT_SETTINGS, githubToken: 't' })).toBe(false);
  });

  it('SAVE_SETTINGS cannot set the token, verification or repository identity', async () => {
    const current = await StorageService.getSettings();
    const patch = buildSettingsPatch(
      {
        autoSync: true,
        theme: 'dark',
        branch: 'dev',
        rootFolder: '../../x/./y',
        ...({ githubToken: 'evil', repoConfig: { owner: 'attacker', repo: 'r', verified: true }, oauthBrokerUrl: 'https://evil.vercel.app' } as any),
      },
      current
    );
    expect(patch.autoSync).toBe(true);
    expect(patch.theme).toBe('dark');
    expect((patch as any).githubToken).toBeUndefined();
    expect((patch as any).oauthBrokerUrl).toBeUndefined();
    expect(patch.repoConfig?.owner).toBe('me');
    expect(patch.repoConfig?.repo).toBe('lc');
    expect(patch.repoConfig?.branch).toBe('dev');
    expect(patch.repoConfig?.rootFolder).toBe('x/y');
    expect(patch.repoConfig?.verified).toBe(current.repoConfig.verified);
  });

  it('toggling owner-only mode forces re-verification', async () => {
    const current = await StorageService.getSettings();
    const patch = buildSettingsPatch({ ownerOnlyMode: true }, current);
    expect(patch.repoConfig?.verifiedAt).toBeUndefined();
  });

  it('unlinking clears the repository', async () => {
    const current = await StorageService.getSettings();
    const patch = buildSettingsPatch({ unlinkRepository: true }, current);
    expect(patch.repoConfig).toMatchObject({ owner: '', repo: '', verified: false });
  });

  it('concurrent saves do not lose each other', async () => {
    await Promise.all([
      StorageService.saveSettings({ autoSync: true }),
      StorageService.saveSettings({ theme: 'dark' }),
      StorageService.addSyncHistory({ id: 'a' } as any),
      StorageService.addSyncHistory({ id: 'b' } as any),
    ]);
    const s = await StorageService.getSettings();
    expect(s.autoSync).toBe(true);
    expect(s.theme).toBe('dark');
    expect((await StorageService.getSyncHistory()).map((h) => h.id).sort()).toEqual(['a', 'b']);
  });
});
