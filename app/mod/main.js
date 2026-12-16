import { View } from "gpui-kit";
import { props } from "herdr";
import { overlayClosed, overlayOpened } from "./actions.js";
import { Bar } from "./bar.js";
import { Confirm, DeleteResolved, NewProject, Rename } from "./dialogs.js";
import { Empty } from "./empty.js";
import { Head } from "./head.js";
import { Keep } from "./keep.js";
import { List } from "./list.js";
import { Menu } from "./menu.js";
import { Title } from "./title.js";

const PARTS = { keep: Keep, title: Title, list: List, head: Head, bar: Bar, empty: Empty, menu: Menu, rename: Rename, "new-project": NewProject, confirm: Confirm, "delete-resolved": DeleteResolved };

export default class Projects extends View {
  init(_options, cx) {
    // herdr opens the menu of a terminal with only a target.
    const { target, part = target ? "menu" : "list", overlay } = props() ?? {};
    this.part = new PARTS[part](cx);
    this.overlay = overlay;
    if (overlay) overlayOpened(overlay);
  }

  async close() {
    if (this.overlay) overlayClosed(this.overlay);
    await this.part.close?.();
  }

  render() { return this.part.render(); }
}
