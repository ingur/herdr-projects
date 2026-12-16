import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { home, keys, layoutOptions, shared, window } from "herdr";

export const MOD = "projects";
const OWN = ["trash", "chevron-up"];
export const icon = (name, size = 14) => svg(`mods/${OWN.includes(name) ? MOD : "workspace-chrome"}/${name}.svg`).size(size).flex_none();

// A project has the color of its space in herdr.
const UNDER_LETTER = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
export const COLORS = Object.keys(UNDER_LETTER), SPACE_COLORS = "space.colors";

export function spaceMark(t, { title, space }, size = 9) {
  const color = shared(SPACE_COLORS)?.[space] ?? COLORS[0];
  if (layoutOptions().space_marks !== "letter") return h_flex().w(15).flex_none().justify_center().child(div().size(size).rounded(size / 3).bg(t[color] ?? color));
  return h_flex().size(18).flex_none().items_center().justify_center().rounded(5).bg(UNDER_LETTER[color] ?? color)
    .text_size(10.5).font_bold().text_color("#ffffff").child([...title][0].toUpperCase());
}

const URGENCY = { blocked: 4, failed: 4, working: 2, idle: 1 };

function urgency({ state, news }) {
  const found = URGENCY[state] ?? 0;
  return news && found < 4 ? 3 : found;
}

export const needsYou = session => urgency(session) > 2;
export const mostUrgent = sessions => sessions.reduce((most, session) => urgency(session) > urgency(most) ? session : most, sessions[0]);

export function mark(t, session) {
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  switch (urgency(session)) {
    case 4: return slot.child(h_flex().h(18).px(4).items_center().rounded(5).bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child("!"));
    case 3: return slot.child(div().size(7).rounded_full().bg(t.done));
    case 2: return slot.child(icon("spinner", 12).text_color(t.working).spin(900));
    case 1: return slot.child(div().size(7).rounded_full().border(1.5).border_color(t.idle));
    default: return slot.when(session.resolved, el => el.child(icon("check", 12).text_color(t.dim)));
  }
}

const NAMES = { ctrl: "Ctrl", alt: "Alt", shift: "⇧", cmd: "⌘" };

export function shortcut(command) {
  const bound = keys().find(({ section, action }) => section === "layout:Projects" && action === `projects.${command}`);
  return bound?.keys.split("-").map(part => NAMES[part] ?? part.toUpperCase()).join(window()?.platform === "macos" ? "" : " ") ?? "";
}

export const homePath = text => text.replaceAll(home(), "~");
export const counted = (count, what) => `${count} ${what}${count === 1 ? "" : "s"}`;

export function age(since) {
  const minutes = Math.floor((Date.now() - since) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}

const capital = text => text[0].toUpperCase() + text.slice(1);

// The first line of a message, without its Markdown.
function firstLine(text = "") {
  const line = (text.split("\n").find(line => line.trim() && !line.startsWith("```")) ?? "").trim().replace(/\*\*|`|^#+ /g, "");
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

export function describe({ title, state, running, error, last, folder }) {
  return [title, folder, capital(state), running.length && `Running: ${running.join(", ")}`, firstLine(error ?? last)].filter(Boolean).map(homePath).join("\n");
}

const stop = (_event, cx) => cx.stop_propagation();

export const button = (t, id, glyph, label, action) => h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
  .text_color(t.dim).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(label)
  .on_mouse_down("left", stop).on_click(action).child(glyph);

export const solidButton = (t, id, label, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
  .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
  .text_size(12.5).font_medium().cursor_pointer().hover(s => s.opacity(0.88)).on_click(action).child(label);
