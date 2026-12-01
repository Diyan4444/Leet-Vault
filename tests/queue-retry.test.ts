import { describe, it, expect, beforeEach } from 'vitest';
import { SyncManager } from '../src/sync/sync-manager';
import { StorageService } from '../src/shared/storage';
import { STORAGE_KEYS } from '../src/shared/constants';
import { SyncRequest, PendingQueueItem } from '../src/shared/types';
import { FakeGitHub, installChromeStorage, defaultStorage } from './helpers/fake-env';

const req = (code = 'int main() { return 0; }', name = 'Quick Sort'): SyncRequest => ({
  submission: {
    submissionId: '123',
    problem: { id: '912', slug: 'sort-an-array', title: 'Sort an Array', url: 'https://leetcode.com/problems/sort-an-array/', difficulty: 'Medium' },
    code,
    language: 'cpp',
    status: 'Accepted',
    runtime: '12 ms',
    memory: '20 MB',
    timestamp: 0,
  },
  customSolutionName: name,
});

const queued = (id: string, overrides: Partial<PendingQueueItem> = {}): PendingQueueItem => ({
  id,
  createdAt: Date.now() - 10 * 60 * 1000,
  lastAttemptAt: Date.now() - 10 * 60 * 1000,
  request: req(),
  retryCount: 0,
  ...overrides,
});

describe('Pending queue and retries', () => {
  let gh: FakeGitHub;
  let store: Record<string, any>;

  beforeEach(() => {
    store = installChromeStorage(defaultStorage());
    gh = new FakeGitHub();
    gh.install();
  });

  it('queues network failures (status-based, not message text)', async () => {
    gh.fail((m, p) => m === 'POST' && p.endsWith('/git/trees'), 0);
    const res = await SyncManager.syncSolution(req());
    expect(res.queuedForRetry).toBe(true);
    expect(store[STORAGE_KEYS.PENDING_QUEUE]).toHaveLength(1);
  });

  it('queues 5xx and rate limits, but not 422 validation errors', async () => {
    gh.fail((m, p) => m === 'POST' && p.endsWith('/git/trees'), 502);
    expect((await SyncManager.syncSolution(req('a', 'A'))).queuedForRetry).toBe(true);

    gh.fail((m, p) => m === 'POST' && p.endsWith('/git/trees'), 403, 1, { message: 'You have exceeded a secondary rate limit' });
    expect((await SyncManager.syncSolution(req('b', 'B'))).queuedForRetry).toBe(true);

    gh.fail((m, p) => m === 'POST' && p.endsWith('/git/trees'), 422, 1, { message: 'Invalid tree' });
    const res = await SyncManager.syncSolution(req('c', 'C'));
    expect(res.queuedForRetry).toBeFalsy();
    expect(store[STORAGE_KEYS.PENDING_QUEUE]).toHaveLength(2);
  });

  it('queues when write-access verification itself hits a network error', async () => {
    store[STORAGE_KEYS.SETTINGS].repoConfig.verifiedAt = 0;
    gh.fail((m, p) => m === 'GET' && p === '/repos/me/lc', 0);
    const res = await SyncManager.syncSolution(req());
    expect(res.queuedForRetry).toBe(true);
  });

  it('retry removes the item on success', async () => {
    store[STORAGE_KEYS.PENDING_QUEUE] = [queued('q1')];
    const res = await SyncManager.retryPendingItem('q1');
    expect(res.success).toBe(true);
    expect(store[STORAGE_KEYS.PENDING_QUEUE]).toHaveLength(0);
    expect(gh.headFiles().get('0912-sort-an-array/quick-sort.cpp')).toBeDefined();
  });

  it('retry does not duplicate a save that already landed', async () => {
    await SyncManager.syncSolution(req());
    const commits = gh.commitCount();
    store[STORAGE_KEYS.SETTINGS].duplicateDetection = false; // retries check anyway
    store[STORAGE_KEYS.PENDING_QUEUE] = [queued('q1')];

    const res = await SyncManager.retryPendingItem('q1');
    expect(res.success).toBe(true);
    expect(res.alreadySynced).toBe(true);
    expect(gh.commitCount()).toBe(commits);
    expect(store[STORAGE_KEYS.PENDING_QUEUE]).toHaveLength(0);
  });

  it('failed retry increments the count without duplicating the item', async () => {
    store[STORAGE_KEYS.PENDING_QUEUE] = [queued('q1')];
    gh.fail((m, p) => m === 'POST' && p.endsWith('/git/trees'), 503);
    const res = await SyncManager.retryPendingItem('q1');
    expect(res.success).toBe(false);
    const q = store[STORAGE_KEYS.PENDING_QUEUE];
    expect(q).toHaveLength(1);
    expect(q[0].retryCount).toBe(1);
  });

  it('auto-retry never drops items enqueued while it runs', async () => {
    store[STORAGE_KEYS.PENDING_QUEUE] = [queued('q1')];
    gh.beforeRefUpdate = () => {
      // Another sync fails and enqueues while the auto-retry is mid-flight.
      void StorageService.enqueuePendingItem(queued('late', { createdAt: Date.now(), lastAttemptAt: Date.now() }));
    };
    const stats = await SyncManager.processPendingQueueAutoRetry(5);
    expect(stats.succeeded).toBe(1);
    const ids = (await StorageService.getPendingQueue()).map((q) => q.id);
    expect(ids).toEqual(['late']);
  });

  it('respects backoff and the retry cap', async () => {
    store[STORAGE_KEYS.PENDING_QUEUE] = [
      queued('recent', { lastAttemptAt: Date.now() }),
      queued('capped', { retryCount: 5 }),
    ];
    const stats = await SyncManager.processPendingQueueAutoRetry(5);
    expect(stats).toEqual({ processed: 0, succeeded: 0, failed: 0, skipped: 2 });
  });

  it('manual clear removes the item', async () => {
    store[STORAGE_KEYS.PENDING_QUEUE] = [queued('q1'), queued('q2')];
    await StorageService.removePendingItem('q1');
    expect(store[STORAGE_KEYS.PENDING_QUEUE].map((q: PendingQueueItem) => q.id)).toEqual(['q2']);
  });
});
