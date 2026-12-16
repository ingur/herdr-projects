import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme } from "herdr";
import { newTerminal, openMenu, toggleTerminal } from "./actions.js";
import { button, icon } from "./look.js";
import { content, onScreen, paneOf, pickedPlace, shownProject, terminalsOf, titleOf } from "./places.js";

// The second terminal with the same name gets a 2.
function named(terminals) {
  const seen = {};
  return terminals.map(terminal => {
    const name = titleOf(terminal), count = seen[name] = (seen[name] ?? 0) + 1;
    return { terminal, name: count > 1 ? `${name} ${count}` : name };
  });
}

// The terminals of the project, at the bottom edge whether one is open or not.
export class Bar {
  name(t, { terminal, name }) {
    const open = onScreen("terminal") && content("terminal") === terminal;
    const color = open ? pickedPlace() === "terminal" ? t.foreground : t.muted : t.dim;
    return h_flex().id(terminal).h(24).px(8).gap(6).min_w(0).max_w(180).rounded(6).items_center().cursor_pointer().text_color(color)
      .when(open, el => el.bg(t.selected)).when(!open, el => el.hover(s => s.bg(t.hover)))
      .on_click(() => toggleTerminal(terminal)).on_mouse_down("right", () => openMenu({ kind: "terminal", id: terminal }))
      .child(div().min_w(0).truncate().child(name))
      .when(!paneOf(terminal).program.shell, el => el.child(div().size(6).flex_none().rounded_full().bg(t.ansi2)));
  }

  render() {
    const t = theme(), project = shownProject(), open = onScreen("terminal"), bar = h_flex().id("bar").size_full().pl(16).pr(8).gap(8).items_center().text_size(12.5);
    if (!project) return bar;
    return bar.child(icon("terminal", 13).text_color(t.dim))
      .child(h_flex().min_w(0).gap(2).children(named(terminalsOf(project).map(({ terminal }) => terminal)).map(each => this.name(t, each)))
        .child(button(t, "new-terminal", icon("plus", 13), "New terminal", () => newTerminal(project))))
      .child(div().flex_1())
      .child(button(t, "terminal", icon(open ? "chevron-down" : "chevron-up"), `${open ? "Hide" : "Show"} terminal`, () => toggleTerminal()));
  }
}
