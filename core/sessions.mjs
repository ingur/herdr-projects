import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import * as mailbox from "./mailbox.mjs";
import { notice } from "./messages.mjs";
import { claim, locked, newsOf, readActivity, readEnvironment, readRecord, readRecords, removeActivity, removeNews, removeRecord, rewrite, session, update, writeActivity, writeRecord } from "./state.mjs";
import { endings } from "./texts.mjs";
import * as terminals from "../herdr/terminals.mjs";

const errorText = error => error instanceof Error ? error.message : String(error);
export const isFolder = path => isAbsolute(path) && Boolean(statSync(path, { throwIfNoEntry: false })?.isDirectory());

export const threads = (stateDir, project) => readRecords(stateDir).records.filter(record => record.kind === "thread" && record.project === project);

export function title(value) {
  const trimmed = typeof value === "string" ? value.normalize("NFKC").trim() : "";
  if (!trimmed || trimmed.length > 80 || /\p{C}/u.test(trimmed)) throw new Error("Titles must be 1 to 80 characters long");
  if (/^(coordinator|terminal|user|(session|thread|subagent|job|message)-\w+)$/i.test(trimmed) || mailbox.isClientAddress(trimmed.toLowerCase())) throw new Error(`"${trimmed}" can't be used as a title`);
  return trimmed;
}

export function member(stateDir, me, address) {
  const found = address === "coordinator" ? session(stateDir, me.project) : readRecord(stateDir, address);
  if (found?.project !== me.project) throw new Error(`No ${address} in this project; thread_list gives the ids`);
  return found;
}

export function create(stateDir, fields) {
  const id = claim(stateDir, fields.kind === "thread" ? "thread" : "session"), created = new Date();
  return writeRecord(stateDir, {
    id, ...(fields.kind === "coordinator" ? { project: id } : {}), ...fields,
    resolved: false, rank: created.getTime(), created: created.toISOString(),
  });
}

export const identity = ({ id, kind, project, title, titleSource }) => ({ id, kind, project, title, titleSource });

export const holding = activity => activity.running.some(each => each.holds);

function stateOf(record, observed, activity) {
  if (observed.status === "blocked") return "blocked";
  if (observed.state === "starting" || activity.starting || activity.turn || holding(activity)) return "working";
  if (record.resolved) return "resolved";
  if (activity.error) return "failed";
  return observed.state === "running" ? "idle" : "closed";
}

function view(stateDir, record, observed, error, news = newsOf(stateDir)) {
  const own = observed.terminal ?? observed.shell, activity = readActivity(stateDir, record.id);
  return {
    ...identity(record), folder: record.folder, resolved: record.resolved, rank: record.rank,
    space: placeOf(record, own).space, terminal: own?.address, open: Boolean(observed.terminal),
    state: stateOf(record, observed, activity), since: activity.since ?? Date.parse(record.created), error: error ?? activity.error,
    last: activity.last, context: activity.context, running: activity.running.map(each => each.name),
    unread: mailbox.unread(stateDir, record.id), news: news.has(record.id),
  };
}

const byRank = (a, b) => a.rank - b.rank || a.id.localeCompare(b.id);

// Each coordinator with its threads under it, unresolved first, then plain sessions. Lowest rank first, so a new one comes last.
function ordered(views) {
  const of = kind => views.filter(view => view.kind === kind).sort(byRank);
  const threads = of("thread").sort((a, b) => Number(a.resolved) - Number(b.resolved));
  return [...of("coordinator").flatMap(coordinator => [coordinator, ...threads.filter(thread => thread.project === coordinator.id)]), ...of("plain")];
}

// Looks at every terminal once, and settles what died.
export async function list(stateDir, io) {
  const { records, errors } = readRecords(stateDir);
  const rows = records.length ? await terminals.all(io, stateDir) : [];
  const observed = new Map(records.map(record => [record.id, terminals.classify(rows, record.id)]));
  await settle(stateDir, records.filter(({ id }) => observed.get(id).state === "stopped"), io);
  const news = newsOf(stateDir);
  const views = records.map(record => view(stateDir, record, observed.get(record.id), undefined, news));
  return { sessions: ordered(views), ...(errors.length ? { errors } : {}) };
}

export async function touch(id, io) {
  try {
    const { terminal } = await terminals.observe(io, id);
    if (terminal) await terminals.mark(io, terminal.address);
  } catch {}
}

// The session's view after a change, with the sidebar told to refresh.
export async function changed(stateDir, id, io, { error } = {}) {
  const record = session(stateDir, id), observed = await terminals.observe(io, id);
  if (observed.terminal) await terminals.mark(io, observed.terminal.address);
  else if (record.kind === "thread") await touch(record.project, io);
  return view(stateDir, record, observed, error);
}

export function placeOf(record, row) {
  const { space, tab } = row ? terminals.place(row) : {};
  return { space: space ?? record.space, tab: tab ?? record.tab };
}

async function begin(stateDir, record, observed, place, io) {
  if (!isFolder(record.folder)) throw new Error(`Folder not found: ${record.folder}`);
  const owner = record.kind === "thread" ? session(stateDir, record.project) : record;
  const space = place ?? placeOf(owner, (await terminals.observe(io, owner.id)).terminal).space;
  const argv = (record.conversation && io.adapter.resume(record.conversation)) ?? io.adapter.start({ model: record.model, thinking: record.thinking });
  const { address, tab } = await terminals.start(io, stateDir, record.id, { folder: record.folder, space, tab: record.tab, env: readEnvironment(stateDir), argv });
  // Starting first keeps the tab and the space alive; what the session left behind goes after.
  await terminals.vacate(io, observed.labelled, record.id, address);
  rewrite(stateDir, record.id, () => ({ space, tab }));
}

