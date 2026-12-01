/**
 * Pure parsers for LeetCode's own submission traffic. These read the exact data
 * LeetCode's judge returns instead of scraping the page, so a UI redesign cannot
 * produce a false "Accepted" or upload the wrong code.
 *
 *   POST /problems/{slug}/submit/                -> request  { lang, question_id, typed_code }
 *                                                   response { submission_id }
 *   GET  /submissions/detail/{id}/check/         -> response { state, status_code, status_msg,
 *                                                              status_runtime, status_memory, ... }
 */

export interface SubmittedEvent {
  submissionId: string;
  slug: string;
  lang: string;
  /** Exact code LeetCode received. Null only if the request body could not be read. */
  code: string | null;
}

export interface CheckResult {
  submissionId: string;
  /** True once the judge has a terminal verdict. */
  finished: boolean;
  accepted: boolean;
  statusMsg: string;
  lang?: string;
  runtime?: string;
  memory?: string;
  runtimePercentile?: number;
  memoryPercentile?: number;
}

const SUBMIT_PATH = /^\/problems\/([^/]+)\/submit\/?$/;
const CHECK_PATH = /^\/submissions\/detail\/(\d+)\/check\/?$/;
const ACCEPTED_STATUS_CODE = 10;

function toPathname(url: string): string | null {
  try {
    return new URL(url, 'https://leetcode.com').pathname;
  } catch {
    return null;
  }
}

function safeJson(text: string | null | undefined): any {
  if (!text || typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function isSubmitUrl(url: string): boolean {
  const path = toPathname(url);
  return !!path && SUBMIT_PATH.test(path);
}

export function isCheckUrl(url: string): boolean {
  const path = toPathname(url);
  return !!path && CHECK_PATH.test(path);
}

/** Parses a completed POST /problems/{slug}/submit/ exchange. */
export function parseSubmitExchange(
  url: string,
  method: string,
  requestBody: string | null,
  responseBody: string | null
): SubmittedEvent | null {
  if ((method || '').toUpperCase() !== 'POST') return null;
  const path = toPathname(url);
  const match = path ? SUBMIT_PATH.exec(path) : null;
  if (!match) return null;

  const response = safeJson(responseBody);
  const rawId = response?.submission_id;
  if (rawId === undefined || rawId === null || !/^\d+$/.test(String(rawId))) return null;

  const request = safeJson(requestBody);
  const code = typeof request?.typed_code === 'string' ? request.typed_code : null;
  const lang = typeof request?.lang === 'string' ? request.lang : '';

  return {
    submissionId: String(rawId),
    slug: decodeURIComponent(match[1]),
    lang,
    code,
  };
}

/** Parses a GET /submissions/detail/{id}/check/ response body. */
export function parseCheckResponse(url: string, responseBody: string | null): CheckResult | null {
  const path = toPathname(url);
  const match = path ? CHECK_PATH.exec(path) : null;
  if (!match) return null;
  return parseCheckPayload(match[1], safeJson(responseBody));
}

export function parseCheckPayload(submissionId: string, data: any): CheckResult | null {
  if (!data || typeof data !== 'object') return null;

  const finished = data.state === 'SUCCESS' || data.finished === true;
  const statusMsg = typeof data.status_msg === 'string' ? data.status_msg : '';
  const accepted = finished && (data.status_code === ACCEPTED_STATUS_CODE || statusMsg === 'Accepted');

  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

  return {
    submissionId: String(submissionId),
    finished,
    accepted,
    statusMsg,
    lang: str(data.lang),
    runtime: str(data.status_runtime),
    memory: str(data.status_memory),
    runtimePercentile: num(data.runtime_percentile),
    memoryPercentile: num(data.memory_percentile),
  };
}

export function formatPercentile(value?: number): string | undefined {
  return value === undefined ? undefined : `${value.toFixed(2)}%`;
}
