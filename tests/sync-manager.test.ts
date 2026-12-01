import { describe, it, expect, beforeEach } from 'vitest';
import { SyncManager } from '../src/sync/sync-manager';
import { STORAGE_KEYS } from '../src/shared/constants';
import { SyncRequest } from '../src/shared/types';
import { FakeGitHub, installChromeStorage, defaultStorage, blobSha } from './helpers/fake-env';

function request(code: string, name = '', overrides: Partial<SyncRequest> = {}): SyncRequest {
  return {
    submission: {
      problem: {
        id: '912',
        slug: 'sort-an-array',
        title: 'Sort an Array',
        url: 'https://leetcode.com/problems/sort-an-array/',
        difficulty: 'Medium',
      },
      code,
      language: 'cpp',
      status: 'Accepted',
      runtime: '12 ms',
      memory: '20 MB',
      timestamp: 0,
      submissionId: '1',
    },
    customSolutionName: name,
    ...overrides,
  };
}

describe('SyncManager atomic commits', () => {
  let gh: FakeGitHub;
  let store: Record<string, any>;

  beforeEach(() => {
    store = installChromeStorage(defaultStorage());
    gh = new FakeGitHub();
    gh.install();
  });

  it('writes the solution and both READMEs in exactly one commit', async () => {
    const before = gh.commitCount();
    const res = await SyncManager.syncSolution(request('int heap(){}', 'Heap Sort'));

    expect(res.success).toBe(true);
    expect(res.filePath).toBe('0912-sort-an-array/heap-sort.cpp');
    expect(gh.commitCount()).toBe(before + 1);

    const files = gh.headFiles();
    expect(files.get('0912-sort-an-array/heap-sort.cpp')).toBe('int heap(){}');
    expect(files.get('0912-sort-an-array/README.md')).toContain('| 1 | Heap Sort | [heap-sort.cpp](./heap-sort.cpp) | C++ | 12 ms | 20 MB |');
    const root = files.get('README.md')!;
    expect(root).toContain('# My LeetCode');
    expect(root).toContain('| 912 | [Sort an Array](./0912-sort-an-array) | Medium | 1 |');
    expect(res.problemReadmeUpdated).toBe(true);
    expect(res.rootReadmeUpdated).toBe(true);
  });

  it('numbers README rows 1..N and keeps older runtime/memory', async () => {
    await SyncManager.syncSolution(request('int heap(){}', 'Heap Sort'));
    const second = request('int merge(){}', 'Merge Sort');
    second.submission.runtime = '30 ms';
    second.submission.memory = '25 MB';
    await SyncManager.syncSolution(second);

    const readme = gh.headFiles().get('0912-sort-an-array/README.md')!;
    expect(readme).toContain('| 1 | Heap Sort | [heap-sort.cpp](./heap-sort.cpp) | C++ | 12 ms | 20 MB |');
    expect(readme).toContain('| 2 | Merge Sort | [merge-sort.cpp](./merge-sort.cpp) | C++ | 30 ms | 25 MB |');
    expect(gh.headFiles().get('README.md')).toContain('| 912 | [Sort an Array](./0912-sort-an-array) | Medium | 2 |');
  });

  it('uses the next free solution-N name when no name is given', async () => {
    await SyncManager.syncSolution(request('a', 'Heap Sort'));
    const res = await SyncManager.syncSolution(request('b'));
    expect(res.fileName).toBe('solution-2.cpp');
  });

  it('reports duplicate code without committing', async () => {
    await SyncManager.syncSolution(request('int x = 1;', 'One'));
    const before = gh.commitCount();
    const res = await SyncManager.syncSolution(request('int x = 1;  \n', 'Two'));
    expect(res.success).toBe(false);
    expect(res.conflictType).toBe('DUPLICATE_CODE');
    expect(gh.commitCount()).toBe(before);
  });

  it('returns the live SHA on name conflicts and replaces only with a matching SHA', async () => {
    await SyncManager.syncSolution(request('v1', 'Heap Sort'));
    const conflict = await SyncManager.syncSolution(request('v2', 'Heap Sort'));
    expect(conflict.conflictType).toBe('DUPLICATE_NAME');
    expect(conflict.existingSha).toBe(blobSha('v1'));

    const stale = await SyncManager.syncSolution(request('v2', 'Heap Sort', { overwriteSha: 'deadbeef' }));
    expect(stale.success).toBe(false);
    expect(stale.conflictType).toBe('DUPLICATE_NAME');

    const ok = await SyncManager.syncSolution(request('v2', 'Heap Sort', { overwriteSha: conflict.existingSha }));
    expect(ok.success).toBe(true);
    expect(gh.headFiles().get('0912-sort-an-array/heap-sort.cpp')).toBe('v2');
    // Replacing keeps a single README row for the file
    const readme = gh.headFiles().get('0912-sort-an-array/README.md')!;
    expect(readme.match(/heap-sort\.cpp\]/g)?.length).toBe(1);
  });

  it('retries on top of a concurrent push instead of failing or overwriting it', async () => {
    gh.beforeRefUpdate = () => gh.pushExternal({ 'notes.md': 'pushed elsewhere' });
    const res = await SyncManager.syncSolution(request('code', 'Heap Sort'));
    expect(res.success).toBe(true);
    const files = gh.headFiles();
    expect(files.get('notes.md')).toBe('pushed elsewhere');
    expect(files.get('0912-sort-an-array/heap-sort.cpp')).toBe('code');
  });

  it('places the folder under rootFolder and links it correctly from the root README', async () => {
    store[STORAGE_KEYS.SETTINGS].repoConfig.rootFolder = 'leetcode';
    const res = await SyncManager.syncSolution(request('c', 'A'));
    expect(res.filePath).toBe('leetcode/0912-sort-an-array/a.cpp');
    expect(gh.headFiles().get('README.md')).toContain('(./leetcode/0912-sort-an-array)');
  });

  it('does not invent a difficulty', async () => {
    const req = request('c', 'A');
    req.submission.problem.difficulty = undefined;
    await SyncManager.syncSolution(req);
    expect(gh.headFiles().get('README.md')).toContain('| 912 | [Sort an Array](./0912-sort-an-array) | - | 1 |');
  });

  it('handles an empty repository', async () => {
    gh = new FakeGitHub(null);
    gh.install();
    const res = await SyncManager.syncSolution(request('c', 'A'));
    expect(res.success).toBe(true);
    const files = gh.headFiles();
    expect(files.get('0912-sort-an-array/a.cpp')).toBe('c');
    expect(files.get('0912-sort-an-array/README.md')).toBeDefined();
  });

  it('reports a missing branch clearly', async () => {
    store[STORAGE_KEYS.SETTINGS].repoConfig.branch = 'nope';
    const res = await SyncManager.syncSolution(request('c', 'A'));
    expect(res.success).toBe(false);
    expect(res.error).toContain('Branch "nope" does not exist');
  });

  it('invalidates verification on 401 and does not queue it', async () => {
    gh.fail((m, p) => m === 'POST' && p.endsWith('/git/trees'), 401);
    const res = await SyncManager.syncSolution(request('c', 'A'));
    expect(res.success).toBe(false);
    expect(res.queuedForRetry).toBeFalsy();
    expect(store[STORAGE_KEYS.SETTINGS].repoConfig.verified).toBe(false);
    expect(store[STORAGE_KEYS.PENDING_QUEUE]).toHaveLength(0);
  });

  it('re-verifies write access when the cached verification is stale', async () => {
    store[STORAGE_KEYS.SETTINGS].repoConfig.verifiedAt = Date.now() - 60 * 60 * 1000;
    gh.permissions = { push: false, admin: false };
    const res = await SyncManager.syncSolution(request('c', 'A'));
    expect(res.success).toBe(false);
    expect(res.error).toContain('does not have permission');
    expect(store[STORAGE_KEYS.SETTINGS].repoConfig.verified).toBe(false);
  });

  it('sanitizes hostile problem IDs and slugs into a safe folder', async () => {
    const req = request('c', '../../evil');
    req.submission.problem.id = '../../x';
    req.submission.problem.slug = '../etc';
    const res = await SyncManager.syncSolution(req);
    expect(res.success).toBe(true);
    expect(res.filePath).not.toContain('..');
    expect(res.filePath).toBe('000x-etc/evil.cpp');
  });
});
