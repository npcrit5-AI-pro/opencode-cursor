/**
 * `cursor pull`: fetch the branch a remote cloud agent produced and apply
 * it to the local working directory.
 *
 * Refuses to touch uncommitted work unless `force` is set. Local-mode
 * agents need no pull — they already edit the working directory.
 */
import { defaultGitRunner, isDirty, type GitRunner } from "./git.js";
import type { AgentRecord } from "./store.js";

export type PullStrategy = "merge" | "checkout";

export interface PullInput {
  cwd: string;
  branch: string;
  /** Remote name to fetch from (default "origin"). */
  remote?: string;
  strategy?: PullStrategy;
  force?: boolean;
  run?: GitRunner;
}

export interface PullResult {
  branch: string;
  strategy: PullStrategy;
  merged: boolean;
}

export function branchForRecord(record: AgentRecord): string | undefined {
  return record.branch;
}

/** Pulls a remote agent's branch into its launch directory. */
export async function pullRemoteRecord(
  record: AgentRecord,
  options?: { strategy?: "merge" | "checkout"; force?: boolean; remote?: string },
): Promise<string> {
  if (record.mode === "local")
    return `Agent ${record.id} is local; its edits are already in ${record.path}. Nothing to pull.`;
  const branch = branchForRecord(record);
  if (!branch) throw new Error(`Agent ${record.id} has not pushed a branch yet; check status first.`);
  const result = await pullAgentBranch({
    cwd: record.path,
    branch,
    strategy: options?.strategy ?? "merge",
    force: options?.force,
    remote: options?.remote,
  });
  return result.strategy === "checkout"
    ? `Checked out ${result.branch} in ${record.path}.`
    : `Merged ${record.path} with ${result.branch}.`;
}

export async function pullAgentBranch(input: PullInput): Promise<PullResult> {
  const run = input.run ?? defaultGitRunner;
  const remote = input.remote ?? "origin";
  const strategy = input.strategy ?? "merge";
  if (!input.branch) throw new Error("No branch to pull: the agent has not pushed one yet");

  const dirty = await isDirty(input.cwd, run);
  if (dirty && !input.force) {
    throw new Error(
      "Working directory has uncommitted changes; refusing to pull. Commit or stash first, or re-run with --force.",
    );
  }

  await run(["fetch", remote, input.branch], input.cwd);
  if (strategy === "checkout") {
    await run(["checkout", input.branch], input.cwd);
  } else {
    await run(["merge", "--no-edit", `${remote}/${input.branch}`], input.cwd);
  }
  return { branch: input.branch, strategy, merged: strategy === "merge" };
}
