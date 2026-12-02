/** Minimal GitHub REST shapes Ira reads (only fields actually used). */

export interface GitHubUserRef {
  login?: string;
  type?: string;
  name?: string | null;
}

export interface GitHubPullDetail {
  number: number;
  title: string;
  state: string;
  merged?: boolean;
  merged_at?: string | null;
  merged_by?: GitHubUserRef | null;
  draft: boolean;
  html_url: string;
  body?: string | null;
  created_at?: string;
  updated_at?: string;
  additions?: number;
  deletions?: number;
  changed_files?: number;
  comments?: number;
  review_comments?: number;
  mergeable?: boolean | null;
  mergeable_state?: string;
  head?: { sha?: string; ref?: string };
  base?: { ref?: string };
  user?: GitHubUserRef;
  labels?: Array<{ name?: string }>;
  requested_reviewers?: Array<{ login: string; type?: string; name?: string | null }>;
}

export interface GitHubReviewItem {
  id: number;
  state: string;
  body?: string | null;
  submitted_at?: string;
  user?: GitHubUserRef;
}

export interface GitHubCheckRunItem {
  name?: string;
  status: string;
  conclusion: string | null;
}

export interface GitHubCommitStatus {
  state?: string;
  statuses?: Array<{ context?: string; state?: string; description?: string | null }>;
}

export interface GitHubSearchIssue {
  number: number;
  title: string;
  html_url?: string;
  state?: string;
  repository_url: string;
  user?: GitHubUserRef;
  draft?: boolean;
  updated_at?: string;
  pull_request?: unknown;
  labels?: Array<{ name?: string }>;
}

export interface GitHubRepo {
  name: string;
  full_name: string;
  private?: boolean;
  archived?: boolean;
  pushed_at?: string;
}

export interface GitHubFileChange {
  filename: string;
  status?: string;
  additions?: number;
  deletions?: number;
}

export interface GitHubComment {
  user?: GitHubUserRef;
  body?: string | null;
  created_at?: string;
}

export interface GitHubCommit {
  sha: string;
  html_url?: string;
  commit?: { message?: string; author?: { name?: string; date?: string } };
  author?: GitHubUserRef | null;
}

export interface GitHubWorkflowRun {
  name?: string;
  status?: string;
  conclusion?: string | null;
  head_branch?: string;
  html_url?: string;
  created_at?: string;
}
