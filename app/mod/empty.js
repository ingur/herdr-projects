import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { props, theme } from "herdr";
import { newProject, open } from "./actions.js";
import { homePath, icon, solidButton } from "./look.js";
import { content, empty } from "./places.js";
import { machineOf, ready, sessionWord } from "./sessions.js";

export class Empty {
  constructor(cx) {
    this.place = props().place;
    this.handle = empty[this.place] = cx.focus_handle();
  }

  render() {
    const t = theme(), session = content(this.place), machine = session && machineOf(session.id);
    const page = v_flex().id("empty").track_focus(this.handle).size_full().items_center().justify_center().gap(14).px(24).text_size(13).text_color(t.muted);
    if (machine && !ready().includes(machine)) return page.child(`${machine} is not connected.`);
    if (session?.open || session?.state === "working") return page.child(icon("spinner", 16).text_color(t.dim).spin(900));
    const button = (label, action) => page.on_key_down(({ key }) => key === "enter" && action()).child(solidButton(t, "go", label, true, action));
    if (session) {
      page.child(div().max_w(420).text_center().line_height("20px").child(session.error ? homePath(session.error) : `This ${sessionWord(session)} is closed.`));
      return button(session.error ? "Open again" : "Open", () => open(session.id));
    }
    page.child(div().text_size(16).font_semibold().text_color(t.foreground).child("No projects yet"));
    return button("New project", () => newProject());
  }
}
