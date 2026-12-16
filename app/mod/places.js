import { focused, layout, panes, run, setShared, settings, shared, spaces, window } from "herdr";
import { homePath, MOD } from "./look.js";
import { isActive, projects, session, sessions, threadsOf } from "./sessions.js";

const VIEW = "projects.view";
export const SIDES = ["coordinator", "thread"];
export const PLACES = [...SIDES, "terminal"];

// In px before zoom: a title bar, the narrowest side and the lowest terminal, which are also in the layout.
const BAR = 40;
const SIDE = 250, TERMINAL = 160;

const view = () => shared(VIEW) ?? { picks: {} };
const setView = fields => setShared(VIEW, { ...view(), ...fields });
export const here = () => shared("layout") === "Projects";

export function shownProject() {
  const { project } = view();
  return projects().some(({ id }) => id === project) ? project : undefined;
}

export function node(id, tree = layout()) {
  return tree?.id === id ? tree : (tree?.children ?? []).map(child => node(id, child)).find(Boolean);
}

export const isRail = () => (node("sidebar")?.size?.px ?? 268) < 160;

function replace(tree, id, fields) {
  if (tree.id === id) return { ...tree, ...fields };
  return tree.children ? { ...tree, children: tree.children.map(child => replace(child, id, fields)) } : tree;
}

// herdr leaves out `hidden` when it is false.
const written = tree => JSON.stringify(tree, (key, value) => key === "hidden" && !value ? undefined : value);

// A terminal that ended has no pane. `terminals()` still has it as live for a moment.
export const paneOf = address => panes().find(pane => pane.terminal === address);

// What a project shows: its thread, its terminal, the panel over the thread (herdr's files or changes), the place that
// fills the window, and the places that are open, last used first.
const pickOf = project => ({ places: ["coordinator"], ...view().picks[project] });
const pick = () => pickOf(shownProject());

export function contents() {
  const { thread, terminal } = pick(), found = session(thread);
  return {
    coordinator: session(shownProject()),
    thread: found && isActive(found) ? found : undefined,
    terminal: paneOf(terminal) ? terminal : undefined,
  };
}

export const panel = () => pick().panel;

// One side is always open: the coordinator when nothing else is.
const withSide = places => places.some(place => SIDES.includes(place)) ? places : [...places, "coordinator"];

function openPlaces() {
  const there = contents();
  return withSide(pick().places.filter(place => there[place] || place === "thread" && panel()));
}

const isOpen = place => openPlaces().includes(place);
export const content = place => isOpen(place) ? contents()[place] : undefined;

export const folderName = path => homePath(path ?? "").split("/").at(-1);

export function titleOf(id) {
  const { name, program, cwd } = paneOf(id) ?? {};
  return session(id)?.title ?? name ?? (program?.shell ? folderName(cwd) : program?.name) ?? "";
}

export const pickedPlace = () => openPlaces()[0];

export function picked() {
  const found = content(pickedPlace());
  return found?.id ?? found;
}

export function lastPicked() {
  const { places: [place], thread, terminal } = pick();
  return { coordinator: shownProject(), thread, terminal }[place];
}

export function address(place) {
  const found = content(place);
  if (typeof found !== "object") return found;
  return found.open && paneOf(found.terminal) ? found.terminal : undefined;
}

// Only a render can ask the window for its width.
let width = Infinity;
export function measure() { width = globalThis.window.viewport_size().width / settings().zoom; }

function hasRoom() {
  const { hidden, size } = node("sidebar");
  return width - (hidden ? 0 : size.px) >= 2 * SIDE + 24;
}

export const alone = () => pick().alone === pickedPlace();

// The sides whose title bar is there: one at least, and one only when there is no room for two.
export function shownSides() {
  const used = openPlaces().find(place => SIDES.includes(place));
  return alone() && SIDES.includes(pickedPlace()) || !hasRoom() ? [used] : SIDES.filter(side => side === used || isOpen(side));
}

const shows = place => place === "terminal" ? isOpen(place) && !(alone() && pickedPlace() !== place) : shownSides().includes(place) && !(alone() && pickedPlace() === "terminal");

export const onScreen = place => here() && shows(place);

export const wanted = place => place === "thread" && panel() || address(place) || MOD;

export function drawnIn(place) {
  const { mod, terminal } = onScreen(place) && node(`at-${place}-body`)?.content || {};
  return mod ?? (paneOf(terminal) ? terminal : undefined);
}

function body(place) {
  const what = wanted(place), content = what === MOD ? { mod: MOD, props: { part: "empty", place } } : what === address(place) ? { terminal: what } : { mod: what, props: { bare: true } };
  return { id: `at-${place}-body`, type: "block", content, hidden: !shows(place) };
}

// The heights that the user dragged the line between the sides and the terminal to.
function heights(tree) {
  const now = ["at-agents", "at-terminal"].map(id => node(id, tree).size);
  if (now.some(({ px }) => px === BAR)) return view().heights ?? [{ weight: 2 }, { weight: 1 }];
  if (JSON.stringify(now) !== JSON.stringify(view().heights)) setView({ heights: now });
  return now;
}

export function arrange() {
  const tree = layout(), sides = shownSides(), [above, below] = heights(tree), closed = { px: BAR };
  const fills = shows("terminal") && alone();
  let next = replace(tree, "sheet-left-margin", { hidden: !node("sidebar", tree).hidden });
  // herdr takes a block away when its terminal ends, so each place always gets its own again.
  for (const side of SIDES) next = replace(next, `at-${side}`, { hidden: !sides.includes(side), children: [node(`at-${side}-head`, tree), body(side)] });
  next = replace(next, "project-sheet", { resizable: shows("terminal") && !fills });
  next = replace(next, "at-agents", { size: fills ? closed : above });
  next = replace(next, "at-terminal", {
    size: shows("terminal") ? fills ? { weight: 1 } : below : closed, min: shows("terminal") ? TERMINAL : BAR, children: [body("terminal"), node("at-terminal-bar", tree)],
  });
  if (written(next) !== written(tree)) run("layout.set", { layout: next });
}

