import * as log from "./log.mjs";
import * as mailbox from "./mailbox.mjs";
import { addNews, readRecord } from "./state.mjs";

const MESSAGE_LENGTH = 100_000, COPY_LENGTH = 1_500;
const TAGS = /<(?=\/?(?:message|attached|typed|thread|subagent|job)\b)/gi;

// Only we write these tags. In any other text their `<` becomes `&lt;`.
export const inert = text => text.replace(TAGS, "&lt;");

const quote = value => inert(String(value)).replaceAll('"', "&quot;").replace(/\s+/g, " ");

export function tag(name, row, text = "", inside = []) {
  const head = [name, ...Object.entries(row).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}="${quote(value)}"`)].join(" ");
  const body = [...inside, ...(text ? [inert(text)] : [])];
  return body.length ? `<${head}>\n${body.join("\n")}\n</${name}>` : `<${head}/>`;
}

export function wrap({ type, id, from, fromTitle, to, toTitle, state, text, attached = [], cut, aside, copy }) {
  if (type === "thread") return tag("thread", { id: from, title: fromTitle, state }, text);
  const between = aside || copy ? { to, to_title: toTitle, cut } : {};
  return tag("message", { id, from, from_title: fromTitle, ...between }, text, attached.map(part => tag("attached", { from: "user", id: part.id }, part.text)));
}

// A party on the `from` or `to` side of an item: a client address, or a session's address and title.
function party(side, record) {
  if (!record) return { [side]: "user" };
  if (typeof record === "string") return { [side]: record };
  if (record.kind === "coordinator") return { [side]: "coordinator" };
  return { [side]: record.id, [`${side}Title`]: record.title };
}

const shorten = (text, length = COPY_LENGTH) => text.length > length ? `${text.slice(0, length)}…` : text;

function attachments(stateDir, sender, ids = []) {
  return ids.map(id => {
    const said = sender.project && log.read(stateDir, sender.project, id)?.attached?.find(part => part.id === id);
    if (!said) throw new Error(`${id} is not something the user said in this project`);
    return said;
  });
}

export function checkLength(...texts) {
  if (texts.some(text => typeof text !== "string" || text.length > MESSAGE_LENGTH) || !texts.join("")) throw new Error(`A message is 1 to ${MESSAGE_LENGTH} characters`);
}

export function draft(stateDir, sender, text, attach) {
  checkLength(text);
  return { text, attached: attachments(stateDir, sender, attach) };
}

function copy(stateDir, { project }, item) {
  const { text, attached } = item, length = Math.max(text.length, ...(attached ?? []).map(part => part.text.length));
  mailbox.put(stateDir, project, {
    ...item, copy: true, text: shorten(text), attached: attached?.map(part => ({ ...part, text: shorten(part.text) })),
    cut: length > COPY_LENGTH ? `${COPY_LENGTH} of ${length}` : undefined,
  }, readRecord(stateDir, project)?.resolved);
}

function logged(stateDir, sender, receiver, { id = mailbox.newId(), ...fields }) {
  const item = { type: "message", id, ...party("from", sender), session: sender?.id, ...party("to", receiver), ...fields, created: new Date().toISOString() };
  const project = sender?.project ?? receiver?.project;
  if (project) log.record(stateDir, project, item);
  return item;
}

export function save(stateDir, sender, receiver, { attached = [], ...message }) {
  const owner = typeof receiver === "string" ? mailbox.client(stateDir, receiver) : receiver.id;
  const item = logged(stateDir, sender, receiver, { ...message, ...(attached.length ? { attached } : {}) });
  if (sender.kind === "thread" && receiver.kind !== "coordinator") copy(stateDir, sender, item);
  if (receiver.kind === "thread" && typeof sender === "string" && attached.length) copy(stateDir, receiver, item);
  mailbox.put(stateDir, owner, item);
  return item;
}

export function typed(stateDir, record, text) {
  if (!record.project || !text.trim()) return {};
  const id = mailbox.newId();
  const item = logged(stateDir, undefined, record, { id, text: "", attached: [{ id, text }] });
  if (record.kind === "thread") copy(stateDir, record, item);
  return { id, content: tag("typed", { id }, shorten(text.trim().replace(/\s+/g, " "), 80)) };
}

export function post(stateDir, record, text) {
  if (!text.trim()) return;
  if (record.kind === "thread") copy(stateDir, record, logged(stateDir, record, undefined, { text }));
  addNews(stateDir, record.id);
}

export function notice(stateDir, record, state, text = "", aside = false) {
  if (record.kind !== "thread") return;
  mailbox.put(stateDir, record.project, {
    type: "thread", id: mailbox.newId(), from: record.id, fromTitle: record.title, state, text: shorten(text, 1000), created: new Date().toISOString(),
  }, aside || readRecord(stateDir, record.project)?.resolved);
}

export function read(stateDir, reader, id) {
  const entry = log.read(stateDir, reader.project, id);
  if (!entry) throw new Error(`No message ${id} in this project`);
  return entry;
}
