import {
  SyncRequest,
  SyncResult,
  ProblemDirectoryState,
  ExistingSolutionFile,
  ExtensionSettings,
  GitHubUser,
} from '../shared/types';
import { StorageService } from '../shared/storage';
import { VERIFICATION_TTL_MS } from '../shared/constants';
import { GitHubContentsService } from '../github/contents';
import { GitHubRepositoriesService } from '../github/repositories';
import { GitDataService, BranchMovedError, TreeFileChange } from '../github/git-data';
import { GitHubApiError, GitHubContentItem } from '../github/types';
import { resolveLanguage } from '../leetcode/language-map';
import { FilenameManager } from './filename-manager';
import { DuplicateDetector } from './duplicate-detector';
import { ReadmeGenerator } from './readme-generator';
import { formatProblemFolderName, sanitizeRootFolder } from '../utils/sanitize';

const MAX_COMMIT_ATTEMPTS = 3;
const MAX_AUTO_RETRIES = 5;

interface SyncContext {
  settings: ExtensionSettings;
  token: string;
  owner: string;
  repo: string;
  branch: string;
}

function isReadme(name: string): boolean {
  return name.toLowerCase() === 'readme.md';
}

function isCodeFile(name: string): boolean {
  const lower = name.toLowerCase();
  return !lower.endsWith('.md') && !lower.startsWith('.');
}

function failure(error: string, extra: Partial<SyncResult> = {}): SyncResult {
  return { success: false, fileName: '', filePath: '', error, ...extra };
}

/** Serializes queue processing (alarm-driven and manual) inside the worker. */
let queueChain: Promise<unknown> = Promise.resolve();
function serializeQueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = queueChain.then(fn, fn);
  queueChain = run.catch(() => undefined);
  return run;
}

export class SyncManager {
  static folderFor(rootFolder: string, problemId: string, problemSlug: string): { folderName: string; folderPath: string } {
    const sanitizedRoot = sanitizeRootFolder(rootFolder);
    const folderName = formatProblemFolderName(problemId, problemSlug);
    return { folderName, folderPath: sanitizedRoot ? `${sanitizedRoot}/${folderName}` : folderName };
  }

  /** Lists files in a repository folder at `ref`. A missing folder is an empty list. */
  static async listFolder(
    token: string,
    owner: string,
    repo: string,
    folderPath: string,
    ref: string
  ): Promise<ExistingSolutionFile[]> {
    const contents = await GitHubContentsService.getContents(token, owner, repo, folderPath, ref);
    const items: GitHubContentItem[] = Array.isArray(contents) ? contents : [];
    return items
      .filter((item) => item.type === 'file')
      .map((item) => ({
        name: item.name,
        path: item.path,
        sha: item.sha,
        size: item.size,
        downloadUrl: item.download_url || undefined,
      }));
  }

  /**
   * Read-only preview of a problem folder (used by the save modal to suggest the
   * next default name). The actual save always re-reads the live branch.
   */
  static async getProblemDirectoryState(problemId: string, problemSlug: string): Promise<ProblemDirectoryState> {
    const settings = await StorageService.getSettings();
    const token = settings.githubToken;
    const { owner, repo, branch, rootFolder } = settings.repoConfig;
    const { folderName, folderPath } = this.folderFor(rootFolder, problemId, problemSlug);
    const empty: ProblemDirectoryState = { folderName, folderPath, files: [], readmeExists: false };

    if (!token || !owner || !repo) return empty;

    try {
      const files = await this.listFolder(token, owner, repo, folderPath, branch || 'main');
      const readme = files.find((f) => isReadme(f.name));
      return { folderName, folderPath, files, readmeExists: !!readme, readmeSha: readme?.sha };
    } catch (err) {
      console.warn('[Leet-Vault] Could not list problem folder:', (err as Error).message);
      return empty;
    }
  }

