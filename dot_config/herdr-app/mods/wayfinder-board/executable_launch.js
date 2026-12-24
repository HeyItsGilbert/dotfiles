import { div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { theme, run, props, spaces, panes, machines, closeOverlay, checking } from "herdr";
import { loadConfig, foldersFor } from "./sources.js";
import { button, cachedCheckouts, dialog, machineName } from "./ui.js";

const inside = (path, folder) => {
  const norm = (p) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return !!path && !!folder && `${norm(path)}/`.startsWith(`${norm(folder)}/`);
};

/**
 * Asks which space runs one or more sessions, then starts them: one tab per job, named after its
 * ticket. Any space on any connected machine, or a new space on any of them. Spaces already in the
 * map's project come first.
 */
export class Launch {
  constructor(spec, cx) {
    this.spec = spec;
    this.at = 0;
    this.input = InputState.new({ placeholder: "Filter spaces and machines" });
    this.input.on("change", (_e, cx) => { this.at = 0; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.start(cx));
    this.handle = cx.focus_handle();
    this.list = ScrollHandle.new();
    this.input.focus();
    if (checking()) return;
    cx.spawn(async (cx) => {
      try { this.cfg = await loadConfig(); } catch (e) { this.error = `config.json: ${e.message ?? e}`; }
      cx.notify();
    });
  }

  rows() {
    if (!this.cfg) return [];
    const folders = foldersFor(this.spec.place, this.cfg, cachedCheckouts());
    const all = panes();
    const existing = spaces().map(s => {
      const folder = folders[s.machine ?? ""] ?? null, tabs = new Set(s.tabs.map(x => x.id));
      const here = inside(s.folder, folder) || all.some(p => tabs.has(p.tab) && inside(p.cwd, folder));
      return { id: s.id, space: s.id, label: s.name, machine: s.machine ?? "", folder, rank: here ? 0 : folder ? 2 : 4 };
    });
    const fresh = machines().filter(m => m.layout === "ready").map(m => {
      const machine = m.name ?? "", folder = folders[machine] ?? null;
      return { id: `new-${machine}`, label: `New space on ${machine || "this computer"}`, machine, folder, rank: folder ? 1 : 3 };
    });
    const words = this.input.value().toLowerCase().split(/\s+/).filter(Boolean);
    return [...existing, ...fresh].filter(r => words.every(w => `${r.label} ${machineName(r.machine)} ${r.folder ?? ""}`.toLowerCase().includes(w)))
      .sort((a, b) => a.rank - b.rank);
  }

  start(cx) {
    const row = this.rows()[this.at];
    if (!row || this.busy) return;
    this.busy = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.launch(row, cx);
        closeOverlay(props().overlay);
      } catch (e) {
        this.busy = false;
        this.error = String(e.message ?? e);
        cx.notify();
      }
    });
  }

  async launch(row, cx) {
    const { jobs, place, background } = this.spec;
    const folder = row.folder ?? undefined, focus = !background;
    const argv = (job) => [...(this.spec.agent ?? this.cfg.agent), job.prompt];
    let space = row.space, rest = this.pending ?? jobs;
    if (!space) {
      const before = new Set(spaces().map(s => s.id));
      const [first, ...others] = rest;
      run("space.new", { name: place.label, machine: row.machine, folder, tab: first.name, argv: argv(first), focus });
      rest = others;
      if (!rest.length) return;
      // The other tabs need the new space's id, which arrives with that machine's next layout.
      for (let i = 0; !space && i < 50; i++) {
        await cx.sleep(200);
        space = spaces().find(s => !before.has(s.id) && s.tabs.some(x => x.name === first.name))?.id;
      }
      if (!space) {
        this.pending = rest;
        throw new Error(`${first.name} was started, but its new space has not appeared. Pick a space for the other ${rest.length}.`);
      }
    }
    for (const job of rest) run("tab.new", { name: job.name, space, folder, argv: argv(job), focus });
  }

  key(e, cx) {
    const n = this.rows().length;
    if (e.key === "enter") this.start(cx);
    else if (n && e.key === "down") this.at = (this.at + 1) % n;
    else if (n && e.key === "up") this.at = (this.at + n - 1) % n;
    else return;
    this.list.scroll_to_item(this.at);
    cx.stop_propagation();
    cx.notify();
  }

  render() {
    const t = theme(), { title, jobs, background } = this.spec, rows = this.rows();
    this.at = Math.max(0, Math.min(this.at, rows.length - 1));
    const close = () => closeOverlay(props().overlay);
    return v_flex().id("wayfinder-launch").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().min_h(0).p(16).gap(10).bg(t.popover).text_color(t.foreground)
      .child(dialog("launch", jobs.length === 1 ? `Start “${title}”` : `Start ${title}`, close))
      .child(div().flex_none().text_size(12).text_color(t.muted).child(background ? "Each one opens in a background tab. Choose the space." : "Choose the space it opens in."))
      .child(h_flex().h(34).flex_none().px(10).gap(8).items_center().rounded(8).border_1().border_color(t.input).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(14).text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)))
      .child(v_flex().id("launch-rows").flex_1().min_h(0).gap(1).overflow_y_scrollbar().track_scroll(this.list)
        .children(rows.map((r, i) => h_flex().id(`launch-${r.id}`).flex_none().px(10).py(6).gap(10).items_center().rounded(7).cursor_pointer()
          .when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { this.at = i; this.start(cx); })
          .child(div().w(12).flex_none().text_size(13).text_color(t.accent).child(r.space ? "" : "+"))
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(div().text_size(12.8).truncate().child(r.label))
            .child(div().text_size(11).text_color(t.dim).truncate().child(r.folder ?? `${this.spec.place.label} is not checked out here`)))
          .when(!!r.space, el => el.child(div().flex_none().text_size(11).text_color(t.muted).child(machineName(r.machine))))))
        .when(!!this.cfg && !rows.length, el => el.child(div().p(10).text_size(12).text_color(t.dim).child("No space matches."))))
      .when(!!this.error, el => el.child(div().flex_none().text_size(12).text_color(t.blocked).child(this.error)))
      .child(h_flex().flex_none().gap(8).justify_end()
        .child(button("launch-cancel", "Cancel", false, close))
        .child(button("launch-go", this.busy ? "Starting…" : "Start", true, (_e, cx) => this.start(cx))));
  }
}
