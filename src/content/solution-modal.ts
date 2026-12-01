import {
  LeetCodeSubmission,
  ProblemDirectoryState,
  SyncResult,
} from '../shared/types';
import { resolveLanguage } from '../leetcode/language-map';
import { FilenameManager } from '../sync/filename-manager';
import { escapeHtml } from '../utils/sanitize';

export interface ModalCallbacks {
  onSave: (customName: string, overwriteSha?: string, forceAnyway?: boolean) => Promise<SyncResult>;
  onClose: () => void;
}

export class SolutionModal {
  private container: HTMLElement | null = null;
  private submission: LeetCodeSubmission;
  private dirState: ProblemDirectoryState;
  private callbacks: ModalCallbacks;
  private pendingOverwriteSha?: string;
  private isSaving = false;
  private host: HTMLElement | null = null;

  constructor(
    submission: LeetCodeSubmission,
    dirState: ProblemDirectoryState,
    callbacks: ModalCallbacks
  ) {
    this.submission = submission;
    this.dirState = dirState;
    this.callbacks = callbacks;
  }

  render(): void {
    this.destroy();

    const langConfig = resolveLanguage(this.submission.language);
    const defaultNumber = FilenameManager.getNextDefaultSolutionNumber(
      this.dirState.files,
      this.submission.language
    );

    // Create Modal Overlay & Card
    const overlay = document.createElement('div');
    overlay.id = 'lc-gh-modal-overlay';
    overlay.setAttribute(
      'style',
      `
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background: rgba(15, 23, 42, 0.7);
      backdrop-filter: blur(4px);
      z-index: 9999999;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      box-sizing: border-box;
    `
    );

    const card = document.createElement('div');
    card.id = 'lc-gh-modal-card';
    card.setAttribute(
      'style',
      `
      background: #ffffff;
      width: 100%;
      max-width: 480px;
      border-radius: 12px;
      box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04);
      border: 1px solid #e2e8f0;
      padding: 24px;
      box-sizing: border-box;
      position: relative;
      animation: lcModalFadeIn 0.2s ease-out;
    `
    );

    const styleEl = document.createElement('style');
    styleEl.textContent = `
      @keyframes lcModalFadeIn {
        from { opacity: 0; transform: scale(0.96); }
        to { opacity: 1; transform: scale(1); }
      }
      #lc-gh-modal-card input:focus {
        outline: none;
        border-color: #2563eb !important;
        box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15) !important;
      }
      .lc-btn {
        padding: 8px 16px;
        font-size: 14px;
        font-weight: 500;
        border-radius: 6px;
        cursor: pointer;
        transition: all 0.15s ease;
      }
      .lc-btn-primary {
        background: #2563eb;
        color: #ffffff;
        border: 1px solid #1d4ed8;
      }
      .lc-btn-primary:hover:not(:disabled) {
        background: #1d4ed8;
      }
      .lc-btn-secondary {
        background: #f8fafc;
        color: #475569;
        border: 1px solid #cbd5e1;
      }
      .lc-btn-secondary:hover {
        background: #f1f5f9;
        color: #0f172a;
      }
      .lc-btn:disabled {
        opacity: 0.6;
        cursor: not-allowed;
      }
    `;
    overlay.appendChild(styleEl);

    const diffBadgeColor =
      this.submission.problem.difficulty === 'Easy'
        ? '#10b981'
        : this.submission.problem.difficulty === 'Hard'
        ? '#ef4444'
        : '#f59e0b';

    const safeTitle = escapeHtml(this.submission.problem.title);
    const safeProblemId = escapeHtml(this.submission.problem.id);
    const safeDiff = escapeHtml(this.submission.problem.difficulty || 'LeetCode');
    const safeLangName = escapeHtml(langConfig.name);
    const safeLangExt = escapeHtml(langConfig.extension);
    const safeRuntime = escapeHtml(this.submission.runtime || 'N/A');
    const safeMemory = escapeHtml(this.submission.memory || 'N/A');

    card.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px;">
        <div>
          <div style="font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: #2563eb;">
            Leet-Vault
          </div>
          <h2 style="margin: 4px 0 2px 0; font-size: 18px; font-weight: 700; color: #0f172a;">
            ${safeTitle}
          </h2>
          <div style="display: flex; gap: 8px; align-items: center; font-size: 13px; color: #64748b;">
            <span>#${safeProblemId}</span>
            <span>•</span>
            <span style="color: ${diffBadgeColor}; font-weight: 600;">${safeDiff}</span>
          </div>
        </div>
        <button id="lc-close-btn" style="background: none; border: none; font-size: 20px; color: #94a3b8; cursor: pointer; padding: 4px; line-height: 1;">&times;</button>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; padding: 12px; background: #f8fafc; border-radius: 8px; border: 1px solid #f1f5f9;">
        <div>
          <span style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 600;">Language</span>
          <div style="font-size: 13px; font-weight: 600; color: #1e293b; margin-top: 2px;">
            ${safeLangName} (${safeLangExt})
          </div>
        </div>
        <div>
          <span style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 600;">Performance</span>
          <div style="font-size: 13px; font-weight: 600; color: #1e293b; margin-top: 2px;">
            ${safeRuntime} · ${safeMemory}
          </div>
        </div>
      </div>

      <div style="margin-bottom: 16px;">
        <label for="lc-sol-name-input" style="display: block; font-size: 13px; font-weight: 600; color: #334155; margin-bottom: 6px;">
          Solution Name
        </label>
        <input
          id="lc-sol-name-input"
          type="text"
          placeholder="e.g. Heap Sort (Leave empty for Solution ${defaultNumber})"
          autocomplete="off"
          style="
            width: 100%;
            padding: 10px 12px;
            font-size: 14px;
            border: 1px solid #cbd5e1;
            border-radius: 6px;
            box-sizing: border-box;
            background: #ffffff;
            color: #0f172a;
          "
        />
        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 6px;">
          <span id="lc-filename-preview" style="font-size: 12px; color: #64748b; font-family: monospace;">
            Preview: solution-${defaultNumber}${safeLangExt}
          </span>
          <span style="font-size: 11px; color: #94a3b8;">Enter to save</span>
        </div>
      </div>

      <div id="lc-conflict-container" style="display: none; margin-bottom: 16px; padding: 12px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px;">
        <div id="lc-conflict-message" style="font-size: 13px; color: #92400e; margin-bottom: 10px;"></div>
        <div id="lc-conflict-actions" style="display: flex; gap: 8px;"></div>
      </div>

      <div id="lc-status-container" style="display: none; margin-bottom: 16px; font-size: 13px;"></div>

      <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px;">
        <button id="lc-cancel-btn" class="lc-btn lc-btn-secondary">Cancel</button>
        <button id="lc-save-btn" class="lc-btn lc-btn-primary">Save to GitHub</button>
      </div>
    `;

    overlay.appendChild(card);
    this.mount(overlay);

    this.attachEventListeners(defaultNumber, langConfig.extension);
  }

  /**
   * Renders prompt when GitHub account or repo is not yet configured
   */
  renderConnectPrompt(onOpenOptions: () => void): void {
    this.destroy();

    const overlay = document.createElement('div');
    overlay.id = 'lc-gh-modal-overlay';
    overlay.setAttribute(
      'style',
      `
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background: rgba(15, 23, 42, 0.7);
      backdrop-filter: blur(4px);
      z-index: 9999999;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      box-sizing: border-box;
    `
    );

    const card = document.createElement('div');
    card.id = 'lc-gh-modal-card';
    card.setAttribute(
      'style',
      `
      background: #ffffff;
      width: 100%;
      max-width: 440px;
      border-radius: 12px;
      padding: 24px;
      text-align: center;
      box-sizing: border-box;
    `
    );

    card.innerHTML = `
      <div style="width: 44px; height: 44px; background: #eff6ff; color: #2563eb; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 20px; font-weight: bold; margin-bottom: 12px;">
        !
      </div>
      <h3 style="margin: 0 0 8px 0; font-size: 17px; font-weight: 700; color: #0f172a;">Connect GitHub</h3>
      <p style="font-size: 13px; color: #64748b; margin: 0 0 20px 0; line-height: 1.5;">
        Connect your GitHub account and repository in settings to automatically sync your accepted LeetCode solutions.
      </p>
      <div style="display: flex; justify-content: center; gap: 10px;">
        <button id="lc-dismiss-btn" style="padding: 8px 16px; border: 1px solid #cbd5e1; background: #f8fafc; color: #475569; border-radius: 6px; cursor: pointer;">Dismiss</button>
        <button id="lc-open-settings-btn" style="padding: 8px 16px; border: 1px solid #1d4ed8; background: #2563eb; color: #ffffff; border-radius: 6px; cursor: pointer; font-weight: 600;">Connect GitHub</button>
      </div>
    `;

    overlay.appendChild(card);
    this.mount(overlay);

    card.querySelector('#lc-dismiss-btn')?.addEventListener('click', () => this.close());
    card.querySelector('#lc-open-settings-btn')?.addEventListener('click', () => {
      this.close();
      onOpenOptions();
    });
  }

  private attachEventListeners(defaultNumber: number, extension: string): void {
    if (!this.container) return;

    const input = this.container.querySelector('#lc-sol-name-input') as HTMLInputElement;
    const preview = this.container.querySelector('#lc-filename-preview') as HTMLElement;
    const saveBtn = this.container.querySelector('#lc-save-btn') as HTMLButtonElement;
    const cancelBtn = this.container.querySelector('#lc-cancel-btn') as HTMLButtonElement;
    const closeBtn = this.container.querySelector('#lc-close-btn') as HTMLButtonElement;

    input.focus();

    input.addEventListener('input', () => {
      const val = input.value.trim();
      if (!val) {
        preview.textContent = `Preview: solution-${defaultNumber}${extension}`;
      } else {
        const resolved = FilenameManager.resolveTargetFilename(val, this.dirState.files, this.submission.language);
        preview.textContent = `Preview: ${resolved.fileName}`;
      }
      this.hideConflict();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.handleSave();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });

    saveBtn.addEventListener('click', () => this.handleSave());
    cancelBtn.addEventListener('click', () => this.close());
    closeBtn.addEventListener('click', () => this.close());

    // Clicking the backdrop intentionally does nothing: an accidental click must not discard the submission.
  }

  private async handleSave(forceAnyway = false): Promise<void> {
    if (this.isSaving || !this.container) return;

    const input = this.container.querySelector('#lc-sol-name-input') as HTMLInputElement;
    const saveBtn = this.container.querySelector('#lc-save-btn') as HTMLButtonElement;
    const solName = input.value.trim();

    this.isSaving = true;
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving to GitHub...';

    const result = await this.callbacks.onSave(solName, this.pendingOverwriteSha, forceAnyway);

    this.isSaving = false;
    saveBtn.disabled = false;
    saveBtn.textContent = 'Save to GitHub';

    this.presentResult(result);
  }

  /** Shows the outcome of a save attempt (also used when auto-sync hits a conflict). */
  presentResult(result: SyncResult): void {
    if (result.success) {
      this.close();
      SolutionModal.showToastNotification(`Saved ${result.filePath || result.fileName}`);
    } else if (result.conflictType === 'DUPLICATE_NAME') {
      this.showNameConflict(result.fileName, result.existingSha);
    } else if (result.conflictType === 'DUPLICATE_CODE') {
      this.showCodeConflict(result.existingSolutionName || result.fileName);
    } else if (result.queuedForRetry) {
      this.close();
      SolutionModal.showToastNotification('GitHub is unreachable; the solution was queued for retry.', 'warning');
    } else {
      this.showError(result.error || 'Failed to save solution to GitHub.');
    }
  }

  private showNameConflict(fileName: string, existingSha?: string): void {
    const conflictBox = this.container?.querySelector('#lc-conflict-container') as HTMLElement;
    const conflictMsg = this.container?.querySelector('#lc-conflict-message') as HTMLElement;
    const conflictActions = this.container?.querySelector('#lc-conflict-actions') as HTMLElement;
    if (!conflictBox || !conflictMsg || !conflictActions) return;

    const safeFile = escapeHtml(fileName);
    conflictMsg.innerHTML = `<strong>A solution file named <code>${safeFile}</code> already exists on GitHub.</strong>`;

    conflictActions.innerHTML = `
      <button id="lc-overwrite-btn" class="lc-btn lc-btn-secondary" style="color: #dc2626; border-color: #fca5a5;">Replace Existing</button>
      <button id="lc-new-name-btn" class="lc-btn lc-btn-primary">Save as New File</button>
      <button id="lc-cancel-conflict-btn" class="lc-btn lc-btn-secondary">Cancel</button>
    `;

    conflictBox.style.display = 'block';

    const overwriteBtn = conflictActions.querySelector('#lc-overwrite-btn') as HTMLButtonElement;
    const newNameBtn = conflictActions.querySelector('#lc-new-name-btn') as HTMLButtonElement;
    const cancelConflictBtn = conflictActions.querySelector('#lc-cancel-conflict-btn') as HTMLButtonElement;

    overwriteBtn.onclick = () => {
      // Use the SHA the background just read from the branch, never a cached one.
      this.pendingOverwriteSha =
        existingSha || FilenameManager.findConflictingFile(fileName, this.dirState.files)?.sha;
      this.handleSave(false);
    };

    newNameBtn.onclick = () => {
      const altName = FilenameManager.getAlternativeFilename(fileName, this.dirState.files);
      const nameInput = this.container?.querySelector('#lc-sol-name-input') as HTMLInputElement;
      if (nameInput) {
        nameInput.value = altName.replace(/\.[^/.]+$/, '');
        this.hideConflict();
        this.pendingOverwriteSha = undefined;
        this.handleSave(false);
      }
    };

    cancelConflictBtn.onclick = () => {
      this.hideConflict();
    };
  }

  private showCodeConflict(existingFileName: string): void {
    const conflictBox = this.container?.querySelector('#lc-conflict-container') as HTMLElement;
    const conflictMsg = this.container?.querySelector('#lc-conflict-message') as HTMLElement;
    const conflictActions = this.container?.querySelector('#lc-conflict-actions') as HTMLElement;
    if (!conflictBox || !conflictMsg || !conflictActions) return;

    const safeFile = escapeHtml(existingFileName);
    conflictMsg.innerHTML = `<strong>This identical code already exists on GitHub.</strong><br>Existing solution file: <code>${safeFile}</code>`;
    conflictActions.innerHTML = `
      <button id="lc-save-anyway-btn" class="lc-btn lc-btn-primary">Save Anyway</button>
      <button id="lc-cancel-conflict-btn" class="lc-btn lc-btn-secondary">Cancel</button>
    `;

    conflictBox.style.display = 'block';

    const saveAnywayBtn = conflictActions.querySelector('#lc-save-anyway-btn') as HTMLButtonElement;
    const cancelConflictBtn = conflictActions.querySelector('#lc-cancel-conflict-btn') as HTMLButtonElement;

    saveAnywayBtn.onclick = () => {
      this.handleSave(true);
    };

    cancelConflictBtn.onclick = () => {
      this.hideConflict();
    };
  }

  private hideConflict(): void {
    const conflictBox = this.container?.querySelector('#lc-conflict-container') as HTMLElement;
    if (conflictBox) {
      conflictBox.style.display = 'none';
    }
  }

  private showError(msg: string): void {
    const statusBox = this.container?.querySelector('#lc-status-container') as HTMLElement;
    if (!statusBox) return;

    statusBox.style.display = 'block';
    statusBox.style.color = '#b91c1c';
    statusBox.style.background = '#fef2f2';
    statusBox.style.border = '1px solid #fecaca';
    statusBox.style.padding = '10px 12px';
    statusBox.style.borderRadius = '6px';
    statusBox.textContent = `Sync Failed: ${msg}`;
  }

  close(): void {
    this.destroy();
    this.callbacks.onClose();
  }

  destroy(): void {
    this.host?.remove();
    this.host = null;
    this.container = null;
  }

  /**
   * Mounts the overlay inside a closed Shadow DOM so LeetCode's CSS cannot restyle it
   * and page scripts cannot reach into it via document queries.
   */
  private mount(overlay: HTMLElement): void {
    const host = document.createElement('div');
    host.id = 'leet-vault-modal-host';
    const root = host.attachShadow({ mode: 'closed' });
    root.appendChild(overlay);
    document.body.appendChild(host);
    this.host = host;
    this.container = overlay;
  }

  /**
   * Non-blocking toast in the top-right corner (also Shadow-DOM isolated).
   */
  static showToastNotification(message: string, kind: 'success' | 'warning' | 'error' = 'success'): void {
    if (typeof document === 'undefined') return;

    document.getElementById('leet-vault-toast-host')?.remove();

    const colors = {
      success: { border: '#86efac', accent: '#22c55e', iconBg: '#dcfce7', icon: '#16a34a', symbol: '✓', title: 'Leet-Vault' },
      warning: { border: '#fde68a', accent: '#f59e0b', iconBg: '#fef3c7', icon: '#b45309', symbol: '!', title: 'Leet-Vault' },
      error: { border: '#fecaca', accent: '#ef4444', iconBg: '#fee2e2', icon: '#b91c1c', symbol: '✕', title: 'Leet-Vault' },
    }[kind];

    const host = document.createElement('div');
    host.id = 'leet-vault-toast-host';
    const root = host.attachShadow({ mode: 'closed' });

    const toast = document.createElement('div');
    toast.setAttribute(
      'style',
      `
      position: fixed;
      top: 24px;
      right: 24px;
      z-index: 2147483647;
      background: #ffffff;
      border: 1px solid ${colors.border};
      border-left: 5px solid ${colors.accent};
      border-radius: 8px;
      padding: 12px 18px;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.15), 0 8px 10px -6px rgba(0, 0, 0, 0.1);
      display: flex;
      align-items: center;
      gap: 12px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      pointer-events: none;
      max-width: 360px;
      transition: opacity 0.3s ease, transform 0.3s ease;
    `
    );

    const icon = document.createElement('div');
    icon.setAttribute(
      'style',
      `width: 28px; height: 28px; border-radius: 50%; background: ${colors.iconBg}; color: ${colors.icon}; display: flex; align-items: center; justify-content: center; font-size: 16px; font-weight: bold; flex-shrink: 0;`
    );
    icon.textContent = colors.symbol;

    const body = document.createElement('div');
    const title = document.createElement('div');
    title.setAttribute('style', 'font-size: 13px; font-weight: 600; color: #0f172a;');
    title.textContent = colors.title;
    const text = document.createElement('div');
    text.setAttribute('style', 'font-size: 12px; color: #475569; word-break: break-word;');
    text.textContent = message;
    body.append(title, text);

    toast.append(icon, body);
    root.appendChild(toast);
    document.body.appendChild(host);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(-10px)';
      setTimeout(() => host.remove(), 350);
    }, kind === 'success' ? 2500 : 6000);
  }
}
