import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, agents, shared, setShared, openOverlay, nextCommand, watchFolder, checking, window } from "herdr";
import { loadConfig, findCheckouts, loadVaults, loadGitHub, loadScratch, vaultFolders } from "./sources.js";
import { SELECTED, OPEN, CHECKOUTS, stop, tint, icon, button, tabsByName, cachedCheckouts, machineName } from "./ui.js";

const GITHUB_MS = 60 * 1000, CHECKOUTS_MS = 10 * 60 * 1000;
const SOURCES = ["Vault", "GitHub", ".scratch"];

/** Maps with something to take first, then ones waiting on work, then ones with nothing left open. */
const weight = (map) => {
  const open = map.tickets.filter(x => x.tagged && x.state !== "resolved" && x.state !== "out-of-scope");
  return open.some(x => x.state === "frontier") ? 0 : open.length ? 1 : 2;
};

export function launch(title, place, tickets, background = false) {
  openOverlay({ mod: "wayfinder-board", kind: "dialog", width: 560, height: 520, props: {
    launch: { title, place, background, jobs: tickets.map(x => ({ name: x.name, prompt: x.prompt })) } } });
}

export class Board {
  constructor(cx) {
    this.parts = {}; this.errors = {}; this.maps = [];
    if (checking()) return;
    cx.spawn(async (cx) => {
      try { this.cfg = await loadConfig(); }
      catch (e) { this.errors["config.json"] = String(e.message ?? e); cx.notify(); return; }
      cx.spawn(cx => this.watchVaults(cx));
      cx.spawn(async (cx) => {
        for (;;) {
          await this.load("GitHub", () => loadGitHub(this.cfg), cx);
          await cx.sleep(GITHUB_MS);
          while (window()?.visible === false) await cx.sleep(2000);
        }
      });
      cx.spawn(async (cx) => { for (;;) { await this.loadCheckouts(cx); await cx.sleep(CHECKOUTS_MS); } });
    });
    cx.spawn(async (cx) => { for (;;) if (await nextCommand() === "refresh" && this.cfg) this.refresh(cx); });
  }

  refresh(cx) {
    this.refreshing = true;
    cx.notify();
    cx.spawn(async (cx) => {
      await Promise.all([
        this.load("Vault", () => loadVaults(this.cfg), cx),
        this.load("GitHub", () => loadGitHub(this.cfg), cx),
        this.loadCheckouts(cx),
      ]);
      this.refreshing = false;
      cx.notify();
    });
  }

  async watchVaults(cx) {
    for (;;) {
      await this.load("Vault", () => loadVaults(this.cfg), cx);
      const watches = vaultFolders(this.cfg).map(watchFolder);
      if (!watches.length) return;
      await Promise.race(watches).catch(() => cx.sleep(30000));
      for (const w of watches) w.cancel();
      // Sync tools and editors write in bursts.
      await cx.sleep(400);
    }
  }

  async loadCheckouts(cx) {
    const { checkouts, failed } = await findCheckouts(this.cfg);
    // An unreachable machine keeps the folders it had, so its spaces can still be offered later.
    const all = [...checkouts, ...cachedCheckouts().filter(c => failed.includes(c.machine))];
    if (JSON.stringify(all) !== JSON.stringify(cachedCheckouts())) setShared(CHECKOUTS, all);
    if (failed.length) this.errors.Checkouts = `could not read ${failed.map(machineName).join(", ")}`;
    else delete this.errors.Checkouts;
    await this.load(".scratch", () => loadScratch(checkouts), cx);
  }

  /** Loads one tracker; a failing one keeps its last maps and says why. */
  async load(source, fn, cx) {
    try { this.parts[source] = await fn(); delete this.errors[source]; }
    catch (e) { this.errors[source] = String(e.message ?? e); }
    this.maps = Object.values(this.parts).flat().sort((a, b) => weight(a) - weight(b) || a.name.localeCompare(b.name));
    this.loaded = true;
    this.publish();
    cx.notify();
  }

  current() {
    const id = shared(SELECTED)?.id;
    return this.maps.find(m => m.id === id) ?? this.maps.find(m => m.tickets.some(x => x.tagged && x.state === "frontier")) ?? this.maps[0] ?? null;
  }

  publish() {
    const map = this.current(), id = shared(SELECTED)?.id;
    // Until every tracker has answered, a remembered map that isn't here yet may still be coming.
    const settled = SOURCES.every(s => s in this.parts || s in this.errors);
    if (id && map?.id !== id && !settled) return;
    if (!settled && !map) return;
    if (JSON.stringify(map) !== JSON.stringify(shared(OPEN)?.map)) setShared(OPEN, { rev: Date.now(), map });
  }

  select(map, ticket) {
    setShared(SELECTED, { id: map.id, ticket: ticket?.name ?? null, at: Date.now() });
    this.publish();
  }

