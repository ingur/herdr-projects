import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { setShared, shared, theme } from "herdr";
import * as actions from "./actions.js";
import { age, button, describe, icon, mark, mostUrgent, needsYou, spaceMark } from "./look.js";
import { content, isRail, onScreen, picked, shownProject, SIDES } from "./places.js";
import { ask, idOn, isActive, known, machineOf, projects, ready, sessions, threadsOf } from "./sessions.js";

const FOLDS = "projects.folds";
const folded = (key, start) => shared(FOLDS)?.[key] ?? start;
const toggle = (key, start) => setShared(FOLDS, { ...shared(FOLDS), [key]: !folded(key, start) });

const chevron = (closed, size) => icon(closed ? "chevron-right" : "chevron-down", size);

// Lowest rank first. The one that is dropped gets a rank between its new neighbours.
function rankAt(list, from, to) {
  const [above, below] = (from < to ? [list[to], list[to + 1]] : [list[to - 1], list[to]]).map(row => row?.rank);
  if (above === undefined) return below - 1;
  return below === undefined ? above + 1 : (above + below) / 2;
}

const withMenu = (el, about) => el.on_mouse_down("right", (_event, cx) => {
  cx.stop_propagation();
  actions.openMenu(about);
});

export class List {
  constructor(cx) {
    this.scroll = ScrollHandle.new();
    cx.timer.every(30_000, () => cx.notify());
  }

  line(t, id, indent, on) {
    return h_flex().id(id).h(indent ? 26 : 30).pl(indent ? 32 : 8).pr(8).gap(6).rounded(7).flex_none().items_center().cursor_pointer()
      .when(on, el => el.bg(t.selected)).when(!on, el => el.hover(s => s.bg(t.hover)));
  }

  drag(el, t, row, group) {
    const at = group.indexOf(row), from = group.findIndex(({ id }) => id === this.from), target = from >= 0 && from !== at;
    const line = () => div().absolute().left(0).right(0).h(2).rounded(1).bg(t.accent)[from < at ? "bottom" : "top"](-1);
    const drop = () => {
      const { id } = group[from], rank = rankAt(group, from, at);
      ask("order", { id, rank }, { rank });
    };
    return el.when(from === at && this.over && this.over !== row.id, el => el.opacity(0.5))
      .when(target && this.over === row.id, el => el.relative().child(line()).on_window_mouse_up("left", drop))
      .on_mouse_down("left", () => { this.from = row.id; })
      .on_mouse_move((event, cx) => {
        if (!this.from || event.pressed_button !== "left" || this.over === row.id) return;
        this.over = row.id;
        cx.notify();
      });
  }

  foldButton(t, id) {
    return h_flex().id(`fold-${id}`).size(18).flex_none().items_center().justify_center().rounded(5).text_color(t.dim).hover(s => s.text_color(t.foreground))
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .on_click((_event, cx) => {
        cx.stop_propagation();
        toggle(id, false);
      })
      .child(chevron(folded(id, false), 11));
  }

