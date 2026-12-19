import { resolve as resolvePath } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import * as messages from "./messages.mjs";
import { changed, close, closeThreads, create, finish, isFolder, launch, title } from "./sessions.mjs";
import { readActivity, update } from "./state.mjs";

const RESOLVE_WAIT = 20;

// `by` is "agent" or "user".
export async function start(stateDir, coordinator, { title: wanted, instruction, folder = ".", attach, model, thinking }, by, io) {
  if (coordinator.kind !== "coordinator") throw new Error("Threads are started under a coordinator");
  const named = wanted === undefined ? { title: "New thread", titleSource: "placeholder" } : { title: title(wanted), titleSource: by };
  const first = instruction === undefined ? undefined : messages.draft(stateDir, coordinator, instruction, attach);
  const path = resolvePath(coordinator.folder, folder), own = readActivity(stateDir, coordinator.id);
  if (!isFolder(path)) throw new Error(`Folder not found: ${path}`);
  const record = create(stateDir, { kind: "thread", project: coordinator.id, ...named, folder: path, model: model ?? own.model, thinking: thinking ?? own.thinking });
  if (first) messages.save(stateDir, coordinator, record, first);
  return changed(stateDir, record.id, io, await launch(stateDir, record.id, io));
}

export async function stop(stateDir, record, io) {
  await close(stateDir, record, { state: "closed", quiet: true }, io);
  return changed(stateDir, record.id, io);
}

// A thread usually reports just before its turn ends; give that turn a moment to finish.
export async function resolve(stateDir, record, by, io) {
  for (let second = 0; !await finish(stateDir, record.id, by, io); second++) {
    if (second === RESOLVE_WAIT) throw new Error("This thread is still working or has unread mail; check it before resolving it");
    await (io.delay ?? delay)(1000);
  }
  if (record.kind === "coordinator") await closeThreads(stateDir, record.id, io);
  return changed(stateDir, record.id, io);
}

export async function unresolve(stateDir, record, io) {
  await update(stateDir, record.id, () => ({ resolved: false }), io);
  return changed(stateDir, record.id, io);
}
