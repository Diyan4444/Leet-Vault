export interface GitHubFileCommitResponse {
  content: {
    name: string;
    path: string;
    sha: string;
    size: number;
    url: string;
    html_url: string;
    download_url: string;
  };
  commit: {
    sha: string;
    message: string;
    html_url: string;
  };
}

export interface GitHubContentItem {
  type: 'file' | 'dir';
  name: string;
  path: string;
  sha: string;
  size: number;
  url: string;
  html_url: string;
  download_url: string | null;
  content?: string;
  encoding?: string;
}

export interface GitHubRepoItem {
  id: number;
  name: string;
  full_name: string;
  owner: {
    login: string;
    avatar_url: string;
  };
  private: boolean;
  default_branch: string;
  description: string | null;
  html_url: string;
  permissions?: {
    admin?: boolean;
    maintain?: boolean;
    push?: boolean;
    triage?: boolean;
    pull?: boolean;
  };
}

export interface GitHubBranchItem {
  name: string;
  commit: {
    sha: string;
    url: string;
  };
  protected: boolean;
}

export interface GitHubApiErrorPayload {
  message: string;
  documentation_url?: string;
  errors?: Array<{
    resource: string;
    field: string;
    code: string;
    message?: string;
  }>;
}

export class GitHubApiError extends Error {
  public status: number;
  public details?: GitHubApiErrorPayload;
  public rateLimited: boolean;

  constructor(status: number, message: string, details?: GitHubApiErrorPayload, rateLimited = false) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.details = details;
    this.rateLimited = rateLimited;
  }

  /** Network failures (status 0), rate limits and 5xx responses are worth retrying later. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500 || this.rateLimited;
  }

  /** Authentication/permission failures (excluding rate limiting). */
  get isAuthError(): boolean {
    return (this.status === 401 || this.status === 403) && !this.rateLimited;
  }
}

export interface GitRefResponse {
  ref: string;
  object: { sha: string; type: string };
}

export interface GitCommitResponse {
  sha: string;
  tree: { sha: string };
  html_url?: string;
}

export interface GitTreeResponse {
  sha: string;
}