  /** Re-verifies write access when the cached verification is missing or older than the TTL. */
  private static async ensureWriteAccess(settings: ExtensionSettings, user: GitHubUser | null): Promise<string | null> {
    const cfg = settings.repoConfig;
    const fresh = !!cfg.verified && !!cfg.verifiedAt && Date.now() - cfg.verifiedAt < VERIFICATION_TTL_MS;
    if (fresh) return null;

    const check = await GitHubRepositoriesService.verifyRepoWriteAccess(settings.githubToken || '', cfg.owner, cfg.repo, {
      ownerOnly: settings.ownerOnlyMode,
      currentUsername: user?.login,
    });

    await StorageService.saveSettings({
      repoConfig: { ...cfg, verified: check.hasWriteAccess, verifiedAt: check.hasWriteAccess ? Date.now() : undefined },
    });
    return check.hasWriteAccess ? null : check.error || 'Repository access denied. Write permission required.';
  }

  /**
   * Saves a solution as ONE atomic commit containing the solution file and
   * (optionally) the problem README and root README.
   */
  static async syncSolution(request: SyncRequest, options?: { isRetry?: boolean }): Promise<SyncResult> {
    const settings = await StorageService.getSettings();
    const user = await StorageService.getGitHubUser();
    const token = settings.githubToken;
    const { owner, repo } = settings.repoConfig;

    if (!token || !owner || !repo) {
      return failure('GitHub repository or authentication is not configured in Settings.');
    }

    const ctx: SyncContext = { settings, token, owner, repo, branch: settings.repoConfig.branch || 'main' };
    const isRetry = !!options?.isRetry;

    try {
      const accessError = await this.ensureWriteAccess(settings, user);
      if (accessError) return failure(accessError);

      for (let attempt = 1; ; attempt++) {
        try {
          return await this.attemptSync(ctx, request, isRetry);
        } catch (err) {
          if (err instanceof BranchMovedError && attempt < MAX_COMMIT_ATTEMPTS) continue;
          throw err;
        }
      }
    } catch (err) {
      return this.handleSyncError(err, ctx, request, isRetry);
    }
  }

