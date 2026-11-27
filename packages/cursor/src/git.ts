/** Small git helpers. The runner is injectable so tests can stub git. */
import { execFile } from "node:child_process";

export type GitRunner = (
  args: string[],
  cwd: string,
) => Promise<{ stdout: string; stderr: string }>;

export function defaultGitRunner(args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd }, (error, stdout, stderr) => {
      if (error) {
        const failure = new Error(`git ${args.join(" ")} failed: ${stderr.trim() || error.message}`);
        reject(failure);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

/** Best-effort: remote URL of `origin`, normalized (ssh -> https) for the Cursor API. */
export async function getRepoUrl(cwd: string, run: GitRunner = defaultGitRunner): Promise<string | undefined> {
  try {
    const { stdout } = await run(["remote", "get-url", "origin"], cwd);
    return normalizeRemoteUrl(stdout.trim());
  } catch {
    return undefined;
  }
}

export function normalizeRemoteUrl(url: string): string {
  const cleaned = url.replace(/\.git$/, "");
  const scp = cleaned.match(/^git@([^:]+):(.+)$/);
  if (scp) return `https://${scp[1]}/${scp[2]}`;
  return cleaned;
}

export async function getBranch(cwd: string, run: GitRunner = defaultGitRunner): Promise<string | undefined> {
  try {
    const { stdout } = await run(["branch", "--show-current"], cwd);
    const branch = stdout.trim();
    return branch || undefined;
  } catch {
    return undefined;
  }
}

/** True when the worktree has staged or unstaged changes. */
export async function isDirty(cwd: string, run: GitRunner = defaultGitRunner): Promise<boolean> {
  try {
    const { stdout } = await run(["status", "--porcelain"], cwd);
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}
