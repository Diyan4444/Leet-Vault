import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  parseSubmitExchange,
  parseCheckResponse,
  parseCheckPayload,
  isSubmitUrl,
  isCheckUrl,
  formatPercentile,
} from '../src/leetcode/leetcode-api';
import { SubmissionTracker, AcceptedSubmission } from '../src/leetcode/submission-tracker';
import { extractProblemFromPage, extractProblemSlug } from '../src/leetcode/leetcode-client';

const CODE = `#include <vector>
using namespace std;

class Solution {
public:
\tvector<int> sortArray(vector<int>& nums) {
        sort(nums.begin(), nums.end());

        return nums;
    }
};
`;

const submitBody = JSON.stringify({ lang: 'cpp', question_id: '1023', typed_code: CODE });
const accepted = {
  state: 'SUCCESS',
  status_code: 10,
  status_msg: 'Accepted',
  status_runtime: '43 ms',
  status_memory: '68.1 MB',
  runtime_percentile: 91.234,
  memory_percentile: 40,
  lang: 'cpp',
  finished: true,
};

describe('LeetCode traffic parsing', () => {
  it('recognizes submit and check URLs only', () => {
    expect(isSubmitUrl('https://leetcode.com/problems/sort-an-array/submit/')).toBe(true);
    expect(isSubmitUrl('/problems/sort-an-array/submit/')).toBe(true);
    expect(isSubmitUrl('/problems/sort-an-array/interpret_solution/')).toBe(false);
    expect(isCheckUrl('/submissions/detail/123/check/')).toBe(true);
    expect(isCheckUrl('/submissions/detail/runcode_1700_abc/check/')).toBe(false);
  });

  it('extracts the exact submitted code, language and submission id', () => {
    const ev = parseSubmitExchange('/problems/sort-an-array/submit/', 'POST', submitBody, '{"submission_id": 987654}');
    expect(ev).toEqual({ submissionId: '987654', slug: 'sort-an-array', lang: 'cpp', code: CODE });
  });

  it('ignores non-POST, failed or malformed submit exchanges', () => {
    expect(parseSubmitExchange('/problems/x/submit/', 'GET', submitBody, '{"submission_id":1}')).toBeNull();
    expect(parseSubmitExchange('/problems/x/submit/', 'POST', submitBody, '{"error":"rate limited"}')).toBeNull();
    expect(parseSubmitExchange('/problems/x/submit/', 'POST', submitBody, 'not json')).toBeNull();
    const noBody = parseSubmitExchange('/problems/x/submit/', 'POST', null, '{"submission_id":5}');
    expect(noBody?.code).toBeNull();
  });

  it('parses verdicts from the judge', () => {
    const r = parseCheckResponse('/submissions/detail/987654/check/', JSON.stringify(accepted))!;
    expect(r).toMatchObject({ submissionId: '987654', finished: true, accepted: true, runtime: '43 ms', memory: '68.1 MB' });
    expect(formatPercentile(r.runtimePercentile)).toBe('91.23%');

    const pending = parseCheckPayload('1', { state: 'PENDING' })!;
    expect(pending.finished).toBe(false);

    const wrong = parseCheckPayload('1', { state: 'SUCCESS', status_code: 11, status_msg: 'Wrong Answer' })!;
    expect(wrong).toMatchObject({ finished: true, accepted: false, statusMsg: 'Wrong Answer' });
  });
});