export const empty = {};

// herdr selects the same tab, so its own layouts and its shortcuts are about what is shown here.
export function focus(place) {
  const drawn = drawnIn(place), tab = paneOf(drawn)?.tab;
  if (tab && place === pickedPlace()) run("tab.select", { id: tab });
  if (drawn === MOD) focusEmpty(place);
  else if (tab) run("pane.focus", { terminal: drawn });
}

// herdr does not notice our page, so a click back in the terminal before it would change nothing.
function focusEmpty(place) {
  const { pane, terminal } = focused() ?? {};
  if (!pane && paneOf(terminal)) run("pane.focus", { pane: paneOf(terminal).pane });
  empty[place]?.focus();
}

function change(project, fields) {
  const next = { ...pickOf(project), ...fields };
  setView({ project, picks: { ...view().picks, [project]: { ...next, places: withSide(next.places) } } });
  arrange();
}

export const show = project => change(project);

export function showIn(project, place, fields) {
  const { places, alone } = pickOf(project), stays = alone === place || !places.includes(alone);
  change(project, { places: [place, ...places.filter(other => other !== place)], ...(stays ? {} : { alone: undefined }), ...fields });
}

export function showSession({ id, kind, project }) {
  if (kind === "thread") showIn(project, "thread", { thread: id, panel: undefined });
  else showIn(project, "coordinator");
}

const showTerminal = (project, terminal) => showIn(project, "terminal", { terminal });

const without = place => [...new Set([...pick().places, ...openPlaces()])].filter(other => other !== place);
export const hide = place => change(shownProject(), { places: without(place) });

export const firstThread = () => threadsOf(shownProject()).find(isActive)?.id;
export const hasSide = side => side === "coordinator" || Boolean(panel() || contents().thread || firstThread());

// Opens a side, and it is the one in use only when there is no room for both.
function openSide(side, fields) {
  const places = without(side);
  change(shownProject(), { alone: undefined, places: hasRoom() ? [...places, side] : [side, ...places], ...fields });
}

// One side is always there, so the other one takes the place of the last.
export function toggleSide(side) {
  const other = SIDES.find(each => each !== side), fields = !panel() && !contents().thread ? { thread: firstThread() } : {};
  if (!shownSides().includes(side)) openSide(side, fields);
  else if (shownSides().length > 1) change(shownProject(), { alone: undefined, places: without(side) });
  else if (hasSide(other)) change(shownProject(), { alone: undefined, places: [other, ...without(side).filter(place => place !== other)], ...fields });
}

// `opened`: the right side is there only for the panel, and goes with it.
export function togglePanel(name) {
  const now = shows("thread") && panel(), opened = now ? pick().opened : !shownSides().includes("thread");
  if (now === name) change(shownProject(), { panel: undefined, ...(opened ? { places: without("thread") } : {}) });
  else if (shows("thread")) change(shownProject(), { panel: name, opened });
  else openSide("thread", { panel: name, opened });
}

export const toggleAlone = () => change(shownProject(), { alone: alone() ? undefined : pickedPlace() });

export function keyboard() {
  const { pane, terminal } = focused() ?? {}, inPlace = !pane && PLACES.some(place => drawnIn(place) === terminal);
  return terminal && (pane || inPlace) ? { terminal, inPlace } : undefined;
}

export function follow(terminal) {
  const place = PLACES.find(place => wanted(place) === terminal), project = ownerOf(terminal);
  const found = sessions().find(session => session.terminal === terminal && session.kind !== "plain");
  if (place) showIn(shownProject(), place);
  else if (found) showSession(found);
  else if (project) showTerminal(project, terminal);
}

// The plain terminals in a project's space are its terminals. Of two projects in one space, the first has them.
export function terminalsOf(project) {
  const { space } = session(project) ?? {};
  if (projects().find(other => other.space === space)?.id !== project) return [];
  const tabs = new Set(spaces().find(({ id }) => id === space)?.tabs.map(tab => tab.id));
  const agents = new Set(sessions().filter(({ kind }) => kind !== "plain").map(session => session.terminal));
  return panes().filter(pane => tabs.has(pane.tab) && pane.terminal && !agents.has(pane.terminal));
}

const lastTerminal = () => contents().terminal ?? terminalsOf(shownProject()).at(-1)?.terminal;

export function openTerminal(terminal = lastTerminal()) {
  if (terminal) change(shownProject(), { alone: alone() && pickedPlace() !== "terminal" ? undefined : pick().alone, terminal, places: ["terminal", ...without("terminal")] });
  return Boolean(terminal);
}

export function replaceTerminal(ended) {
  if (pick().terminal !== ended) return;
  const next = lastTerminal();
  change(shownProject(), next ? { terminal: next } : { places: without("terminal") });
}

const ownerOf = terminal => projects().find(({ id }) => terminalsOf(id).some(pane => pane.terminal === terminal))?.id;

export const chat = () => contents()[pick().places.find(place => SIDES.includes(place) && content(place))] ?? contents().coordinator;

export function looking({ open, terminal }) {
  return open && window()?.active && PLACES.some(place => onScreen(place) && wanted(place) === terminal);
}
