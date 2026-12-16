import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { props, run, terminals, theme } from "herdr";
import * as actions from "./actions.js";
import { icon, shortcut } from "./look.js";
import { picked, shownProject } from "./places.js";
import { later, session, sessions } from "./sessions.js";

// A shortcut is about what is picked, so only its own menu names it.
const rename = id => ({ label: "Rename", icon: "square-pen", key: id === picked() && "rename", run: () => actions.rename(id) });
const close = (id, action) => ({ label: "Close", icon: "x", key: id === picked() && "close", run: () => action(id) });
const remove = id => ({ label: "Delete", icon: "trash", line: true, run: () => actions.remove(id) });

function ofSession(id) {
  const { resolved, open } = session(id), ends = [...(open ? [close(id, actions.close)] : []), remove(id)];
  if (resolved) return [{ label: "Unresolve", icon: "archive", run: () => actions.unresolve(id) }, ...ends];
  return [rename(id), { label: "Resolve", icon: "circle-check", run: () => actions.resolve(id) }, ...ends];
}

function rightClicks(terminal) {
  const toProgram = terminals().find(({ address }) => address === terminal)?.labels?.["herdr.right-click"] === "program";
  const [label, to] = toProgram ? ["Use this right-click menu", "menu"] : ["Send right-clicks to pane", "program"];
  return { label, icon: "terminal", run: () => run("terminal.right_click", { terminal, to }) };
}

const MENUS = {
  list: () => [{ label: "New project", icon: "plus", key: "new-project", run: () => actions.newProject() }],
  coordinator: id => session(id).resolved ? ofSession(id) : [
    { label: "New thread", icon: "plus", run: () => actions.newThread(id) },
    { label: "New terminal", icon: "terminal", key: id === shownProject() && "new-terminal", run: () => actions.newTerminal(id) },
    ...ofSession(id),
  ],
  thread: ofSession,
  resolved: ids => [{ label: "Delete all", icon: "trash", run: () => actions.removeResolved(ids) }],
  terminal: id => [rename(id), rightClicks(id), close(id, actions.closeTerminal)],
};

// A right-click inside a terminal says only which terminal it was.
function given({ about, target }) {
  return about ?? sessions().find(({ kind, terminal }) => terminal === target.terminal && kind !== "plain") ?? { kind: "terminal", id: target.terminal };
}

export class Menu {
  constructor(cx) {
    const { kind, id } = given(props());
    this.at = 0;
    this.items = MENUS[kind](id);
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose({ run }) {
    later(run);
    actions.dropOverlay();
  }

  key({ key }, cx) {
    const { length } = this.items;
    if (key === "down") this.at = (this.at + 1) % length;
    else if (key === "up") this.at = (this.at + length - 1) % length;
    else if (key === "enter") this.choose(this.items[this.at]);
    else return;
    cx.notify();
  }

  item(t, item, index) {
    const { label, icon: glyph, key, line } = item;
    return v_flex().flex_none()
      .when(Boolean(line), el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
      .child(h_flex().id(label).h(31).px(8).gap(9).rounded(7).items_center().text_color(t.foreground).cursor_pointer()
        .when(index === this.at, el => el.bg(t.selected)).on_click(() => this.choose(item))
        .on_mouse_move((_event, cx) => {
          if (this.at === index) return;
          this.at = index;
          cx.notify();
        })
        .child(icon(glyph).text_color(t.muted)).child(div().flex_1().child(label)).child(div().text_size(11).text_color(t.dim).child(shortcut(key))));
  }

  render() {
    const t = theme();
    return v_flex().id("menu").track_focus(this.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((event, cx) => this.key(event, cx)).children(this.items.map((item, index) => this.item(t, item, index)));
  }
}
