import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { STORAGE_KEYS } from '../src/shared/constants';
import { installChromeStorage, defaultStorage } from './helpers/fake-env';

vi.mock('../src/shared/constants', async (orig) => ({
  ...(await orig<typeof import('../src/shared/constants')>()),
  GITHUB_CLIENT_ID: 'Ov23liTestClientId',
}));

const { GitHubDeviceAuth } = await import('../src/github/auth');
const { pollForToken, requestDeviceCode, DEVICE_GRANT_TYPE } = await import('../src/github/device-flow');

type Reply = Record<string, unknown>;

function mockGitHub(tokenReplies: Reply[], user = { login: 'me', id: 1 }) {
  const calls: Array<{ url: string; body: URLSearchParams }> = [];
  globalThis.fetch = vi.fn(async (url: any, init?: any) => {
    const u = String(url);
    if (u === 'https://github.com/login/device/code') {
      calls.push({ url: u, body: new URLSearchParams(init.body) });
      return new Response(
        JSON.stringify({ device_code: 'dev-123', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 })
      );
    }
    if (u === 'https://github.com/login/oauth/access_token') {
      calls.push({ url: u, body: new URLSearchParams(init.body) });
      return new Response(JSON.stringify(tokenReplies.shift() || { error: 'authorization_pending' }));
    }
    if (u === 'https://api.github.com/user') {
      return new Response(JSON.stringify({ ...user, name: null, avatar_url: '', html_url: '' }));
    }
    return new Response('{}', { status: 404 });
  }) as any;
  return calls;
}

describe('GitHub Device Flow requests', () => {
  it('never sends a client secret', async () => {
    const calls = mockGitHub([{ access_token: 'gho_x', scope: 'repo' }]);
    await requestDeviceCode('cid', 'repo');
    await pollForToken('cid', 'dev-123', 5);
    for (const c of calls) {
      expect(c.body.has('client_secret')).toBe(false);
      expect(c.body.get('client_id')).toBe('cid');
    }
    expect(calls[0].body.get('scope')).toBe('repo');
    expect(calls[1].body.get('grant_type')).toBe(DEVICE_GRANT_TYPE);
    expect(calls[1].body.get('device_code')).toBe('dev-123');
  });

  it('maps GitHub responses to outcomes', async () => {
    mockGitHub([
      { error: 'authorization_pending' },
      { error: 'slow_down', interval: 10 },
      { error: 'expired_token' },
      { error: 'access_denied' },
      { error: 'device_flow_disabled' },
    ]);
    expect(await pollForToken('c', 'd', 5)).toEqual({ status: 'pending', interval: 5 });
    expect(await pollForToken('c', 'd', 5)).toEqual({ status: 'pending', interval: 10 });
    expect((await pollForToken('c', 'd', 5)).status).toBe('expired');
    expect((await pollForToken('c', 'd', 5)).status).toBe('denied');
    const disabled = await pollForToken('c', 'd', 5);
    expect(disabled.status).toBe('error');
    expect((disabled as any).error).toContain('Enable Device Flow');
  });
});

describe('GitHubDeviceAuth (background)', () => {
  let store: Record<string, any>;

  beforeEach(() => {
    vi.useFakeTimers();
    store = installChromeStorage(defaultStorage({ githubToken: undefined }));
    store[STORAGE_KEYS.GITHUB_USER] = null;
  });

  afterEach(async () => {
    await GitHubDeviceAuth.cancel();
    vi.useRealTimers();
  });

  it('returns the user code without exposing the device code', async () => {
    mockGitHub([]);
    const res = await GitHubDeviceAuth.start();
    expect(res).toMatchObject({ success: true, userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device', interval: 5 });
    expect(JSON.stringify(res)).not.toContain('dev-123');
  });

  it('does not poll GitHub faster than the allowed interval', async () => {
    const calls = mockGitHub([]);
    await GitHubDeviceAuth.start();
    expect(await GitHubDeviceAuth.poll()).toEqual({ status: 'pending', interval: 5 });
    expect(calls.filter((c) => c.url.includes('access_token'))).toHaveLength(0);
  });

  it('stores the token and user after approval', async () => {
    mockGitHub([{ error: 'authorization_pending' }, { access_token: 'gho_new', scope: 'repo' }]);
    await GitHubDeviceAuth.start();
    vi.advanceTimersByTime(5000);
    expect((await GitHubDeviceAuth.poll()).status).toBe('pending');
    vi.advanceTimersByTime(5000);
    const done = await GitHubDeviceAuth.poll();
    expect(done.status).toBe('success');
    expect(done.user?.login).toBe('me');
    expect(JSON.stringify(done)).not.toContain('gho_new');
    expect(store[STORAGE_KEYS.SETTINGS].githubToken).toBe('gho_new');
    expect(store[STORAGE_KEYS.GITHUB_USER].login).toBe('me');
    expect(await GitHubDeviceAuth.poll()).toEqual({ status: 'idle' });
  });

  it('invalidates repository verification when a different account signs in', async () => {
    store[STORAGE_KEYS.GITHUB_USER] = { login: 'someone-else' };
    mockGitHub([{ access_token: 'gho_new', scope: 'repo' }]);
    await GitHubDeviceAuth.start();
    vi.advanceTimersByTime(5000);
    expect((await GitHubDeviceAuth.poll()).status).toBe('success');
    expect(store[STORAGE_KEYS.SETTINGS].repoConfig.verified).toBe(false);
  });

  it('reports expiry and denial and clears the pending sign-in', async () => {
    mockGitHub([{ error: 'access_denied' }]);
    await GitHubDeviceAuth.start();
    vi.advanceTimersByTime(5000);
    expect((await GitHubDeviceAuth.poll()).status).toBe('denied');
    expect(await GitHubDeviceAuth.poll()).toEqual({ status: 'idle' });

    mockGitHub([]);
    await GitHubDeviceAuth.start();
    vi.advanceTimersByTime(901 * 1000);
    expect((await GitHubDeviceAuth.poll()).status).toBe('expired');
  });

  it('keeps waiting through a temporary network failure', async () => {
    mockGitHub([]);
    await GitHubDeviceAuth.start();
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as any;
    vi.advanceTimersByTime(5000);
    expect((await GitHubDeviceAuth.poll()).status).toBe('pending');
  });
});