  private static async attemptSync(ctx: SyncContext, request: SyncRequest, isRetry: boolean): Promise<SyncResult> {
    const { settings, token, owner, repo, branch } = ctx;
    const { submission, customSolutionName, overwriteSha, forceSaveAnyway } = request;
    const { problem, code, language } = submission;

    let head: string | null;
    try {
      head = await GitDataService.getBranchHead(token, owner, repo, branch);
    } catch (err) {
      if (err instanceof GitHubApiError && err.status === 404) {
        return failure(`Branch "${branch}" does not exist in ${owner}/${repo}. Choose an existing branch in Settings.`);
      }
      throw err;
    }

    const { folderPath } = this.folderFor(settings.repoConfig.rootFolder, problem.id, problem.slug);
    const files = head ? await this.listFolder(token, owner, repo, folderPath, head) : [];

    // Duplicate code. Always checked on retries: if an earlier attempt actually landed,
    // the retry must not create a second copy.
    if ((settings.duplicateDetection || isRetry) && !forceSaveAnyway && !overwriteSha && head) {
      const dup = await DuplicateDetector.checkDuplicateCode(code, files, token, owner, repo, head);
      if (dup.isDuplicate && dup.matchingFileName) {
        const filePath = `${folderPath}/${dup.matchingFileName}`;
        if (isRetry) {
          return {
            success: true,
            alreadySynced: true,
            fileName: dup.matchingFileName,
            filePath,
            githubUrl: this.blobUrl(owner, repo, branch, filePath),
          };
        }
        return {
          success: false,
          fileName: dup.matchingFileName,
          filePath,
          conflictType: 'DUPLICATE_CODE',
          existingSolutionName: dup.matchingFileName,
          existingSha: dup.matchingFile?.sha,
          error: `This solution already exists as "${dup.matchingFileName}".`,
        };
      }
    }

    const { fileName, solutionName } = FilenameManager.resolveTargetFilename(customSolutionName, files, language);
    const filePath = `${folderPath}/${fileName}`;
    const existingFile = FilenameManager.findConflictingFile(fileName, files);

    if (existingFile && existingFile.sha !== overwriteSha) {
      return {
        success: false,
        fileName,
        filePath,
        conflictType: 'DUPLICATE_NAME',
        existingSolutionName: existingFile.name,
        existingSha: existingFile.sha,
        error: overwriteSha
          ? `"${fileName}" changed on GitHub since you chose to replace it. Review and try again.`
          : `A solution file named "${fileName}" already exists on GitHub.`,
      };
    }

    const changes: TreeFileChange[] = [{ path: filePath, content: code }];
    const readmeWarnings: string[] = [];
    const folderFileNames = files.map((f) => f.name);

    if (settings.generateProblemReadme) {
      try {
        const readmePath = `${folderPath}/README.md`;
        const existing = head ? await GitHubContentsService.getFileContent(token, owner, repo, readmePath, head) : null;
        const rows = ReadmeGenerator.buildSolutionRows(
          folderFileNames,
          ReadmeGenerator.parseProblemReadmeRows(existing?.content),
          {
            filename: fileName,
            name: solutionName,
            language: resolveLanguage(language).name,
            runtime: submission.runtime,
            memory: submission.memory,
          },
          (name) => resolveLanguage(name.split('.').pop() || '').name
        );
        const readme = ReadmeGenerator.generateProblemReadme(problem, rows, {
          includeRuntime: settings.includeRuntimeInReadme,
          includeMemory: settings.includeMemoryInReadme,
          existingContent: existing?.content,
        });
        if (!existing || existing.content.trim() !== readme.trim()) {
          changes.push({ path: readmePath, content: readme });
        }
      } catch (err) {
        readmeWarnings.push(`Problem README not updated: ${(err as Error).message}`);
      }
    }

    if (settings.updateRootReadme) {
      try {
        const existing = head ? await GitHubContentsService.getFileContent(token, owner, repo, 'README.md', head) : null;
        const content = existing?.content || '';
        const entries = ReadmeGenerator.parseRootReadmeRows(content);
        const previous = entries.get(problem.id);
        const codeFiles = new Set(folderFileNames.filter(isCodeFile).map((n) => n.toLowerCase()));
        codeFiles.add(fileName.toLowerCase());
        entries.set(problem.id, {
          id: problem.id,
          title: problem.title,
          folder: folderPath,
          difficulty: problem.difficulty || previous?.difficulty,
          count: codeFiles.size,
        });
        const updated = ReadmeGenerator.updateRootReadmeContent(content, Array.from(entries.values()));
        if (updated.trim() !== content.trim()) {
          changes.push({ path: 'README.md', content: updated });
        }
      } catch (err) {
        readmeWarnings.push(`Root README not updated: ${(err as Error).message}`);
      }
    }

    const verb = existingFile ? 'Update' : 'Add';
    const message = `${verb} ${solutionName} solution for ${problem.id}. ${problem.title}`;

    let commitSha: string;
    if (head) {
      commitSha = await GitDataService.commitFiles(token, owner, repo, branch, head, changes, message);
    } else {
      // Empty repository: the Git Data API is unavailable until a first commit exists,
      // so create the solution through the Contents API, then add READMEs atomically.
      const first = await GitHubContentsService.putFile(token, owner, repo, filePath, code, message, branch);
      commitSha = first.commit.sha;
      const rest = changes.slice(1);
      if (rest.length > 0) {
        try {
          const newHead = await GitDataService.getBranchHead(token, owner, repo, branch);
          if (newHead) {
            commitSha = await GitDataService.commitFiles(token, owner, repo, branch, newHead, rest, `Update READMEs for ${problem.title}`);
          }
        } catch (err) {
          readmeWarnings.push(`READMEs not updated: ${(err as Error).message}`);
        }
      }
    }

    const githubUrl = this.blobUrl(owner, repo, branch, filePath);
    await StorageService.addSyncHistory({
      id: submission.submissionId ? `sub-${submission.submissionId}` : `${Date.now()}-${problem.id}`,
      problemId: problem.id,
      problemTitle: problem.title,
      solutionName,
      fileName,
      language: resolveLanguage(language).name,
      runtime: submission.runtime,
      memory: submission.memory,
      githubUrl,
      timestamp: Date.now(),
    });

    const changedPaths = new Set(changes.map((c) => c.path));
    return {
      success: true,
      fileName,
      filePath,
      commitSha,
      githubUrl,
      problemReadmeUpdated: settings.generateProblemReadme ? changedPaths.has(`${folderPath}/README.md`) : undefined,
      rootReadmeUpdated: settings.updateRootReadme ? changedPaths.has('README.md') : undefined,
      warning: readmeWarnings.length ? readmeWarnings.join('; ') : undefined,
    };
  }

