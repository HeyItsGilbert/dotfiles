import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, spaces, shared } from "herdr";

export const SELECTED = "wayfinder-board.selected"; // { id, ticket, at }: what the board points the graph at
export const OPEN = "wayfinder-board.open";         // { rev, map }: the selected map with its tickets, drawn by the wayfinder mod
export const CHECKOUTS = "wayfinder-board.checkouts";

export const stop = (_e, cx) => cx.stop_propagation();
export const tint = (color, alpha) => /^#[0-9a-f]{6}$/i.test(color ?? "") ? color + alpha : color;
export const icon = (name, color, size = 12) => svg(`mods/wayfinder/icons/${name}.svg`).size(size).flex_none().text_color(color);

export function button(id, label, primary, onClick, glyph) {
  const t = theme(), fg = primary ? t.solid_foreground : t.foreground;
  return h_flex().id(id).flex_none().h(24).px(9).gap(5).items_center().rounded(6).text_size(11.5).cursor_pointer()
    .bg(primary ? t.solid : t.raised).text_color(fg).hover(s => s.opacity(0.85))
    .on_mouse_down("left", stop).on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })
    .when(!!glyph, el => el.child(icon(glyph, fg, 11))).child(label);
}

export const machineName = (machine) => machine || "This computer";

/** Named tabs by name, bare or as "<space> / <tab>": how a ticket finds its session. */
export function tabsByName() {
  const out = new Map();
  for (const s of spaces()) for (const tab of s.tabs) if (tab.named) {
    out.set(tab.name, tab);
    out.set(`${s.name} / ${tab.name}`, tab);
  }
  return out;
}

export const cachedCheckouts = () => shared(CHECKOUTS) ?? [];

export const dialog = (id, title, onClose) => {
  const t = theme();
  return h_flex().flex_none().items_center().gap(8)
    .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().child(title))
    .child(div().id(`${id}-esc`).flex_none().px(6).py(2).rounded(5).text_size(11).text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(onClose).child("Esc"));
};
