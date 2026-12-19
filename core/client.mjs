import { homedir } from "node:os";
import { setImmediate } from "node:timers/promises";
import * as log from "./log.mjs";
import * as mailbox from "./mailbox.mjs";
import { fromClient } from "./send.mjs";
import * as sessions from "./sessions.mjs";
import { readRecord, removeNews, session, stateDirectory, update } from "./state.mjs";
import * as terminals from "../herdr/terminals.mjs";
import * as threads from "./threads.mjs";

export const list = (options = {}, io) => sessions.list(stateDirectory(options.stateDir), io);

function checkOptions(options, keys) {
  for (const key of Object.keys(options)) {
    if (key !== "stateDir" && !keys.includes(key)) throw new Error(`Unknown option: ${key}`);
  }
}

export async function send(options, io) {
  checkOptions(options, ["client", "to", "userText", "text"]);
  return fromClient(stateDirectory(options.stateDir), options, io);
}

export async function receive(options) {
  checkOptions(options, ["client", "signal"]);
  const stateDir = stateDirectory(options.stateDir), owner = mailbox.address(options.client), { signal } = options;
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError("signal must be an AbortSignal");
  return mailbox.take(stateDir, owner, signal);
}

export async function listen(options, handler) {
  if (typeof handler !== "function") throw new TypeError("listen needs a message handler");
  for (;;) {
    await handler(await receive(options));
    // Let cancellation run even when the handler is synchronous and the mailbox stays full.
    await setImmediate();
  }
}

export async function open(options, io) {
  const stateDir = stateDirectory(options.stateDir), record = session(stateDir, options.id);
  const launched = await sessions.launch(stateDir, record.id, io, options.space);
  return sessions.changed(stateDir, record.id, io, launched);
}

export async function close(options, io) {
  const stateDir = stateDirectory(options.stateDir), record = session(stateDir, options.id);
  await sessions.close(stateDir, record, sessions.closing(record), io);
  return sessions.changed(stateDir, record.id, io);
}

export async function shown(options, io) {
  const stateDir = stateDirectory(options.stateDir), { id } = session(stateDir, options.id);
  if (typeof options.shown !== "boolean") throw new Error("shown must be true or false");
  await sessions.shown(stateDir, id, sessions.title(options.from), options.shown, io);
  return sessions.changed(stateDir, id, io);
}

export async function seen(options) {
  const stateDir = stateDirectory(options.stateDir);
  removeNews(stateDir, session(stateDir, options.id).id);
  return {};
}

export async function rename(options, io) {
  const stateDir = stateDirectory(options.stateDir);
  return sessions.rename(stateDir, session(stateDir, options.id), options.title, "user", io);
}

export async function order(options, io) {
  const stateDir = stateDirectory(options.stateDir), record = session(stateDir, options.id);
  if (!Number.isFinite(options.rank)) throw new Error("rank must be a number");
  await update(stateDir, record.id, () => ({ rank: options.rank }), io);
  return sessions.changed(stateDir, record.id, io);
}

async function remove(options, io) {
  const stateDir = stateDirectory(options.stateDir), record = session(stateDir, options.id);
  const drop = async target => {
    await sessions.stop(stateDir, target.id, { state: "deleted" }, io);
    await terminals.vacate(io, await terminals.of(io, target.id), target.id);
    const remaining = readRecord(stateDir, target.id);
    if (remaining?.conversation) io.adapter.remove(remaining.conversation);
    sessions.discard(stateDir, target.id);
    return target.id;
  };
  // The coordinator goes first, so the end of its threads does not wake it.
  if (record.kind === "coordinator") await sessions.stop(stateDir, record.id, { state: "deleted" }, io);
  const deleted = [...await Promise.all(sessions.threads(stateDir, record.id).map(drop)), await drop(record)];
  if (record.kind === "coordinator") log.discard(stateDir, record.id);
  if (record.kind === "thread") await sessions.touch(record.project, io);
  return { deleted };
}
export { remove as delete };

// herdr makes the space when there is none with that id.
export async function createProject(options, io) {
  const stateDir = stateDirectory(options.stateDir), { title } = options, folder = options.folder.replace(/^~(?=\/|$)/, homedir());
  if (!sessions.isFolder(folder)) throw new Error(`Folder not found: ${folder}`);
  const { id } = sessions.create(stateDir, { kind: "coordinator", title: sessions.title(title), titleSource: "user", folder });
  return sessions.changed(stateDir, id, io, await sessions.launch(stateDir, id, io, `space-${id}`));
}

export async function createThread(options, io) {
  const stateDir = stateDirectory(options.stateDir);
  return threads.start(stateDir, session(stateDir, options.id), { title: options.title, folder: options.folder }, "user", io);
}

export async function resolve(options, io) {
  const stateDir = stateDirectory(options.stateDir);
  return threads.resolve(stateDir, session(stateDir, options.id), "user", io);
}

export async function unresolve(options, io) {
  const stateDir = stateDirectory(options.stateDir);
  return threads.unresolve(stateDir, session(stateDir, options.id), io);
}
