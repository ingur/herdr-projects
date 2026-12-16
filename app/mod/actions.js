import { closeOverlay, exec, openOverlay, run, setShared, shared } from "herdr";
import { MOD } from "./look.js";
import { chat, content, hide, onScreen, openTerminal, panel, paneOf, picked, pickedPlace, show, shownProject, showSession, togglePanel } from "./places.js";
import { ask, control, idOn, later, localId, machineOf, refresh, report, session, threadsOf } from "./sessions.js";

// The dialog or menu that is open. herdr closes them too, so each tells it here.
const OVERLAY = "projects.overlay";
export const hasOverlay = () => Boolean(shared(OVERLAY));
export const overlayOpened = overlay => setShared(OVERLAY, overlay);
export const overlayClosed = overlay => shared(OVERLAY) === overlay && setShared(OVERLAY, null);

export function dropOverlay() {
  if (!hasOverlay()) return;
  closeOverlay(shared(OVERLAY));
  setShared(OVERLAY, null);
}

const dialog = props => openOverlay({ mod: MOD, kind: "dialog", modal: true, width: 380, props });

export const openMenu = about => openOverlay({ mod: MOD, kind: "popup", width: 216, props: { part: "menu", about } });

export function open(id) {
  const found = session(id);
  // Another project shows as the user left it.
  if (found.kind === "coordinator" && found.open && id !== shownProject()) show(id);
  else showSession(found);
  if (!found.open && found.state !== "working") ask("open", { id }, { state: "working", error: undefined });
}

export const newProject = (machine = machineOf(shownProject())) => dialog({ part: "new-project", machine });

export async function newThread(project) {
  const made = await ask("create-thread", { id: project });
  if (made) open(made.id);
}

// In the folder of the chat the user is in, when that is of this project.
export async function newTerminal(project) {
  const { space } = session(project), { folder } = project === shownProject() ? chat() : session(project), machine = machineOf(project);
  const { code, stdout, stderr } = await exec("hc", [
    "run", "--bg", "--json", "--keep", "--no-parent", "--cwd", folder,
    "--label", `herdr.space=${localId(space)}`, "--label", `herdr.tab=terminal-${Date.now()}`,
  ], { on: machine }).catch(error => ({ stderr: error.message }));
  if (code !== 0) return report(new Error(stderr.trim()));
  show(project);
  openTerminal(idOn(machine, JSON.parse(stdout).address));
}

// A terminal's name or the arrow: it opens that one, or the last one, and closes what is open already.
export function toggleTerminal(terminal = content("terminal")) {
  if (onScreen("terminal") && terminal === content("terminal")) hide("terminal");
  else if (!openTerminal(terminal)) newTerminal(shownProject());
}

// The key goes to a terminal that is open, and closes it from there.
export function reachTerminal() {
  if (onScreen("terminal") && pickedPlace() !== "terminal") openTerminal();
  else toggleTerminal();
}

export const rename = id => dialog({ part: "rename", id });
export async function retitle(id, title) {
  const pane = paneOf(id)?.pane;
  if (session(id)) {
    await control("rename", { id, title });
    later(() => refresh().catch(report));
  } else if (pane) run("pane.rename", { pane, name: title });
}
export const endTerminal = terminal => run("terminal.kill", { terminal });
export const closeTerminal = terminal => paneOf(terminal)?.program.shell ? endTerminal(terminal) : dialog({ part: "confirm", action: "end", id: terminal });

const EXPECTED = { close: { open: false, state: "closed" }, resolve: { open: false, state: "resolved", resolved: true } };
export const end = (action, id) => ask(action, { id }, EXPECTED[action]);

function ending(action) {
  return id => {
    const busy = [session(id), ...threadsOf(id)].some(({ state }) => state === "working");
    return busy ? dialog({ part: "confirm", action, id }) : end(action, id);
  };
}

export const close = ending("close");
export const resolve = ending("resolve");
export const unresolve = id => ask("unresolve", { id });
export const remove = id => dialog({ part: "confirm", action: "delete", id });

const stillResolved = id => session(id)?.resolved;
export function removeResolved(ids) {
  const left = ids.filter(stillResolved);
  if (left.length) dialog({ part: "delete-resolved", ids: left });
}
export async function deleteResolved(ids) {
  for (const id of ids) if (stillResolved(id) && !await end("delete", id)) return;
}

// By shortcut, so closing a whole project always asks.
export function closePicked() {
  const place = pickedPlace();
  if (place === "terminal") closeTerminal(picked());
  else if (place === "thread" && panel()) togglePanel(panel());
  else if (place === "thread") close(picked());
  else if (content(place)?.open) dialog({ part: "confirm", action: "close", id: picked() });
}
