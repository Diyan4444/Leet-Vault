import { LeetCodeProblem } from '../shared/types';
import { CheckResult, parseCheckPayload } from './leetcode-api';

/**
 * Same-origin LeetCode API calls made from the content script (runs on leetcode.com,
 * so the user's LeetCode session cookies apply). Used for problem metadata and as
 * fallbacks when the page bridge could not observe something.
 */

type Difficulty = LeetCodeProblem['difficulty'];

function csrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T | null> {
  try {
    const res = await fetch('/graphql/', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'x-csrftoken': csrfToken(),
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    return (json?.data as T) ?? null;
  } catch {
    return null;
  }
}

function normalizeDifficulty(value: unknown): Difficulty {
  return value === 'Easy' || value === 'Medium' || value === 'Hard' ? value : undefined;
}

export function extractProblemSlug(pathname: string): string | null {
  const match = pathname.match(/^\/problems\/([^/]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function buildProblem(slug: string, id: string, title: string, difficulty?: Difficulty, tags?: string[]): LeetCodeProblem {
  return {
    id,
    title,
    slug,
    url: `https://leetcode.com/problems/${slug}/`,
    difficulty,
    tags: tags && tags.length ? tags : undefined,
  };
}

const QUESTION_QUERY = `
  query leetVaultQuestion($titleSlug: String!) {
    question(titleSlug: $titleSlug) {
      questionFrontendId
      title
      titleSlug
      difficulty
      topicTags { name }
    }
  }`;

/**
 * Fallback when GraphQL is unavailable: Next.js embedded state, then the
 * "912. Sort an Array" title. Never guesses an ID from arbitrary page text.
 */
export function extractProblemFromPage(slug: string, doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): LeetCodeProblem | null {
  if (!doc) return null;

  try {
    const next = doc.getElementById('__NEXT_DATA__');
    if (next?.textContent) {
      const queries = JSON.parse(next.textContent)?.props?.pageProps?.dehydratedState?.queries;
      if (Array.isArray(queries)) {
        for (const q of queries) {
          const question = q?.state?.data?.question;
          if (question?.questionFrontendId && (!question.titleSlug || question.titleSlug === slug)) {
            return buildProblem(
              slug,
              String(question.questionFrontendId),
              question.title || slug,
              normalizeDifficulty(question.difficulty)
            );
          }
        }
      }
    }
  } catch {
    // fall through
  }

  const titleLink = doc.querySelector(`a[href^="/problems/${slug}"]`) || doc.querySelector('div[data-cy="question-title"]');
  const text = titleLink?.textContent?.trim() || '';
  const match = text.match(/^(\d+)\.\s*(.+)$/);
  if (match) {
    return buildProblem(slug, match[1], match[2].trim());
  }
  return null;
}

export async function fetchProblem(slug: string): Promise<LeetCodeProblem | null> {
  const data = await graphql<{
    question: {
      questionFrontendId: string;
      title: string;
      titleSlug: string;
      difficulty: string;
      topicTags?: Array<{ name: string }>;
    } | null;
  }>(QUESTION_QUERY, { titleSlug: slug });

  const q = data?.question;
  if (q && q.questionFrontendId && q.title) {
    return buildProblem(
      slug,
      String(q.questionFrontendId),
      q.title,
      normalizeDifficulty(q.difficulty),
      (q.topicTags || []).map((t) => t.name).filter(Boolean)
    );
  }
  return extractProblemFromPage(slug);
}

export async function fetchCheck(submissionId: string): Promise<CheckResult | null> {
  try {
    const res = await fetch(`/submissions/detail/${encodeURIComponent(submissionId)}/check/`, {
      credentials: 'include',
    });
    if (!res.ok) return null;
    return parseCheckPayload(submissionId, await res.json());
  } catch {
    return null;
  }
}

const SUBMISSION_CODE_QUERY = `
  query leetVaultSubmission($submissionId: Int!) {
    submissionDetails(submissionId: $submissionId) { code }
  }`;

export async function fetchSubmissionCode(submissionId: string): Promise<string | null> {
  const data = await graphql<{ submissionDetails: { code: string } | null }>(SUBMISSION_CODE_QUERY, {
    submissionId: parseInt(submissionId, 10),
  });
  const code = data?.submissionDetails?.code;
  return typeof code === 'string' && code.length > 0 ? code : null;
}