  session(t, row, group, summary = row) {
    const { id, kind, resolved, open, title } = row, project = kind === "coordinator";
    const folds = project && !resolved && threadsOf(id).length > 0;
    let color = project ? t.foreground : t.muted;
    if (!open && !needsYou(row)) color = t.dim;
    if (this.visible.includes(id)) color = t.foreground;
    const line = this.line(t, id, !project, id === this.picked).when(!this.over, el => el.tooltip(describe(row)))
      .on_click(() => project && resolved ? actions.openMenu({ kind, id }) : actions.open(id))
      .when(project, el => el.child(spaceMark(t, row).mr(3)))
      .child(h_flex().flex_1().min_w(0).gap(2).items_center()
        .child(div().min_w(0).truncate().text_color(color).child(title))
        .when(folds, el => el.child(this.foldButton(t, id))))
      .when(summary.open || needsYou(summary), el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(age(summary.since))))
      .child(mark(t, summary));
    if (id === this.picked) this.pickedRow = line;
    return withMenu(this.drag(line, t, row, group), { kind, id });
  }

  fold(t, key, label, rows, indent) {
    if (!rows.length) return [];
    const closed = folded(key, true);
    const line = this.line(t, key, indent, false).text_size(11.5).text_color(t.dim).on_click(() => toggle(key, true))
      .child(div().font_medium().text_color(t.muted).child(label)).child(String(rows.length)).child(div().flex_1())
      .child(h_flex().w(14).flex_none().justify_center().child(chevron(closed, 13)));
    return [withMenu(line, { kind: "resolved", id: rows.map(({ id }) => id) }), ...rows.filter(row => !closed || isActive(row)).map(row => this.session(t, row, rows))];
  }

  project(t, project, index, group) {
    const threads = threadsOf(project.id);
    const current = threads.filter(({ resolved }) => !resolved), resolved = threads.filter(({ resolved }) => resolved);
    const isFolded = folded(project.id, false), summary = isFolded ? mostUrgent([project, ...threads.filter(isActive)]) : project;
    const head = this.session(t, project, group, summary).when(index > 0, el => el.mt(6));
    if (isFolded) return [head];
    return [head, ...current.map(row => this.session(t, row, current)), ...this.fold(t, `resolved-${project.id}`, "Resolved", resolved, true)];
  }

  projects(t, machine) {
    const group = projects().filter(({ id }) => machineOf(id) === machine);
    const resolved = sessions().filter(({ id, kind, resolved }) => kind === "coordinator" && resolved && machineOf(id) === machine);
    return [
      ...group.flatMap((project, index) => this.project(t, project, index, group)),
      ...(resolved.length ? [div().h(6).flex_none(), ...this.fold(t, idOn(machine, "resolved"), "Resolved projects", resolved, false)] : []),
    ];
  }

  cells(t, machine) {
    return projects().filter(({ id }) => machineOf(id) === machine).map(project => this.cell(t, project));
  }

  // The name of a computer, only there when projects are on more than one. The dot says that it is connected.
  machine(t, name, rail) {
    const connected = ready().includes(name), glyph = icon(name ? "server" : "monitor", 13), title = name ?? "This computer";
    const dot = div().size(6).flex_none().rounded_full().bg(connected ? t.ansi2 : t.dim);
    if (rail) return h_flex().id(`machine-${name}`).self_center().w(36).h(26).mt(4).gap(5).flex_none().items_center().justify_center().text_color(t.dim).tooltip(title).child(glyph).child(dot);
    const add = button(t, `new-on-${name}`, icon("plus", 12), `New project on ${name ?? "this computer"}`, () => actions.newProject(name)).size(20);
    return h_flex().id(`machine-${name}`).h(26).mt(6).pl(8).pr(12).gap(7).flex_none().items_center().text_size(11).text_color(t.dim)
      .child(glyph).child(div().flex_1().min_w(0).truncate().child(title)).when(connected, el => el.child(add)).child(dot);
  }

  // The sidebar as a narrow rail: each project is its mark and the most urgent of its states.
  cell(t, project) {
    const most = mostUrgent([project, ...threadsOf(project.id).filter(isActive)]), on = project.id === shownProject();
    const cell = h_flex().id(project.id).self_center().w(36).h(26).gap(3).flex_none().rounded(6).items_center().justify_center().cursor_pointer()
      .when(on, el => el.bg(t.selected)).when(!on, el => el.hover(s => s.bg(t.hover)))
      .tooltip(describe(project)).on_click(() => actions.open(project.id))
      .child(spaceMark(t, project, 12)).child(mark(t, most));
    if (on) this.pickedRow = cell;
    return withMenu(cell, { kind: "coordinator", id: project.id });
  }

  // Keeps the row in view when the user goes to it with a key.
  reveal(rows) {
    if (this.picked === this.revealed) return;
    this.revealed = this.picked;
    const at = rows.indexOf(this.pickedRow);
    if (at >= 0) this.scroll.scroll_to_item(at);
  }

  render() {
    const t = theme(), rail = isRail(), names = known();
    this.picked = picked();
    this.visible = SIDES.filter(onScreen).map(side => content(side)?.id);
    const rows = names.flatMap(name => [...(names.length > 1 ? [this.machine(t, name, rail)] : []), ...(rail ? this.cells(t, name) : this.projects(t, name))]);
    this.reveal(rows);
    return v_flex().id("projects").size_full().min_h(0).px(rail ? 0 : 8).text_size(13).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
      .on_window_mouse_up("left", (_event, cx) => {
        if (!this.from) return;
        this.from = this.over = undefined;
        cx.notify();
      })
      .on_mouse_down("right", () => actions.openMenu({ kind: "list" })).children(rows);
  }
}
