import { vi } from 'vitest';
import { createHash } from 'node:crypto';
import { STORAGE_KEYS } from '../../src/shared/constants';

/** In-memory chrome.storage.local installed on globalThis.chrome. */
export function installChromeStorage(initial: Record<string, any> = {}): Record<string, any> {
  const store: Record<string, any> = JSON.parse(JSON.stringify(initial));
  (globalThis as any).chrome = {
    storage: {
      local: {
        get: vi.fn(async (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          const out: Record<string, any> = {};
          for (const k of list) if (k in store) out[k] = JSON.parse(JSON.stringify(store[k]));
          return out;
        }),
        set: vi.fn(async (items: Record<string, any>) => {
          for (const [k, v] of Object.entries(items)) store[k] = v === undefined ? undefined : JSON.parse(JSON.stringify(v));
        }),
      },
    },
  };
  return store;
}

export function defaultStorage(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    [STORAGE_KEYS.SETTINGS]: {
      githubToken: 'gho_test',
      repoConfig: { owner: 'me', repo: 'lc', branch: 'main', rootFolder: '', verified: true, verifiedAt: Date.now() },
      autoSync: false,
      duplicateDetection: true,
      generateProblemReadme: true,
      updateRootReadme: true,
      includeRuntimeInReadme: true,
      includeMemoryInReadme: true,
      theme: 'system',
      ownerOnlyMode: false,
      ...overrides,
    },
    [STORAGE_KEYS.GITHUB_USER]: { login: 'me', id: 1, name: null, avatarUrl: '', htmlUrl: '' },
    [STORAGE_KEYS.PENDING_QUEUE]: [],
  };
}

const sha = (s: string) => createHash('sha1').update(s).digest('hex');

type Files = Map<string, string>;

interface Injected {
  match: (method: string, path: string) => boolean;
  status: number;
  times: number;
  body?: any;
}

/**
 * Minimal fake of the GitHub REST endpoints Leet-Vault uses, backed by real
 * commit snapshots so tests can assert exactly what ended up on the branch.
 */
export class FakeGitHub {
  commits = new Map<string, { files: Files; parent: string | null; message: string }>();
  trees = new Map<string, Files>();
  branches = new Map<string, string>();
  requests: Array<{ method: string; path: string }> = [];
  permissions = { push: true, admin: false };
  ownerLogin = 'me';
  private injected: Injected[] = [];
  /** Called right before a ref PATCH is applied (simulate concurrent pushes). */
  beforeRefUpdate?: () => void;

  constructor(initialFiles: Record<string, string> | null = { 'README.md': '# My LeetCode\n' }) {
    if (initialFiles) {
      const files: Files = new Map(Object.entries(initialFiles));
      const c = this.addCommit(files, null, 'initial');
      this.branches.set('main', c);
    }
  }

  addCommit(files: Files, parent: string | null, message: string): string {
    const id = sha(`${parent}|${message}|${this.commits.size}|${[...files.entries()].join(';')}`);
    this.commits.set(id, { files: new Map(files), parent, message });
    this.trees.set(`tree-${id}`, new Map(files));
    return id;
  }

  /** Pushes a commit directly (as if another client pushed). */
  pushExternal(changes: Record<string, string>, branch = 'main'): string {
    const head = this.branches.get(branch)!;
    const files = new Map(this.commits.get(head)!.files);
    for (const [p, c] of Object.entries(changes)) files.set(p, c);
    const id = this.addCommit(files, head, 'external');
    this.branches.set(branch, id);
    return id;
  }

  headFiles(branch = 'main'): Files {
    const head = this.branches.get(branch);
    return head ? this.commits.get(head)!.files : new Map();
  }

  commitCount(branch = 'main'): number {
    let n = 0;
    let cur = this.branches.get(branch) || null;
    while (cur) {
      n++;
      cur = this.commits.get(cur)!.parent;
    }
    return n;
  }

  fail(match: (method: string, path: string) => boolean, status: number, times = 1, body?: any): void {
    this.injected.push({ match, status, times, body });
  }

  install(): void {
    globalThis.fetch = vi.fn(async (input: any, init?: any) => this.handle(String(input), init)) as any;
  }

