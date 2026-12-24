import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, props, run, openOverlay } from "herdr";
import { Board } from "./board.js";
import { Launch } from "./launch.js";
import { Chart } from "./chart.js";
import { button, icon } from "./ui.js";

// One mod, four faces: the board (docked), its title bar (props.bar), the "where should this run"
// prompt (props.launch) and the new-map form (an overlay with neither).
export default class WayfinderBoard extends View {
  init(_props, cx) {
    const p = props() ?? {};
    if (p.bar) return;
    this.face = p.launch ? new Launch(p.launch, cx) : p.overlay ? new Chart(cx) : new Board(cx);
  }

  render(cx) {
    if (this.face) return this.face.render(cx);
    const t = theme();
    return h_flex().size_full().pl(14).pr(10).gap(6).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(icon("prototype", t.accent, 14))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(t.foreground).child("Wayfinder"))
      .child(button("refresh", "Refresh", false, () => run("wayfinder-board.refresh")))
      .child(button("new-map", "New map", true, () => openOverlay({ mod: "wayfinder-board", kind: "dialog", width: 560, height: 520 })));
  }
}
