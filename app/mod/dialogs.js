import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { pickFolder, props, theme } from "herdr";
import { deleteResolved, dropOverlay, end, endTerminal, open, retitle } from "./actions.js";
import { button, counted, homePath, icon, solidButton } from "./look.js";
import { shownProject, titleOf } from "./places.js";
import { control, later, machineOf, refresh, report, session, sessionWord, threadsOf } from "./sessions.js";

function frame(t, dialog, title, label, body) {
  return v_flex().id("dialog").track_focus(dialog.handle).w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground).text_size(13)
    .on_key_down(({ key }, cx) => {
      if (key === "enter") dialog.submit();
      else if (key === "tab") dialog.next?.();
      else return;
      cx.stop_propagation();
    })
    .child(h_flex().items_center().child(div().flex_1().min_w(0).text_size(15).font_semibold().child(title)).child(div().text_size(11).text_color(t.dim).child("Esc")))
    .children(body)
    .children(dialog.error ? [div().pt(10).text_color(t.blocked).child(homePath(dialog.error))] : [])
    .child(h_flex().pt(20).gap(8).justify_end().child(solidButton(t, "cancel", "Cancel", false, dropOverlay)).child(solidButton(t, "submit", label, true, () => dialog.submit())));
}

const note = (t, text) => div().pt(12).line_height("20px").text_color(t.muted).child(text);
const label = (t, text) => div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child(text);

class Field {
  constructor(value, start = value.length) {
    this.input = InputState.new({ value });
    this.input.set_selected_range({ start, end: value.length });
    for (const event of ["focus", "blur"]) this.input.on(event, (_event, cx) => { this.focused = event === "focus"; cx.notify(); });
  }

  get value() { return this.input.value().trim(); }

  render(t) {
    return Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(this.focused ? t.accent : t.input)
      .bg(t.background).text_size(12.8).text_color(t.foreground);
  }
}

export class Rename {
  constructor(cx) {
    this.handle = cx.focus_handle();
    this.notify = () => cx.notify();
    this.name = new Field(titleOf(props().id), 0);
    this.name.input.focus();
  }

  async submit() {
    try {
      if (this.name.value) await retitle(props().id, this.name.value);
      dropOverlay();
    } catch (error) {
      this.error = error.message;
      this.notify();
    }
  }

  render() {
    const t = theme(), found = session(props().id);
    return frame(t, this, `Rename ${found ? sessionWord(found) : "terminal"}`, "Save", [label(t, "Title"), this.name.render(t)]);
  }
}

export class NewProject {
  constructor(cx) {
    this.machine = props().machine ?? null;
    const near = machineOf(shownProject()) === this.machine ? session(shownProject())?.folder.replace(/[^/]+$/, "") : undefined;
    this.handle = cx.focus_handle();
    this.notify = () => cx.notify();
    this.name = new Field("");
    this.folder = new Field(homePath(near ?? "~/"));
    this.name.input.focus();
  }

  next() { (this.name.focused ? this.folder : this.name).input.focus(); }

  async pick() {
    const folder = await pickFolder({ prompt: "Choose" });
    if (folder) this.folder.input.set_value(homePath(folder));
  }

  async submit() {
    if (this.creating) return;
    if (!this.name.value) {
      this.name.input.focus();
      return;
    }
    this.creating = true;
    const folder = this.folder.value.replace(/(.)\/$/, "$1");
    try {
      const { id } = await control("create-project", { title: this.name.value, folder }, this.machine);
      later(() => refresh().then(() => open(id)).catch(report));
      dropOverlay();
    } catch (error) {
      this.creating = false;
      this.error = error.message;
      this.notify();
    }
  }

  render() {
    const t = theme(), pick = button(t, "pick", icon("folder", 15), "Choose a folder", () => this.pick());
    return frame(t, this, this.machine ? `New project on ${this.machine}` : "New project", "Create", [
      label(t, "Title"), this.name.render(t),
      label(t, "Folder"), h_flex().gap(6).items_center().child(div().flex_1().child(this.folder.render(t))).when(!this.machine, el => el.child(pick)),
    ]);
  }
}

function deleting(ids) {
  const threads = ids.some(id => threadsOf(id).length) ? `also deletes ${ids.length === 1 ? "its" : "their"} threads and ` : "";
  return `This ${threads}can't be undone. Your files won't be deleted.`;
}

const ENDINGS = { close: "Close", resolve: "Resolve", delete: "Delete", end: "Close" };

export class Confirm {
  constructor(cx) {
    this.session = session(props().id);
    this.title = titleOf(props().id);
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  submit() {
    const { action, id } = props();
    later(() => this.session ? end(action, id) : endTerminal(id));
    dropOverlay();
  }

  about() {
    const { action, id } = props();
    if (!this.session) return "It's still running and will be stopped.";
    if (action === "delete") return deleting([id]);
    return [this.session, ...threadsOf(id)].some(({ state }) => state === "working") ? "Any work in progress will be stopped." : "You can reopen it at any time.";
  }

  render() {
    const t = theme(), label = ENDINGS[props().action];
    return frame(t, this, `${label} ${this.title}?`, label, [note(t, this.about())]);
  }
}

export class DeleteResolved {
  constructor(cx) {
    this.word = sessionWord(session(props().ids[0]));
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  submit() {
    const { ids } = props();
    later(() => deleteResolved(ids));
    dropOverlay();
  }

  render() {
    const t = theme(), { ids } = props();
    return frame(t, this, `Delete ${counted(ids.length, `resolved ${this.word}`)}?`, "Delete", [note(t, deleting(ids))]);
  }
}
