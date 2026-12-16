import { rmSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJson } from "./state.mjs";

const folder = (stateDir, project) => join(stateDir, "logs", project);

export function record(stateDir, project, entry) {
  writeJson(join(folder(stateDir, project), `${entry.id}.json`), entry);
  return entry;
}

export const read = (stateDir, project, id) => /^message-[0-9a-f]{8}$/.test(id) ? readJson(join(folder(stateDir, project), `${id}.json`)) : undefined;

export const discard = (stateDir, project) => rmSync(folder(stateDir, project), { recursive: true, force: true });