  private json(status: number, body: any): Response {
    return new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  private filesAt(ref: string): Files | null {
    if (this.commits.has(ref)) return this.commits.get(ref)!.files;
    const head = this.branches.get(ref);
    return head ? this.commits.get(head)!.files : null;
  }

  private async handle(url: string, init: any = {}): Promise<Response> {
    const method = (init.method || 'GET').toUpperCase();
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname);
    this.requests.push({ method, path });

    for (const inj of this.injected) {
      if (inj.times > 0 && inj.match(method, path)) {
        inj.times--;
        if (inj.status === 0) throw new TypeError('Failed to fetch');
        return this.json(inj.status, inj.body || { message: `Injected ${inj.status}` });
      }
    }

    const body = init.body ? JSON.parse(init.body) : undefined;
    let m: RegExpMatchArray | null;

    if ((m = path.match(/^\/repos\/([^/]+)\/([^/]+)$/)) && method === 'GET') {
      return this.json(200, {
        name: m[2],
        full_name: `${m[1]}/${m[2]}`,
        owner: { login: this.ownerLogin, avatar_url: '' },
        default_branch: 'main',
        permissions: this.permissions,
      });
    }

    if ((m = path.match(/^\/repos\/[^/]+\/[^/]+\/branches\/(.+)$/))) {
      const head = this.branches.get(m[1]);
      return head ? this.json(200, { name: m[1], commit: { sha: head }, protected: false }) : this.json(404, { message: 'Branch not found' });
    }

    if ((m = path.match(/^\/repos\/[^/]+\/[^/]+\/git\/ref\/heads\/(.+)$/))) {
      if (this.commits.size === 0) return this.json(409, { message: 'Git Repository is empty.' });
      const head = this.branches.get(m[1]);
      return head ? this.json(200, { ref: `refs/heads/${m[1]}`, object: { sha: head, type: 'commit' } }) : this.json(404, { message: 'Not Found' });
    }

    if ((m = path.match(/^\/repos\/[^/]+\/[^/]+\/git\/commits\/([0-9a-f]+)$/)) && method === 'GET') {
      return this.commits.has(m[1]) ? this.json(200, { sha: m[1], tree: { sha: `tree-${m[1]}` } }) : this.json(404, {});
    }

    if (path.match(/^\/repos\/[^/]+\/[^/]+\/git\/trees$/) && method === 'POST') {
      const base = this.trees.get(body.base_tree);
      if (!base) return this.json(422, { message: 'bad base tree' });
      const files = new Map(base);
      for (const e of body.tree) files.set(e.path, e.content);
      const treeSha = `tree-new-${this.trees.size}-${sha([...files.entries()].join(';'))}`;
      this.trees.set(treeSha, files);
      return this.json(201, { sha: treeSha });
    }

    if (path.match(/^\/repos\/[^/]+\/[^/]+\/git\/commits$/) && method === 'POST') {
      const files = this.trees.get(body.tree)!;
      const id = this.addCommit(files, body.parents[0], body.message);
      return this.json(201, { sha: id, tree: { sha: body.tree } });
    }

    if ((m = path.match(/^\/repos\/[^/]+\/[^/]+\/git\/refs\/heads\/(.+)$/)) && method === 'PATCH') {
      this.beforeRefUpdate?.();
      this.beforeRefUpdate = undefined;
      const current = this.branches.get(m[1]);
      const commit = this.commits.get(body.sha);
      if (!commit || commit.parent !== current) {
        return this.json(422, { message: 'Update is not a fast forward' });
      }
      this.branches.set(m[1], body.sha);
      return this.json(200, { ref: `refs/heads/${m[1]}`, object: { sha: body.sha, type: 'commit' } });
    }

    if ((m = path.match(/^\/repos\/[^/]+\/[^/]+\/contents\/(.*)$/))) {
      const filePath = m[1];
      if (method === 'PUT') {
        const content = Buffer.from(body.content, 'base64').toString('utf8');
        const branch = body.branch || 'main';
        const head = this.branches.get(branch) || null;
        const files = new Map(head ? this.commits.get(head)!.files : []);
        files.set(filePath, content);
        const id = this.addCommit(files, head, body.message);
        this.branches.set(branch, id);
        return this.json(201, { content: { path: filePath, sha: sha(content) }, commit: { sha: id } });
      }
      const ref = u.searchParams.get('ref') || 'main';
      const files = this.filesAt(ref);
      if (!files) return this.json(404, { message: 'Not Found' });
      if (files.has(filePath)) {
        const content = files.get(filePath)!;
        return this.json(200, {
          type: 'file',
          name: filePath.split('/').pop(),
          path: filePath,
          sha: sha(content),
          size: Buffer.byteLength(content),
          encoding: 'base64',
          content: Buffer.from(content, 'utf8').toString('base64'),
        });
      }
      const prefix = filePath ? `${filePath}/` : '';
      const children = [...files.entries()].filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'));
      if (children.length === 0) return this.json(404, { message: 'Not Found' });
      return this.json(
        200,
        children.map(([p, c]) => ({ type: 'file', name: p.split('/').pop(), path: p, sha: sha(c), size: Buffer.byteLength(c), download_url: null }))
      );
    }

    return this.json(404, { message: `Unhandled ${method} ${path}` });
  }
}

export function blobSha(content: string): string {
  return sha(content);
}
