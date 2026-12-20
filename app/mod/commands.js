import { focused } from "herdr";
import * as actions from "./actions.js";
import { chat, contents, drawnIn, firstThread, focus, looking, onScreen, openTerminal, panel, picked, pickedPlace, show, shownProject, showSession, terminalsOf, toggleAlone, togglePanel } from "./places.js";
import { flush, isActive, projects, report, session, threadsOf } from "./sessions.js";

// The projects, and the threads that are open, in the sidebar's order.
const listed = () => projects().map(({ id }) => id);
const threads = () => threadsOf(shownProject()).filter(isActive).map(({ id }) => id);
const chats = () => [shownProject(), ...threads()];
const inTerminal = () => pickedPlace() === "terminal";
// Of what the user is in: the terminals from a terminal, the chats from a chat.
const around = () => inTerminal() ? terminalsOf(shownProject()).map(({ terminal }) => terminal) : chats();
// The open sessions of all projects, and the one that the user is in.
const opened = () => projects().flatMap(project => [project, ...threadsOf(project.id)]).filter(({ id, open }) => open || id === chat()?.id).map(({ id }) => id);
const beside = (list, now, step) => list[(list.indexOf(now) + step + list.length) % list.length];

const project = id => id && show(id);

function pick(id) {
  const found = session(id);
  if (found) showSession(found);
  else if (id) openTerminal(id);
}

function visit(address) {
  const match = /^((?:session|thread)-\d+)\/(thread-\d+)$/.exec(address);
  if (!match) return;
  const source = session(match[1]), target = session(match[2]);
  if (!source || source.kind === "plain" || !looking(source) || source.terminal !== focused()?.terminal || source.project !== shownProject()) return;
  if (target?.kind !== "thread" || target.project !== source.project) return report(new Error("This thread isn’t available."));
  actions.open(target.id);
  if (target.open && target.terminal === drawnIn("thread")) focus("thread");
}

const SHOWN = { project: shownProject, thread: () => onScreen("thread") && !panel() && contents().thread?.id };
const about = action => kind => {
  const id = kind ? SHOWN[kind]() : picked();
  return id && action(id);
};

const COMMANDS = {
  flush, visit,
  project: number => project(listed()[number - 1]),
  "next-project": () => project(beside(listed(), shownProject(), 1)),
  "previous-project": () => project(beside(listed(), shownProject(), -1)),
  pick: number => pick(chats()[number - 1]),
  next: () => pick(beside(around(), picked(), 1)),
  previous: () => pick(beside(around(), picked(), -1)),
  "next-open": () => pick(beside(opened(), chat()?.id, 1)),
  "previous-open": () => pick(beside(opened(), chat()?.id, -1)),
  left: () => inTerminal() ? COMMANDS.previous() : pick(shownProject()),
  right: () => inTerminal() ? COMMANDS.next() : pick(contents().thread?.id ?? firstThread()),
  up: () => pick(chat()?.id),
  down: () => shownProject() && (openTerminal() || actions.newTerminal(shownProject())),
  "reach-terminal": () => shownProject() && actions.reachTerminal(),
  alone: () => toggleAlone(),
  files: () => shownProject() && togglePanel("files"),
  changes: () => shownProject() && togglePanel("changes"),
  rename: about(actions.rename),
  resolve: about(actions.resolve),
  close: kind => kind ? about(actions.close)(kind) : actions.closePicked(),
  delete: about(actions.remove),
  "new-project": actions.newProject,
  "new-thread": () => shownProject() && actions.newThread(shownProject()),
  "new-terminal": () => shownProject() && actions.newTerminal(shownProject()),
  nothing: () => {},
};

// A key or herdr's command menu gives a name, some with what it is about: `project:2`, `close:thread`.
export async function command(text) {
  const [name, what] = text.split(":"), overlay = actions.hasOverlay();
  actions.dropOverlay();
  if (!overlay || text !== "close") await COMMANDS[name](what);
}
