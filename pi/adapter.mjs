import { existsSync, rmSync } from "node:fs";

// A conversation is { id, file }: pi's session id and session file.

export const variables = ["PATH", "PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR"];

export const start = ({ model, thinking }) => ["pi", ...(model ? ["--model", model] : []), ...(thinking ? ["--thinking", thinking] : [])];

// pi writes the session file with the first prompt or answer; before that there is nothing to continue.
export const resume = ({ file }) => existsSync(file) ? ["pi", "--session", file] : undefined;

// Its subagents' conversations are in a folder next to it.
export function remove({ file }) {
  rmSync(file, { force: true });
  rmSync(file.replace(/\.jsonl$/, ""), { recursive: true, force: true });
}
