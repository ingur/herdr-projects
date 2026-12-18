import { h_flex } from "gpui-base";
import { theme } from "herdr";
import { newProject } from "./actions.js";
import { button, icon } from "./look.js";
import { isRail } from "./places.js";

export class Title {
  render() {
    const t = theme(), add = button(t, "new-project", icon("plus", 14), "New project", () => newProject());
    if (isRail()) return h_flex().size_full().justify_center().items_center().child(add);
    return h_flex().size_full().pl(16).pr(16).items_center().justify_between().text_size(11.5).text_color(t.dim).child("Projects")
      .child(h_flex().w(14).flex_none().items_center().justify_center().child(add));
  }
}
