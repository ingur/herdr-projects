import { div } from "gpui-kit";
import { focused, nextCommand, panes, run, setShared, shared, spaces, terminals } from "herdr";
import { dropOverlay, hasOverlay } from "./actions.js";
import { command } from "./commands.js";
import { COLORS, SPACE_COLORS } from "./look.js";
import { address, arrange, contents, drawnIn, focus, follow, here, keyboard, lastPicked, looking, measure, paneOf, picked, pickedPlace, PLACES, replaceTerminal, show, showIn, shownProject, wanted } from "./places.js";
import { ask, control, known, localId, machineOf, projects, ready, refresh, report, session, sessions } from "./sessions.js";

const SHOWN = "projects.shown", APP = "projects.app";

// herdr's own view of a new terminal comes about 100 ms after its pane and sets the size. Nothing tells when.
const SETTLE = 200, since = new Map();
const isNew = terminal => Date.now() - since.get(paneOf(terminal)?.pane) < SETTLE;

const isDrawn = terminal => PLACES.some(place => drawnIn(place) === terminal);

// What had the keyboard when the user went to another layout.
let last;

// With no size, so it runs while the sidebar is hidden.
export class Keep {
  constructor(cx) {
    dropOverlay();
    this.last = last;
    this.handle = cx.focus_handle();
    this.keyboard = {};
    this.at = 0;
    this.drawnBefore = {};
    this.telling = {};
    cx.timer.every(10_000, () => this.reload());
    // One render can ask for this many times, and nothing here may change while herdr draws.
    cx.spawn(async cx => {
      for (;;) {
        await cx.sleep(30);
        if (!this.changed) continue;
        this.changed = false;
        await this.look(cx).catch(report);
      }
    });
    cx.spawn(async () => {
      for (;;) command(await nextCommand()).catch(report);
    });
  }

  // Another layout shows no thread.
  close() {
    this.tellShown();
    return Promise.all(Object.values(this.telling));
  }

  // herdr draws this again, in one go with the terminals, when something changes that `look` reads.
  render() {
    measure();
    this.drawn = Object.fromEntries(PLACES.map(place => [place, drawnIn(place)]));
    this.changed = true;
    return div().id("keep").track_focus(this.handle);
  }

  async look(cx) {
    this.color();
    if (this.fingerprint() !== this.seen) this.reload();
    for (const session of sessions()) if (session.news && looking(session)) ask("seen", { id: session.id }, { news: false });
    for (const { pane } of panes()) if (!since.has(pane)) since.set(pane, Date.now());
    // herdr takes a moment to know its panes, and the list is from before this layout showed until it is read.
    if (!this.fresh || !this.drawn || !here() || !panes().length && sessions().some(({ open }) => open)) return;
    this.tellShown(contents().thread);
    this.noticeChoice();
    this.keepProject();
    this.keepTerminal();
    this.keepChoice();
    arrange();
    await this.giveKeyboard(cx);
  }

  // When a terminal ends or leaves the screen, or another machine connects, herdr moves the keyboard by itself; that is not a choice of the user.
  noticeChoice() {
    const before = this.keyboard, now = this.findKeyboard(), machines = ready().join(), connected = machines !== this.machines;
    this.machines = machines;
    if (now.terminal === before.terminal && (before.inPlace || !now.inPlace)) return;
    this.given = undefined;
    const left = connected || !paneOf(before.terminal) || before.inPlace && !isDrawn(before.terminal);
    if (before.terminal ? !left : this.last && now.terminal !== this.last.terminal) follow(now.terminal);
  }

  findKeyboard() {
    last = this.keyboard = keyboard() ?? this.keyboard;
    return last;
  }

  // When the project on screen is gone, the one that takes its place in the sidebar is next.
  keepProject() {
    const ids = projects().map(({ id }) => id);
    if (!shownProject() && ids.length) show(ids[Math.min(this.at, ids.length - 1)]);
    this.at = Math.max(0, ids.indexOf(shownProject()));
  }

