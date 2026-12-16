import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, layout, props, run, settings, theme, window } from "herdr";
import { openMenu } from "./actions.js";
import { button, icon, mark } from "./look.js";
import { content, contents, folderName, hasSide, node, onScreen, panel, pickedPlace, shownSides, titleOf, togglePanel, toggleSide } from "./places.js";

const windowButton = (t, command, glyph, label) =>
  button(t, command, svg(`mods/tabs/win-${glyph}.svg`).size(14), label, () => run(command)).size(22).rounded_full().bg(t.raised).text_color(t.muted);

const PANELS = { files: ["Files", "file"], changes: ["Changes", "changes"] };

// The title bar of a side. Its buttons are for the window: those for the left side are always first in the row, those for the right side last.
export class Head {
  constructor() { this.side = props().place; }

  // Room for the buttons that macOS draws itself.
  lights() {
    const { platform, fullscreen } = window() ?? {}, { hidden, size } = node("sidebar");
    if (platform !== "macos" || fullscreen) return 0;
    return (layout().traffic_lights[0] + 64) / settings().zoom - (hidden ? 0 : size.px);
  }

  windowButtons(t) {
    const [glyph, label] = window().maximized ? ["restore", "Restore"] : ["max", "Maximize"];
    return h_flex().ml(8).gap(8).flex_none().child(windowButton(t, "window.minimize", "min", "Minimize"))
      .child(windowButton(t, "window.maximize", glyph, label)).child(windowButton(t, "window.close", "close", "Close window"));
  }

  arrow(t, side, name, towards, back) {
    const shown = shownSides().includes(side), works = hasSide(shown ? (side === "thread" ? "coordinator" : "thread") : side);
    return button(t, `side-${side}`, icon(`chevron-${shown ? towards : back}`), `${shown ? "Hide" : "Show"} ${name}`, () => toggleSide(side))
      .when(!works, el => el.opacity(0.35));
  }

  panelButton(t, name) {
    const [label, glyph] = PANELS[name], on = onScreen("thread") && panel() === name;
    return button(t, name, svg(`mods/${name}/${glyph}.svg`).size(14), on ? `Hide ${label}` : label, () => togglePanel(name))
      .when(on, el => el.bg(t.selected).text_color(t.foreground));
  }

  render() {
    const t = theme(), { side } = this, sides = shownSides(), first = sides[0] === side, last = sides.at(-1) === side;
    const found = content(side), covered = side === "thread" && panel(), restore = first && node("sidebar").hidden;
    const title = covered ? folderName(focused()?.cwd ?? contents().coordinator?.folder) : titleOf(found?.id);
    return h_flex().id("head").size_full().pl(first ? Math.max(8, this.lights()) : 16).pr(8).gap(8).items_center().text_size(12.5)
      .when(Boolean(found) && !covered, el => el.on_mouse_down("right", () => openMenu({ kind: side, id: found.id })))
      .when(restore, el => el.child(button(t, "show-sidebar", icon("sidebar", 15), "Show sidebar", () => run("layout.show", { id: "sidebar" })).size(28).text_color(t.muted)))
      .when(first && Boolean(contents().coordinator), el => el.child(this.arrow(t, "coordinator", "left", "left", "right")))
      .when(Boolean(covered), el => el.child(icon("folder", 13).text_color(t.dim)))
      .child(div().min_w(0).truncate().font_medium().text_color(pickedPlace() === side ? t.foreground : t.dim).child(title))
      .when(Boolean(found) && !covered, el => el.child(mark(t, found)))
      .when(Boolean(found?.resolved) && !covered, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child("resolved")))
      .child(div().flex_1())
      .when(last && Boolean(found ?? covered), el => el.child(h_flex().flex_none().gap(2)
        .child(this.panelButton(t, "files")).child(this.panelButton(t, "changes")).child(this.arrow(t, "thread", "right", "right", "left"))))
      .when(last && Boolean(window()?.buttons), el => el.child(this.windowButtons(t)));
  }
}
