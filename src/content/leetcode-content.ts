import { SubmissionTracker, AcceptedSubmission } from '../leetcode/submission-tracker';
import { fetchCheck, fetchProblem, fetchSubmissionCode } from '../leetcode/leetcode-client';
import { formatPercentile } from '../leetcode/leetcode-api';
import { resolveLanguage } from '../leetcode/language-map';
import {
  LeetCodeSubmission,
  ProblemDirectoryState,
  SyncResult,
  PublicSettings,
} from '../shared/types';
import { BRIDGE } from '../shared/bridge';
import { MESSAGES } from '../shared/constants';
import { SolutionModal } from './solution-modal';
import { FilenameManager } from '../sync/filename-manager';

function sendMessage<T>(message: { type: string; payload?: unknown }): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response: T) => {
        if (chrome.runtime.lastError) {
          resolve(null);
        } else {
          resolve(response ?? null);
        }
      });
    } catch {
      // Extension was reloaded while the page stayed open.
      resolve(null);
    }
  });
}

class LeetCodeContentApp {
  private currentModal: SolutionModal | null = null;
  private tracker = new SubmissionTracker({
    onAccepted: (accepted) => {
      void this.handleAccepted(accepted);
    },
    fetchCheck,
    fetchCode: fetchSubmissionCode,
  });

  init(): void {
    window.addEventListener('message', (event: MessageEvent) => {
      // Only accept messages posted by this page's own window (the MAIN-world bridge).
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || data.channel !== BRIDGE.CHANNEL) return;

      if (data.type === BRIDGE.SUBMITTED) {
        this.tracker.handleSubmitted(data.payload);
      } else if (data.type === BRIDGE.RESULT) {
        this.tracker.handleResult(data.payload);
      }
    });
  }

  private async handleAccepted(accepted: AcceptedSubmission): Promise<void> {
    const problem = await fetchProblem(accepted.slug);
    if (!problem) {
      SolutionModal.showToastNotification(
        'Could not identify the problem number, so the solution was not saved.',
        'error'
      );
      return;
    }

    const submission: LeetCodeSubmission = {
      problem,
      code: accepted.code,
      language: resolveLanguage(accepted.lang || 'txt').id,
      status: 'Accepted',
      runtime: accepted.result.runtime,
      runtimePercentile: formatPercentile(accepted.result.runtimePercentile),
      memory: accepted.result.memory,
      memoryPercentile: formatPercentile(accepted.result.memoryPercentile),
      timestamp: Date.now(),
      submissionId: accepted.submissionId,
    };

    const status = await sendMessage<{
      isConnected: boolean;
      isRepoVerified: boolean;
      settings: PublicSettings;
    }>({ type: MESSAGES.GET_STATUS });

    if (!status || !status.isConnected || !status.isRepoVerified) {
      this.replaceModal(
        new SolutionModal(submission, emptyDirState(), {
          onSave: async () => ({ success: false, fileName: '', filePath: '' }),
          onClose: () => {
            this.currentModal = null;
          },
        })
      ).renderConnectPrompt(() => {
        void sendMessage({ type: MESSAGES.OPEN_OPTIONS_PAGE });
      });
      return;
    }

    const dirResponse = await sendMessage<{ state?: ProblemDirectoryState; error?: string }>({
      type: MESSAGES.GET_DIRECTORY_STATE,
      payload: { problemId: problem.id, problemSlug: problem.slug },
    });
    const dirState = dirResponse?.state || emptyDirState();

    const sync = (customSolutionName: string, overwriteSha?: string, forceSaveAnyway?: boolean) =>
      sendMessage<{ result?: SyncResult; error?: string }>({
        type: MESSAGES.SYNC_SOLUTION,
        payload: { submission, customSolutionName, overwriteSha, forceSaveAnyway },
      }).then(
        (res): SyncResult =>
          res?.result || {
            success: false,
            fileName: '',
            filePath: '',
            error: res?.error || 'Could not reach the Leet-Vault background service.',
          }
      );

    let autoSyncConflict: SyncResult | null = null;
    if (status.settings.autoSync) {
      const { fileName } = FilenameManager.resolveTargetFilename('', dirState.files, submission.language);
      if (!FilenameManager.findConflictingFile(fileName, dirState.files)) {
        // The background re-checks duplicates and conflicts against the live branch;
        // anything needing a decision comes back as a conflict and opens the modal.
        const result = await sync('');
        if (result.success) {
          SolutionModal.showToastNotification(`Saved ${result.filePath || result.fileName}`);
          return;
        }
        if (!result.conflictType || result.conflictType === 'GITHUB_ERROR') {
          SolutionModal.showToastNotification(
            result.queuedForRetry
              ? 'GitHub is unreachable; the solution was queued for retry.'
              : `Auto-sync failed: ${result.error || 'unknown error'}`,
            result.queuedForRetry ? 'warning' : 'error'
          );
          return;
        }
        autoSyncConflict = result;
      }
    }

    const modal = this.replaceModal(
      new SolutionModal(submission, dirState, {
        onSave: sync,
        onClose: () => {
          this.currentModal = null;
        },
      })
    );
    modal.render();
    if (autoSyncConflict) {
      modal.presentResult(autoSyncConflict);
    }
  }

  private replaceModal(modal: SolutionModal): SolutionModal {
    this.currentModal?.destroy();
    this.currentModal = modal;
    return modal;
  }
}

function emptyDirState(): ProblemDirectoryState {
  return { folderName: '', folderPath: '', files: [], readmeExists: false };
}

new LeetCodeContentApp().init();
