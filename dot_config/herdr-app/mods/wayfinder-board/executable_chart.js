import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, TextareaState, Textarea, ScrollHandle } from "gpui-base";
import { theme, props, closeOverlay, checking } from "herdr";
import { loadConfig, findCheckouts } from "./sources.js";
import { Launch } from "./launch.js";
import { button, cachedCheckouts, dialog, machineName } from "./ui.js";

/** The new-map form: a loose idea and the project it belongs to, then the space prompt. */
export class Chart {
  constructor(cx) {
    this.at = 0;
    this.checkouts = cachedCheckouts();
    this.idea = TextareaState.new({ placeholder: "What are you trying to find the way to? A loose idea is enough.", rows: 4 });
    this.idea.on("change", (_e, cx) => cx.notify());
    this.filter = InputState.new({ placeholder: "Filter projects" });
    this.filter.on("change", (_e, cx) => { this.at = 0; cx.notify(); });
    this.filter.on("submit", (_e, cx) => this.next(cx));
    this.list = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.idea.focus();
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        this.cfg = await loadConfig();
        cx.notify();
        if (!this.checkouts.length) this.checkouts = (await findCheckouts(this.cfg)).checkouts;
      } catch (e) { this.error = String(e.message ?? e); }
      cx.notify();
    });
  }

  projects() {
    if (!this.cfg) return [];
    const out = new Map(this.cfg.vaults.map(v => [`vault:${v.name}`, { label: v.name, detail: "Vault", place: { label: v.name, vault: v.name } }]));
    const repos = new Map();
    for (const c of this.checkouts) {
      const key = c.repo ?? `${c.machine}:${c.path}`, label = c.path.split("/").pop();
      const entry = repos.get(key) ?? { label, folders: [], machines: new Set(), place: c.repo ? { label, repo: c.repo } : { label, root: c.path, machine: c.machine } };
      entry.machines.add(machineName(c.machine));
      // One repo can be cloned under different folder names; any of them should find it.
      entry.folders.push(label);
      repos.set(key, entry);
    }
    for (const [key, r] of [...repos].sort((a, b) => a[1].label.localeCompare(b[1].label))) out.set(key, { ...r, detail: [...r.machines].join(", ") });
    const words = this.filter.value().toLowerCase().split(/\s+/).filter(Boolean);
    return [...out.values()].filter(r => words.every(w => `${r.label} ${r.folders?.join(" ") ?? ""} ${r.place.repo ?? ""}`.toLowerCase().includes(w)));
  }

  next(cx) {
    const project = this.projects()[this.at];
    // The idea travels as one command-line argument, so its line breaks become spaces.
    const idea = this.idea.value().replace(/\s+/g, " ").trim();
    if (!idea || !project) return;
    const short = idea.length > 40 ? `${idea.slice(0, 40).replace(/\s+\S*$/, "")}…` : idea;
    this.launch = new Launch({ title: `Chart: ${short}`, place: project.place, jobs: [{ name: `Chart: ${short}`, prompt: `/skill:wayfinder ${idea}` }] }, cx);
    cx.notify();
  }

  key(e, cx) {
    const n = this.projects().length;
    if (!n || (e.key !== "down" && e.key !== "up")) return;
    this.at = (this.at + (e.key === "down" ? 1 : n - 1)) % n;
    this.list.scroll_to_item(this.at);
    cx.stop_propagation();
    cx.notify();
  }

  render(cx) {
    if (this.launch) return this.launch.render(cx);
    const t = theme(), rows = this.projects(), close = () => closeOverlay(props().overlay);
    this.at = Math.max(0, Math.min(this.at, rows.length - 1));
    const ready = !!this.idea.value().trim() && rows.length > 0;
    const box = () => div().flex_none().px(10).rounded(8).border_1().border_color(t.input).bg(t.background);
    return v_flex().id("wayfinder-chart").track_focus(this.handle).size_full().min_h(0).p(16).gap(10).bg(t.popover).text_color(t.foreground)
      .child(dialog("chart", "Chart a new map", close))
      .child(box().py(8).child(Textarea.new(this.idea).w_full().text_size(12.8).text_color(t.foreground)))
      .child(v_flex().id("chart-projects").flex_1().min_h(0).gap(6).on_key_down((e, cx) => this.key(e, cx))
        .child(box().h(34).flex().items_center().child(Input.new(this.filter).flex_1().h_full().text_size(12.8).text_color(t.foreground)))
        .child(v_flex().id("chart-rows").flex_1().min_h(0).gap(1).overflow_y_scrollbar().track_scroll(this.list)
          .children(rows.map((r, i) => h_flex().id(`project-${i}`).flex_none().h(28).px(10).gap(8).items_center().rounded(6).cursor_pointer().text_size(12.5)
            .when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { this.at = i; cx.notify(); })
            .child(div().flex_1().min_w(0).truncate().child(r.label))
            .child(div().flex_none().text_size(11).text_color(t.dim).child(r.detail))))
          .when(!!this.cfg && !rows.length, el => el.child(div().p(10).text_size(12).text_color(t.dim).child("No project matches.")))))
      .when(!!this.error, el => el.child(div().flex_none().text_size(12).text_color(t.blocked).child(this.error)))
      .child(h_flex().flex_none().gap(8).justify_end()
        .child(button("chart-cancel", "Cancel", false, close))
        .child(button("chart-next", "Choose space", ready, (_e, cx) => this.next(cx))));
  }
}
