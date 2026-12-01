import { CheckResult, SubmittedEvent } from './leetcode-api';

export interface AcceptedSubmission {
  submissionId: string;
  slug: string;
  lang: string;
  code: string;
  result: CheckResult;
}

export interface SubmissionTrackerDeps {
  onAccepted: (submission: AcceptedSubmission) => void;
  /** Called when the judge finishes with anything other than Accepted. */
  onRejected?: (submissionId: string, statusMsg: string) => void;
  /** Fallback: poll LeetCode's check endpoint ourselves if the bridge never reports a verdict. */
  fetchCheck?: (submissionId: string) => Promise<CheckResult | null>;
  /** Fallback: fetch the submitted code if the submit request body could not be read. */
  fetchCode?: (submissionId: string) => Promise<string | null>;
  /** Wait this long for the bridge's verdict before polling ourselves. */
  pollDelayMs?: number;
  pollIntervalMs?: number;
  /** Give up waiting for a verdict after this long. */
  timeoutMs?: number;
}

interface Pending {
  event: SubmittedEvent;
  startedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  settled: boolean;
}

function isSubmittedEvent(v: any): v is SubmittedEvent {
  return (
    !!v &&
    typeof v.submissionId === 'string' &&
    /^\d+$/.test(v.submissionId) &&
    typeof v.slug === 'string' &&
    typeof v.lang === 'string' &&
    (v.code === null || typeof v.code === 'string')
  );
}

function isCheckResult(v: any): v is CheckResult {
  return (
    !!v &&
    typeof v.submissionId === 'string' &&
    typeof v.finished === 'boolean' &&
    typeof v.accepted === 'boolean' &&
    typeof v.statusMsg === 'string'
  );
}

/**
 * Correlates LeetCode submit requests with judge verdicts by submission ID.
 * Only submissions that THIS page submitted are tracked, so old results,
 * "Run" (interpret) results and other tabs can never trigger a save.
 */
export class SubmissionTracker {
  private pending = new Map<string, Pending>();
  private completed = new Set<string>();
  private readonly deps: Required<Omit<SubmissionTrackerDeps, 'onRejected' | 'fetchCheck' | 'fetchCode'>> &
    SubmissionTrackerDeps;

  constructor(deps: SubmissionTrackerDeps) {
    this.deps = {
      pollDelayMs: 4000,
      pollIntervalMs: 1500,
      timeoutMs: 60000,
      ...deps,
    };
  }

  handleSubmitted(raw: unknown): void {
    if (!isSubmittedEvent(raw)) return;
    const event = raw;
    if (this.pending.has(event.submissionId) || this.completed.has(event.submissionId)) return;

    const entry: Pending = { event, startedAt: Date.now(), timer: null, settled: false };
    this.pending.set(event.submissionId, entry);

    if (this.deps.fetchCheck) {
      entry.timer = setTimeout(() => this.poll(event.submissionId), this.deps.pollDelayMs);
    } else {
      entry.timer = setTimeout(() => this.drop(event.submissionId), this.deps.timeoutMs);
    }
  }

  handleResult(raw: unknown): void {
    if (!isCheckResult(raw) || !raw.finished) return;
    void this.settle(raw);
  }

  /** Number of submissions still awaiting a verdict (for tests/diagnostics). */
  get pendingCount(): number {
    return this.pending.size;
  }

  dispose(): void {
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.pending.clear();
  }

  private drop(id: string): void {
    const entry = this.pending.get(id);
    if (entry?.timer) clearTimeout(entry.timer);
    this.pending.delete(id);
  }

  private async poll(id: string): Promise<void> {
    const entry = this.pending.get(id);
    if (!entry || entry.settled || !this.deps.fetchCheck) return;

    if (Date.now() - entry.startedAt > this.deps.timeoutMs) {
      this.drop(id);
      return;
    }

    let result: CheckResult | null = null;
    try {
      result = await this.deps.fetchCheck(id);
    } catch {
      result = null;
    }

    if (result && result.finished) {
      await this.settle(result);
      return;
    }

    const still = this.pending.get(id);
    if (still && !still.settled) {
      still.timer = setTimeout(() => this.poll(id), this.deps.pollIntervalMs);
    }
  }

  private async settle(result: CheckResult): Promise<void> {
    const entry = this.pending.get(result.submissionId);
    if (!entry || entry.settled) return; // unknown (not submitted here) or already handled
    entry.settled = true;
    if (entry.timer) clearTimeout(entry.timer);
    this.pending.delete(result.submissionId);
    this.completed.add(result.submissionId);

    if (!result.accepted) {
      this.deps.onRejected?.(result.submissionId, result.statusMsg);
      return;
    }

    let code = entry.event.code;
    if ((!code || !code.length) && this.deps.fetchCode) {
      try {
        code = await this.deps.fetchCode(result.submissionId);
      } catch {
        code = null;
      }
    }
    if (!code) {
      this.deps.onRejected?.(result.submissionId, 'Could not read the submitted code');
      return;
    }

    this.deps.onAccepted({
      submissionId: result.submissionId,
      slug: entry.event.slug,
      lang: entry.event.lang || result.lang || '',
      code,
      result,
    });
  }
}