  render() {
    const t = theme(), tabs = tabsByName(), current = this.current();
    const live = [], claimed = [], takeable = [];
    for (const map of this.maps) for (const x of map.tickets) {
      if (!x.tagged || x.state === "resolved" || x.state === "out-of-scope") continue;
      const tab = tabs.get(x.claimedBy) ?? tabs.get(x.name);
      if (tab) live.push({ map, x, tab });
      else if (x.state === "claimed") claimed.push({ map, x });
      else if (x.state === "frontier") takeable.push({ map, x });
    }
    // Sessions waiting on an answer come first.
    const waiting = (tab) => !!tab.status && tab.status !== "working";
    live.sort((a, b) => waiting(b.tab) - waiting(a.tab));

    const heading = (text, count) => h_flex().flex_none().px(12).pt(14).pb(5).gap(6).text_size(11).font_semibold().text_color(t.muted)
      .child(text).when(count > 0, el => el.child(div().text_color(t.dim).child(String(count))));
    const quiet = (text) => div().px(12).py(4).text_size(12).text_color(t.dim).child(text);
    const row = (id, on, onClick) => h_flex().id(id).flex_none().mx(6).px(8).py(6).gap(8).items_center().rounded(7).cursor_pointer()
      .when(on, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).on_mouse_down("left", stop).on_click(onClick);
    const picked = shared(SELECTED);
    const ticketRow = ({ map, x }, glyph, detail, action) => row(`t-${map.id}-${x.n}`, picked?.id === map.id && picked?.ticket === x.name, () => this.select(map, x))
      .child(glyph)
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(12.5).text_color(t.foreground).child(x.name))
        .child(div().text_size(11).text_color(t.dim).truncate().child(detail)))
      .child(action);
    const kind = (x) => x.type === "research" ? "research, runs unattended" : x.type;

    const board = v_flex().id("wayfinder-board").size_full().min_h(0).bg(t.chrome).text_color(t.foreground).overflow_y_scrollbar().pb(12)
      .children(Object.entries(this.errors).map(([source, message]) => h_flex().flex_none().mx(12).mt(10).p(8).gap(6).items_start().rounded(6)
        .bg(tint(t.blocked, "1f")).text_size(11.5).text_color(t.foreground).child(icon("alert", t.blocked)).child(div().flex_1().min_w(0).child(`${source}: ${message}`))));
    if (this.errors["config.json"]) return board;
    return board
      .when(live.length > 0, el => el.child(heading("Sessions", live.length)).children(live.map(s => {
        const needsYou = waiting(s.tab), color = needsYou ? t.ansi6 : t.working;
        return ticketRow(s, needsYou ? icon("attention", color, 13) : div().size(8).mx(2).rounded_full().flex_none().bg(color).loop("opacity", { from: 0.3, to: 1, period: 1400 }),
          `${needsYou ? "Needs you" : s.tab.status ? "Working" : "Session open"} · ${s.map.name}`,
          button(`go-${s.map.id}-${s.x.n}`, "Open", false, () => {
            const agent = agents().find(a => a.tab === s.tab.id);
            if (agent) run("agent.focus", { terminal: agent.address }); else run("tab.select", { id: s.tab.id });
          }));
      })))
      .child(heading("Takeable", takeable.length))
      .when(!this.loaded, el => el.child(quiet("Loading maps…")))
      .when(this.loaded && !takeable.length, el => el.child(quiet("Nothing is unblocked right now.")))
      .children(takeable.map(s => ticketRow(s, icon(s.x.type, t.accent, 13), `${kind(s.x)} · ${s.map.name}`,
        button(`start-${s.map.id}-${s.x.n}`, "Start", true, () => launch(s.x.name, s.map.place, [s.x])))))
      .when(claimed.length > 0, el => el.child(heading("Claimed, no session open", claimed.length)).children(claimed.map(s =>
        ticketRow(s, icon(s.x.type, t.muted, 13), `${s.x.assignee ? `${s.x.assignee} · ` : ""}${s.map.name}`,
          button(`resume-${s.map.id}-${s.x.n}`, "Resume", false, () => launch(s.x.name, s.map.place, [s.x]))))))
      .child(heading("Maps", this.maps.length))
      .children(this.maps.map(map => this.mapRow(t, map, row, map.id === current?.id, takeable, tabs)))
      .when(this.refreshing, el => el.child(quiet("Refreshing…")));
  }

  mapRow(t, map, row, on, takeable, tabs) {
    const tickets = map.tickets.filter(x => x.tagged && x.state !== "out-of-scope");
    const resolved = tickets.filter(x => x.state === "resolved").length;
    const count = (state) => tickets.filter(x => x.state === state).length;
    const research = takeable.filter(s => s.map === map && s.x.type === "research" && !tabs.has(s.x.name)).map(s => s.x);
    const open = [["frontier", "unblocked"], ["claimed", "claimed"], ["blocked", "blocked"]].map(([state, word]) => [count(state), word]).filter(([n]) => n).map(([n, word]) => `${n} ${word}`);
    const summary = !tickets.length ? "No tickets charted yet"
      : resolved === tickets.length ? "All tickets resolved, map still open"
      : open.join(" · ");
    return row(`m-${map.id}`, on, () => this.select(map, null)).items_start()
      .child(v_flex().flex_1().min_w(0).gap(4)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).text_size(12.5).child(map.name))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(`${resolved}/${tickets.length}`)))
        .child(div().h(3).w_full().rounded(2).bg(t.raised)
          .when(resolved > 0, el => el.child(div().h_full().rounded(2).bg(t.ansi2).w(`${Math.round(resolved / tickets.length * 100)}%`))))
        .child(div().text_size(11).text_color(t.dim).child(`${map.source} · ${summary}`))
        .when(!!map.note, el => el.child(div().text_size(11).text_color(t.dim).child(map.note)))
        .when(research.length > 0, el => el.child(h_flex().pt(2).child(
          button(`research-${map.id}`, `Start ${research.length} research ticket${research.length === 1 ? "" : "s"}`, false, () => launch(`${research.length} research tickets`, map.place, research, true), "research")))));
  }
}