export function launch(stateDir, id, io, place) {
  return locked(stateDir, id, async () => {
    const observed = await bury(stateDir, id, io);
    if (observed.state !== "stopped") return {};
    writeActivity(stateDir, id, { starting: true, error: undefined, since: Date.now() });
    try { await begin(stateDir, session(stateDir, id), observed, place, io); }
    catch (caught) {
      const error = errorText(caught);
      writeActivity(stateDir, id, { starting: undefined, error, since: Date.now() });
      return { error };
    }
    return {};
  }, io);
}

export const closing = record => ({ state: "closed", quiet: record.resolved });

export function gone(stateDir, record, { state, quiet, error }) {
  writeActivity(stateDir, record.id, {
    pid: undefined, starting: undefined, turn: false, typed: undefined, running: [], since: Date.now(), error,
  });
  if (!quiet) notice(stateDir, record, state, state === "failed" ? error : "", state !== "failed");
}

async function end(stateDir, id, how, io) {
  const held = await terminals.stop(io, await terminals.of(io, id), id);
  gone(stateDir, rewrite(stateDir, id, record => placeOf(record, held)), how);
}

// A message that arrives while a thread closes waits for the lock and can open it again.
export const stop = (stateDir, id, how, io) => locked(stateDir, id, () => end(stateDir, id, how, io), io);

// A prompt that has not started its turn by then never will.
const PROMPT_WAIT = 60_000;
export const prompting = ({ typed = 0 }) => Date.now() - typed < PROMPT_WAIT;

function atWork(stateDir, id) {
  const activity = readActivity(stateDir, id);
  if (activity.turn || prompting(activity) || mailbox.unread(stateDir, id)) return true;
  if (activity.running.length) throw new Error(`This thread still runs ${activity.running.map(each => each.name).join(", ")}; leave it open, or stop it first`);
  return false;
}

// Answers false when an agent wants to resolve a thread that is at work. One that the user is reading is over for everyone else, and closes when it is no longer shown.
export function finish(stateDir, id, by, io) {
  return locked(stateDir, id, async () => {
    const { state } = await bury(stateDir, id, io), before = session(stateDir, id);
    if (by === "agent" && state === "stopped" && mailbox.unread(stateDir, id)) throw new Error("This thread has unread mail and is not running");
    if (by === "agent" && (state === "starting" || atWork(stateDir, id))) return false;
    const record = rewrite(stateDir, id, () => ({ resolved: true }));
    if (by !== "agent" || !record.shown?.length) await end(stateDir, id, { state: "resolved", quiet: by === "agent" || before.resolved }, io);
    mailbox.setAside(stateDir, id);
    return true;
  }, io);
}

// The same session can be on screen in two apps.
export function shown(stateDir, id, app, shown, io) {
  return locked(stateDir, id, async () => {
    const record = rewrite(stateDir, id, ({ shown: apps = [] }) => ({ shown: [...apps.filter(each => each !== app), ...(shown ? [app] : [])] }));
    if (record.resolved && !record.shown.length) await end(stateDir, id, closing(record), io);
  }, io);
}

export async function closeThreads(stateDir, project, io) {
  const rows = await terminals.all(io, stateDir);
  const open = threads(stateDir, project).filter(thread => terminals.isOpen(rows, thread.id));
  await Promise.all(open.map(thread => stop(stateDir, thread.id, closing(thread), io)));
}

export async function close(stateDir, record, how, io) {
  await stop(stateDir, record.id, how, io);
  if (record.kind === "coordinator") await closeThreads(stateDir, record.id, io);
}

const wasOpen = (stateDir, id) => {
  const { pid, starting } = readActivity(stateDir, id);
  return Boolean(pid || starting);
};

// A plain session that nothing can bring back.
export const isSpent = (stateDir, { id, kind, conversation }, io) => kind === "plain" && !io.adapter.resume(conversation) && !mailbox.pending(stateDir, id);

// Settle a lost agent under the lock before changing its session.
export async function bury(stateDir, id, io) {
  const observed = await terminals.observe(io, id), record = readRecord(stateDir, id);
  if (!record || observed.state !== "stopped" || !wasOpen(stateDir, id)) return observed;
  if (isSpent(stateDir, record, io)) discard(stateDir, id);
  else if (await terminals.closed(io, id, observed)) {
    gone(stateDir, record, closing(record));
    if (record.kind === "coordinator") await closeThreads(stateDir, id, io);
  } else cutOff(stateDir, record, Boolean(observed.shell));
  return observed;
}

export const died = (stateDir, id, io) => locked(stateDir, id, () => bury(stateDir, id, io), io);

export const settle = (stateDir, records, io) => Promise.all(records.filter(({ id }) => wasOpen(stateDir, id)).map(({ id }) => died(stateDir, id, io)));

// One that was idle and comes back is nothing to tell about.
export function cutOff(stateDir, record, back) {
  const { turn, starting, running, error } = readActivity(stateDir, record.id);
  if (turn || starting || running.length) return gone(stateDir, record, { state: "failed", error: endings.cutOff });
  gone(stateDir, record, { state: "closed", quiet: back || record.resolved, error });
}

export async function rename(stateDir, record, value, by, io) {
  const name = title(value);
  await update(stateDir, record.id, current => {
    if (by === "agent" && current.titleSource === "user") throw new Error("The user chose this title; an agent cannot change it");
    return { title: name, titleSource: by };
  }, io);
  return changed(stateDir, record.id, io);
}

export function discard(stateDir, id) {
  for (const remove of [removeRecord, removeActivity, removeNews, mailbox.discard]) remove(stateDir, id);
}
