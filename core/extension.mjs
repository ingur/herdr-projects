import * as mailbox from "./mailbox.mjs";
import * as messages from "./messages.mjs";
import { changed, closeThreads, closing, create, cutOff, died, discard, gone, holding, identity, isSpent, placeOf, prompting, rename, settle, threads, title, touch } from "./sessions.mjs";
import { locked, readActivity, readRecord, readRecords, removeNews, removeRecord, rewrite, session, stateDirectory, update, writeActivity, writeEnvironment } from "./state.mjs";
import { endings } from "./texts.mjs";
import * as terminals from "../herdr/terminals.mjs";

export { navigation } from "../herdr/app.mjs";

const observation = item => item.type === "thread" || item.copy;

async function notElsewhere(id, row, io) {
  const { labelled } = await terminals.observe(io, id);
  const other = labelled.find(live => live.address !== row.address && terminals.holds(live, id));
  if (other) throw new Error(`This session is already open in terminal ${other.address}`);
  return labelled;
}

function bind(stateDir, id, row, pid, conversation, io) {
  return locked(stateDir, id, async () => {
    const labelled = await notElsewhere(id, row, io);
    await terminals.bind(io, stateDir, id, row, pid);
    await terminals.vacate(io, labelled, id, row.address);
    const previous = readActivity(stateDir, id), before = previous.pid;
    const record = rewrite(stateDir, id, record => ({ conversation, ...placeOf(record, row) }));
    if (before && before !== pid) cutOff(stateDir, record, true);
    // One that comes back after it failed has still failed.
    writeActivity(stateDir, id, { pid, starting: undefined, turn: false, typed: undefined, running: [], since: Date.now(), ...(before === pid ? { error: undefined } : {}) });
    if (before === pid && holding(previous)) messages.notice(stateDir, record, "interrupted", endings.interrupted);
  }, io);
}

// The session stops running in this terminal. `label` says what the terminal keeps: unbind or unlabel.
async function release(stateDir, record, row, io, label) {
  const kept = await locked(stateDir, record.id, async () => {
    if (isSpent(stateDir, record, io)) {
      await terminals.unlabel(io, row);
      discard(stateDir, record.id);
      return false;
    }
    rewrite(stateDir, record.id, record => placeOf(record, row));
    await label(io, row);
    gone(stateDir, record, closing(record));
    return true;
  }, io);
  if (!kept) return;
  if (record.kind === "coordinator") await closeThreads(stateDir, record.id, io);
  await changed(stateDir, record.id, io);
}

async function told(stateDir, id, io) {
  await touch(id, io);
  return { session: identity(session(stateDir, id)) };
}

export async function enter(options, io) {
  const { terminal, pid, conversation, folder, env, replaced } = options;
  const stateDir = stateDirectory(options.stateDir), read = () => terminals.read(io, terminal), seen = await read();
  // A terminal that core is starting is read again under its session's lock, once it says all it will.
  const starting = readRecord(stateDir, terminals.session(seen));
  const row = starting ? await locked(stateDir, starting.id, read, io) : seen;
  if (!terminals.live(row)) throw new Error(`Terminal ${row.address} is not live`);
  const label = terminals.session(row), here = terminals.holds(row, label) ? readRecord(stateDir, label) : undefined;
  const reported = terminals.reported(row), mine = terminals.agentPid(row) === pid;
  if (here && reported && !mine) throw new Error(`Terminal ${row.address} already runs the session ${here.title}`);
  const started = reported ? undefined : here, kept = reported ? here : undefined;
  const same = kept && (replaced || kept.conversation?.id === conversation.id);
  const known = started ?? (same ? kept : readRecords(stateDir).records.find(record => record.conversation?.id === conversation.id));
  if (known) await notElsewhere(known.id, row, io);
  if (kept && kept.id !== known?.id) await release(stateDir, kept, row, io, terminals.unlabel);
  const record = known ?? create(stateDir, { kind: "plain", title: "New session", titleSource: "placeholder", folder });
  try {
    await bind(stateDir, record.id, row, pid, conversation, io);
  } catch (error) {
    if (!known) removeRecord(stateDir, record.id);
    throw error;
  }
  writeEnvironment(stateDir, Object.fromEntries(io.adapter.variables.filter(key => env[key] !== undefined).map(key => [key, env[key]])));
  terminals.writeControl(stateDir);
  if (kept?.id !== record.id) {
    await settle(stateDir, threads(stateDir, record.id), io);
    mailbox.setAside(stateDir, record.id, observation);
  }
  return told(stateDir, record.id, io);
}

