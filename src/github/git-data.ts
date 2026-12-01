import { GitHubClient } from './client';
import { GitHubApiError, GitRefResponse, GitCommitResponse, GitTreeResponse } from './types';

/** The branch advanced between reading it and updating it; re-read and try again. */
export class BranchMovedError extends Error {
  constructor() {
    super('The branch was updated by another commit while saving. Retrying.');
    this.name = 'BranchMovedError';
  }
}

export interface TreeFileChange {
  path: string;
  content: string;
}

/**
 * Thin wrapper over GitHub's Git Data API, used to write several files
 * (solution + problem README + root README) as ONE atomic commit.
 */
export class GitDataService {
  private static repoPath(owner: string, repo: string): string {
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  }

  private static refPath(branch: string): string {
    // Branch names may contain "/", which must stay as path separators in the ref URL.
    return branch.split('/').map(encodeURIComponent).join('/');
  }

  /**
   * Returns the head commit SHA of a branch, or null when the repository is empty
   * (GitHub answers 409 "Git Repository is empty" for Git Data calls on empty repos).
   * Throws GitHubApiError(404) when the branch does not exist.
   */
  static async getBranchHead(token: string, owner: string, repo: string, branch: string): Promise<string | null> {
    const client = new GitHubClient(token);
    try {
      const ref = await client.request<GitRefResponse>(
        `${this.repoPath(owner, repo)}/git/ref/heads/${this.refPath(branch)}`
      );
      return ref.object.sha;
    } catch (err) {
      if (err instanceof GitHubApiError && err.status === 409) {
        return null;
      }
      throw err;
    }
  }

  static async getCommitTree(token: string, owner: string, repo: string, commitSha: string): Promise<string> {
    const client = new GitHubClient(token);
    const commit = await client.request<GitCommitResponse>(
      `${this.repoPath(owner, repo)}/git/commits/${encodeURIComponent(commitSha)}`
    );
    return commit.tree.sha;
  }

  /**
   * Creates a commit containing all `changes` on top of `parentSha` and fast-forwards
   * the branch to it. Throws if the branch moved in the meantime
   * (non-fast-forward) as BranchMovedError, so callers can re-read state and retry.
   */
  static async commitFiles(
    token: string,
    owner: string,
    repo: string,
    branch: string,
    parentSha: string,
    changes: TreeFileChange[],
    message: string
  ): Promise<string> {
    const client = new GitHubClient(token);
    const base = this.repoPath(owner, repo);
    const baseTree = await this.getCommitTree(token, owner, repo, parentSha);

    const tree = await client.request<GitTreeResponse>(`${base}/git/trees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base_tree: baseTree,
        tree: changes.map((c) => ({ path: c.path, mode: '100644', type: 'blob', content: c.content })),
      }),
    });

    const commit = await client.request<GitCommitResponse>(`${base}/git/commits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, tree: tree.sha, parents: [parentSha] }),
    });

    try {
      await client.request<GitRefResponse>(`${base}/git/refs/heads/${this.refPath(branch)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha: commit.sha, force: false }),
      });
    } catch (err) {
      if (err instanceof GitHubApiError && (err.status === 422 || err.status === 409)) {
        throw new BranchMovedError();
      }
      throw err;
    }

    return commit.sha;
  }
}
