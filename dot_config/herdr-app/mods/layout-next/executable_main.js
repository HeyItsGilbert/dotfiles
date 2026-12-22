// ctrl-shift-l: the next layout, like layout.switch with no name, skipping
// layouts never wanted here. Herdr reinstalls its shipped layouts on every
// start, so deleting win98.json doesn't stick; this skips it instead.
import { View, div } from "gpui-kit";
import { layouts, shared, run, props, closeOverlay } from "herdr";

const SKIPPED = new Set(["win98"]);

export default class LayoutNext extends View {
  init() {
    const overlay = props()?.overlay;
    if (!overlay) return;
    const list = layouts().filter((l) => !SKIPPED.has(l));
    const next = list[(list.indexOf(shared("layout") ?? "main") + 1) % list.length];
    closeOverlay(overlay);
    if (next) run("layout.switch", { name: next });
  }

  render() {
    return div();
  }
}