  keepTerminal() {
    if (this.terminal && !paneOf(this.terminal)) replaceTerminal(this.terminal);
    this.terminal = contents().terminal;
  }

  // When what was picked is gone, the next choice stays, also when it comes back.
  keepChoice() {
    if (this.picked === lastPicked() && this.picked !== picked()) showIn(shownProject(), pickedPlace());
    this.picked = picked();
  }

  // herdr sizes a terminal when it gets the keyboard, so each new one has it for a moment, and the picked place has it last.
  async giveKeyboard(cx) {
    const { drawn, drawnBefore } = this;
    // herdr names a pane when no place has the keyboard.
    const given = [shownProject(), pickedPlace(), focused()?.pane, ...Object.values(drawn)].join();
    if (hasOverlay()) this.given = undefined;
    if (hasOverlay() || given === this.given || drawn[pickedPlace()] !== wanted(pickedPlace())) return;
    if (Object.values(drawn).some(isNew)) {
      this.changed = true;
      return;
    }
    this.given = given;
    this.drawnBefore = drawn;
    const isFresh = place => drawn[place] !== drawnBefore[place], others = PLACES.filter(place => place !== pickedPlace());
    if (isFresh(pickedPlace())) this.handle.focus();
    for (const place of [...others.filter(place => address(place) && isFresh(place)), pickedPlace()]) {
      await this.redrawn(cx);
      focus(place);
    }
    await this.redrawn(cx);
    this.findKeyboard();
  }

  // herdr does not say when it has drawn.
  async redrawn(cx) {
    this.drawn = undefined;
    cx.notify();
    while (!this.drawn) await cx.sleep(10);
  }

  // Core keeps a thread that is on screen open when its coordinator resolves it, and closes it once no app shows it.
  tellShown(thread) {
    if (!shared(APP)) setShared(APP, `app-${Math.random().toString(36).slice(2)}`);
    const tell = (id, shown) => session(id) && control("shown", { from: shared(APP), id, shown }).catch(report);
    for (const machine of known().filter(name => ready().includes(name))) {
      const told = shared(SHOWN) ?? {}, key = machine ?? "", before = told[key], now = thread && machineOf(thread.id) === machine ? thread.id : undefined;
      if (now === before) continue;
      setShared(SHOWN, { ...told, [key]: now });
      this.telling[key] = Promise.resolve(this.telling[key]).then(() => tell(before, false)).then(() => tell(now, true)).then(refresh).catch(report);
    }
  }

  // herdr gives a space its color when it lists it; a project can be on screen before that.
  color() {
    const colors = { ...shared(SPACE_COLORS) }, bare = projects().map(({ space }) => space).filter(space => space && !colors[space]);
    const used = color => Object.values(colors).filter(other => other === color).length;
    for (const space of bare) colors[space] = COLORS.reduce((least, color) => used(color) < used(least) ? color : least);
    if (bare.length) setShared(SPACE_COLORS, colors);
  }

  fingerprint() {
    return [ready(), ...terminals().map(({ address, state, status, labels }) => [address, state, status, labels?.["projects.changed"], labels?.["projects.session"]])].join();
  }

  async reload() {
    if (this.loading) return;
    this.loading = true;
    this.seen = this.fingerprint();
    let error;
    try { await refresh(); }
    catch (caught) { error = caught; }
    if (error && error.message !== this.error) report(error);
    this.error = error?.message;
    this.loading = false;
    this.fresh = true;
    this.changed = true;
    this.renameTabs();
  }

  // A thread's tab and a new project's space have their title in herdr's own layouts too.
  renameTabs() {
    for (const { id, kind, title, titleSource, terminal, space } of sessions()) {
      const own = spaces().find(found => found.id === space), tab = own?.tabs.find(found => found.id === paneOf(terminal)?.tab);
      if (kind === "plain" || titleSource === "placeholder" || !tab) continue;
      if (localId(own.id) === `space-${localId(id)}` && own.name !== title) run("space.rename", { id: own.id, name: title });
      if (tab.panes === 1 && tab.name !== title) run("tab.rename", { id: tab.id, name: title });
    }
  }
}