  private static blobUrl(owner: string, repo: string, branch: string, path: string): string {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    return `https://github.com/${owner}/${repo}/blob/${encodeURIComponent(branch)}/${encoded}`;
  }

  private static async handleSyncError(
    err: unknown,
    ctx: SyncContext,
    request: SyncRequest,
    isRetry: boolean
  ): Promise<SyncResult> {
    const message = (err as Error)?.message || 'Failed to push solution to GitHub';
    console.error('[Leet-Vault] Sync failed:', message);

    if (err instanceof GitHubApiError && err.isAuthError) {
      await StorageService.saveSettings({
        repoConfig: { ...ctx.settings.repoConfig, verified: false, verifiedAt: undefined },
      });
      return failure(`GitHub rejected the request (${err.status}): ${message}. Reconnect or re-verify the repository.`, {
        conflictType: 'GITHUB_ERROR',
      });
    }

    const retryable = (err instanceof GitHubApiError && err.retryable) || err instanceof BranchMovedError;
    if (retryable) {
      if (!isRetry) {
        await StorageService.enqueuePendingItem({
          id: `queue_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          createdAt: Date.now(),
          request,
          error: message,
          retryCount: 0,
          repositoryOwner: ctx.owner,
          repositoryName: ctx.repo,
          branch: ctx.branch,
          lastAttemptAt: Date.now(),
        });
      }
      return failure(
        isRetry ? `Retry failed: ${message}` : `Temporary GitHub error: ${message}. The solution was saved to the pending queue.`,
        { conflictType: 'GITHUB_ERROR', queuedForRetry: true }
      );
    }

    return failure(message, { conflictType: 'GITHUB_ERROR' });
  }

  /** Manually retries one queued item. */
  static retryPendingItem(id: string): Promise<SyncResult> {
    return serializeQueue(() => this.retryOne(id));
  }

  private static async retryOne(id: string): Promise<SyncResult> {
    const item = (await StorageService.getPendingQueue()).find((q) => q.id === id);
    if (!item) return failure('Queued item not found.');

    const result = await this.syncSolution(item.request, { isRetry: true });
    if (result.success) {
      await StorageService.removePendingItem(id);
    } else {
      await StorageService.updatePendingItem(id, {
        retryCount: item.retryCount + 1,
        error: result.error || 'Retry attempt failed',
        lastAttemptAt: Date.now(),
      });
    }
    return result;
  }

  /**
   * Retries queued items with exponential backoff (60s * 2^n, capped at 1h) and a
   * retry cap. Items are re-read and updated individually, so anything enqueued
   * while this runs is never overwritten.
   */
  static processPendingQueueAutoRetry(maxRetries: number = MAX_AUTO_RETRIES): Promise<{
    processed: number;
    succeeded: number;
    failed: number;
    skipped: number;
  }> {
    return serializeQueue(async () => {
      const stats = { processed: 0, succeeded: 0, failed: 0, skipped: 0 };
      const ids = (await StorageService.getPendingQueue()).map((q) => q.id);

      for (const id of ids) {
        const item = (await StorageService.getPendingQueue()).find((q) => q.id === id);
        if (!item) continue;

        if (item.retryCount >= maxRetries) {
          stats.skipped++;
          continue;
        }
        const backoff = Math.min(60_000 * Math.pow(2, item.retryCount), 3_600_000);
        if (Date.now() - (item.lastAttemptAt || item.createdAt) < backoff) {
          stats.skipped++;
          continue;
        }

        stats.processed++;
        const result = await this.retryOne(id);
        if (result.success) stats.succeeded++;
        else stats.failed++;
      }
      return stats;
    });
  }
}