describe('SubmissionTracker', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const submitted = (id = '1', code: string | null = CODE) => ({ submissionId: id, slug: 'sort-an-array', lang: 'cpp', code });
  const verdict = (id = '1', ok = true) => parseCheckPayload(id, ok ? accepted : { state: 'SUCCESS', status_code: 11, status_msg: 'Wrong Answer' });

  it('reports an accepted submission exactly once with the submitted code', async () => {
    const onAccepted = vi.fn();
    const t = new SubmissionTracker({ onAccepted });
    t.handleSubmitted(submitted());
    t.handleResult(verdict());
    t.handleResult(verdict());
    await vi.runAllTimersAsync();
    expect(onAccepted).toHaveBeenCalledTimes(1);
    const sub: AcceptedSubmission = onAccepted.mock.calls[0][0];
    expect(sub.code).toBe(CODE);
    expect(sub.lang).toBe('cpp');
    expect(sub.result.runtime).toBe('43 ms');
  });

  it('ignores verdicts for submissions this page did not make (old results, Run, other tabs)', async () => {
    const onAccepted = vi.fn();
    const t = new SubmissionTracker({ onAccepted });
    t.handleResult(verdict('999'));
    await vi.runAllTimersAsync();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it('does not trigger on non-accepted verdicts', async () => {
    const onAccepted = vi.fn();
    const onRejected = vi.fn();
    const t = new SubmissionTracker({ onAccepted, onRejected });
    t.handleSubmitted(submitted());
    t.handleResult(verdict('1', false));
    await vi.runAllTimersAsync();
    expect(onAccepted).not.toHaveBeenCalled();
    expect(onRejected).toHaveBeenCalledWith('1', 'Wrong Answer');
  });

  it('handles consecutive submissions independently', async () => {
    const onAccepted = vi.fn();
    const t = new SubmissionTracker({ onAccepted });
    t.handleSubmitted(submitted('1', 'wrong'));
    t.handleSubmitted(submitted('2', 'right'));
    t.handleResult(verdict('1', false));
    t.handleResult(verdict('2', true));
    await vi.runAllTimersAsync();
    expect(onAccepted).toHaveBeenCalledTimes(1);
    expect(onAccepted.mock.calls[0][0].code).toBe('right');
  });

  it('rejects malformed bridge payloads', async () => {
    const onAccepted = vi.fn();
    const t = new SubmissionTracker({ onAccepted });
    t.handleSubmitted({ submissionId: '../x', slug: 's', lang: 'cpp', code: 'c' });
    t.handleSubmitted({ submissionId: 1, slug: 's' });
    t.handleResult({ submissionId: '1', accepted: 'yes' });
    expect(t.pendingCount).toBe(0);
    await vi.runAllTimersAsync();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it('polls the check endpoint itself if the bridge never reports a verdict', async () => {
    const onAccepted = vi.fn();
    const fetchCheck = vi
      .fn()
      .mockResolvedValueOnce(parseCheckPayload('1', { state: 'STARTED' }))
      .mockResolvedValueOnce(verdict('1'));
    const t = new SubmissionTracker({ onAccepted, fetchCheck, pollDelayMs: 100, pollIntervalMs: 100 });
    t.handleSubmitted(submitted());
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchCheck).toHaveBeenCalledTimes(2);
    expect(onAccepted).toHaveBeenCalledTimes(1);
  });

  it('fetches the code by submission id when the request body was unreadable', async () => {
    const onAccepted = vi.fn();
    const fetchCode = vi.fn().mockResolvedValue('fetched code');
    const t = new SubmissionTracker({ onAccepted, fetchCode });
    t.handleSubmitted(submitted('1', null));
    t.handleResult(verdict('1'));
    await vi.runAllTimersAsync();
    expect(fetchCode).toHaveBeenCalledWith('1');
    expect(onAccepted.mock.calls[0][0].code).toBe('fetched code');
  });

  it('gives up silently after the timeout', async () => {
    const onAccepted = vi.fn();
    const t = new SubmissionTracker({ onAccepted, timeoutMs: 1000 });
    t.handleSubmitted(submitted());
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.pendingCount).toBe(0);
    t.handleResult(verdict('1'));
    await vi.runAllTimersAsync();
    expect(onAccepted).not.toHaveBeenCalled();
  });
});

describe('Problem metadata fallback', () => {
  const fakeDoc = (html: Record<string, string | null>) =>
    ({
      getElementById: (id: string) => (html[id] ? { textContent: html[id] } : null),
      querySelector: (sel: string) => (html[sel] ? { textContent: html[sel] } : null),
    }) as unknown as Document;

  it('reads the slug from the path', () => {
    expect(extractProblemSlug('/problems/two-sum/description/')).toBe('two-sum');
    expect(extractProblemSlug('/contest/weekly/')).toBeNull();
  });

  it('uses Next.js state, then the numbered title, and never guesses', () => {
    const next = JSON.stringify({
      props: { pageProps: { dehydratedState: { queries: [{ state: { data: { question: { questionFrontendId: '1', title: 'Two Sum', titleSlug: 'two-sum', difficulty: 'Easy' } } } }] } } },
    });
    expect(extractProblemFromPage('two-sum', fakeDoc({ __NEXT_DATA__: next }))).toMatchObject({ id: '1', title: 'Two Sum', difficulty: 'Easy' });
    expect(extractProblemFromPage('two-sum', fakeDoc({ 'a[href^="/problems/two-sum"]': '1. Two Sum' }))).toMatchObject({ id: '1', title: 'Two Sum' });
    expect(extractProblemFromPage('two-sum', fakeDoc({ 'a[href^="/problems/two-sum"]': 'Two Sum #42' }))).toBeNull();
  });
});