export async function leave(options, io) {
  const stateDir = stateDirectory(options.stateDir), row = await terminals.read(io, options.terminal);
  if (terminals.ending(row)) return;
  const held = terminals.agentPid(row) === options.pid ? readRecord(stateDir, terminals.session(row)) : undefined;
  if (held) await release(stateDir, held, row, io, terminals.unbind);
}

export function current(options) {
  const record = readRecord(stateDirectory(options.stateDir), options.id);
  return { session: record && identity(record) };
}

export async function project(options, io) {
  const stateDir = stateDirectory(options.stateDir), { id } = session(stateDir, options.id);
  const name = options.title === undefined ? undefined : title(options.title);
  await update(stateDir, id, record => {
    if (record.kind !== "plain") throw new Error(record.kind === "thread" ? "A thread cannot become a project" : "This session is already a project");
    const named = name ? { title: name, titleSource: "user" } : record.titleSource === "placeholder" ? { title: "New project" } : {};
    return { kind: "coordinator", project: id, ...named };
  }, io);
  return told(stateDir, id, io);
}

export async function named(options, io) {
  const stateDir = stateDirectory(options.stateDir);
  await rename(stateDir, session(stateDir, options.id), options.title, "user", io);
  return { session: identity(session(stateDir, options.id)) };
}

export function mail(options) {
  const stateDir = stateDirectory(options.stateDir), record = session(stateDir, options.id);
  const { items, errors } = mailbox.read(stateDir, record.id);
  const update = item => record.kind === "coordinator" && Boolean(observation(item) || item.session);
  return {
    items: items.map(item => ({ ...item, update: update(item), content: messages.wrap(item) })),
    prompting: prompting(readActivity(stateDir, record.id)), errors,
  };
}

export async function stored(options, io) {
  const stateDir = stateDirectory(options.stateDir), { id } = session(stateDir, options.id);
  mailbox.remove(stateDir, id, options.ids);
  await touch(id, io);
}

export async function typed(options, io) {
  const stateDir = stateDirectory(options.stateDir), record = session(stateDir, options.id);
  removeNews(stateDir, record.id);
  writeActivity(stateDir, record.id, { typed: Date.now() });
  await update(stateDir, record.id, () => ({ resolved: false }), io);
  touch(record.id, io);
  return messages.typed(stateDir, record, options.text);
}

export function doing(options) {
  const stateDir = stateDirectory(options.stateDir);
  writeActivity(stateDir, session(stateDir, options.id).id, options.activity);
}

export function started(options) {
  const stateDir = stateDirectory(options.stateDir);
  writeActivity(stateDir, session(stateDir, options.id).id, { turn: true, typed: undefined, error: undefined, since: Date.now() });
}

export function posted(options) {
  const stateDir = stateDirectory(options.stateDir);
  messages.post(stateDir, session(stateDir, options.id), options.text);
}

export async function ended(options, io) {
  const stateDir = stateDirectory(options.stateDir), record = session(stateDir, options.id);
  const { terminal } = await terminals.observe(io, record.id);
  // Closing the session also ends its turn; the user did not stop that one.
  if (terminal && terminals.ending(terminal)) return;
  const { state, error } = options;
  writeActivity(stateDir, record.id, { turn: false, typed: undefined, error, since: Date.now() });
  if (state === "failed") messages.notice(stateDir, record, state, error);
  if (state === "stopped") {
    if (record.kind === "coordinator") mailbox.setAside(stateDir, record.id, observation);
    messages.notice(stateDir, record, state, endings.stopped, true);
  }
  if (terminal) await terminals.mark(io, terminal.address);
}

export function watch(options, changed) {
  const stateDir = stateDirectory(options.stateDir);
  return mailbox.watch(stateDir, session(stateDir, options.id).id, changed);
}

// What a thread cannot tell its coordinator itself: that its agent died, or that a dialog is open in its terminal.
export function follow(options, failed, io) {
  const stateDir = stateDirectory(options.stateDir), { id } = session(stateDir, options.id), blocked = new Set();
  const seen = async row => {
    const record = readRecord(stateDir, row.id);
    if (record?.kind !== "thread" || record.project !== id) return;
    if (!row.live) return died(stateDir, record.id, io);
    if (row.status !== "blocked") { blocked.delete(record.id); return; }
    if (record.resolved || blocked.has(record.id)) return;
    blocked.add(record.id);
    messages.notice(stateDir, record, "blocked", endings.blocked);
  };
  const connected = () => settle(stateDir, threads(stateDir, id), io).catch(failed);
  return terminals.follow(io, stateDir, { seen, connected, failed });
}
