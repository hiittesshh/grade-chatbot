/* Small vanilla JS: decisions without reloads, tabs/search, the side panel, notes, and the add-candidates run. */
(function () {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const LABEL = { shortlisted: "shortlisted", maybe: "marked maybe", rejected: "rejected", null: "moved back to review" };

  async function post(url, body) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.ok === false) throw new Error(data.error || "Something went wrong. Try again.");
    return data;
  }

  let toastTimer;
  function toast(text, undo) {
    const t = $(".toast");
    t.innerHTML = "";
    const span = document.createElement("span");
    span.textContent = text;
    t.appendChild(span);
    if (undo) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "Undo";
      b.onclick = () => { t.hidden = true; undo(); };
      t.appendChild(b);
    }
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
  }

  /* ------------------------------------------------------------------ board */
  const Board = {
    tab: "all",
    init(tab) {
      this.tab = tab || "all";
      $$(".tab").forEach(b => b.addEventListener("click", () => this.setTab(b.dataset.tab)));
      const q = $("[data-search]");
      if (q) q.addEventListener("input", () => this.filter());
      const list = $("[data-cards]");
      if (list) {
        list.addEventListener("click", e => {
          const btn = e.target.closest("[data-decide]");
          const card = e.target.closest(".card");
          if (!card) return;
          if (btn) { e.stopPropagation(); this.decide(card.dataset.key, btn.dataset.decide); return; }
          this.open(card.dataset.key);
        });
        list.addEventListener("keydown", e => {
          const card = e.target.closest(".card");
          if (card && e.target === card && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); this.open(card.dataset.key); }
        });
      }
      $("[data-scrim]") && $("[data-scrim]").addEventListener("click", () => this.close());
      document.addEventListener("keydown", e => { if (e.key === "Escape") this.close(); });
      const drawer = $("[data-drawer]");
      if (drawer) drawer.addEventListener("click", e => {
        if (e.target.closest("[data-close]")) return this.close();
        const btn = e.target.closest("[data-decide]");
        if (btn) this.decide($("[data-panel]").dataset.key, btn.dataset.decide);
      });
      this.filter();
      const c = new URLSearchParams(location.search).get("c");
      if (c) this.open(c);
    },
    setTab(tab) {
      this.tab = tab;
      $$(".tab").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
      const u = new URL(location.href);
      if (tab === "all") u.searchParams.delete("tab"); else u.searchParams.set("tab", tab);
      history.replaceState(null, "", u);
      this.filter();
    },
    matches(card) {
      const q = ($("[data-search]") || {}).value || "";
      const okTab = this.tab === "all" || card.dataset.status === this.tab;
      return okTab && (!q.trim() || card.dataset.search.includes(q.trim().toLowerCase()));
    },
    filter() {
      let shown = 0;
      $$(".card").forEach(c => { const m = this.matches(c); c.hidden = !m; c.classList.remove("leaving"); if (m) shown++; });
      const empty = $("[data-empty-tab]");
      if (!empty) return;
      const msg = { review: "Everyone has a decision. Nice work.", shortlisted: "No one shortlisted yet.",
                    maybe: "No one marked maybe.", rejected: "No one rejected.", all: "No candidates." };
      const q = (($("[data-search]") || {}).value || "").trim();
      empty.textContent = q ? `No one matches “${q}”.` : msg[this.tab];
      empty.hidden = shown > 0;
    },
    async decide(key, status) {
      const card = $$(".card").find(c => c.dataset.key === key);
      const panel = $("[data-panel]");
      const prev = card ? card.dataset.status : (panel ? panel.dataset.status : "review");
      const next = prev === status ? null : status;          // pressing the active choice clears it
      const name = card ? $(".name", card).textContent : ($("#panel-name") || {}).textContent;
      const btns = $$("[data-decide]").filter(b => (b.closest(".card") || b.closest("[data-panel]")).dataset.key === key);
      btns.forEach(b => (b.disabled = true));
      try {
        const res = await post("/api/decision", { key, status: next });
        this.apply(key, next, res.counts);
        const back = prev === "review" ? null : prev;      // undo restores exactly the previous state
        toast(`${name} ${LABEL[next]}.`, async () => {
          const r2 = await post("/api/decision", { key, status: back });
          this.apply(key, back, r2.counts);
        });
      } catch (err) {
        toast(err.message);
      } finally {
        btns.forEach(b => (b.disabled = false));
      }
    },
    apply(key, status, counts) {
      const st = status || "review";
      const targets = $$(".card").filter(c => c.dataset.key === key);
      const panel = $("[data-panel]");
      if (panel && panel.dataset.key === key) targets.push(panel);
      targets.forEach(t => {
        t.dataset.status = st;
        $$("[data-decide]", t).forEach(b => b.setAttribute("aria-pressed", String(b.dataset.decide === status)));
      });
      if (counts) {
        Object.entries(counts).forEach(([k, v]) => { const el = $(`[data-count="${k}"]`); if (el) el.textContent = v; });
        const h = $("[data-count-header]"); if (h) h.textContent = counts.shortlisted;
      }
      const names = { shortlisted: "Shortlisted", maybe: "Maybe", rejected: "Rejected" };
      $$("tr[data-row]").filter(r => r.dataset.key === key).forEach(r => { $("[data-decision]", r).textContent = names[status] || "To review"; });
      const card = $$(".card").find(c => c.dataset.key === key);
      if (card && !this.matches(card)) {
        card.classList.add("leaving");
        setTimeout(() => this.filter(), 260);
      } else this.filter();
    },
    async open(key) {
      const drawer = $("[data-drawer]"), body = $("[data-drawer-body]");
      if (!drawer) return;
      const r = await fetch("/panel?key=" + encodeURIComponent(key));
      body.innerHTML = await r.text();
      $("[data-scrim]").hidden = false;
      drawer.classList.add("open");
      drawer.setAttribute("aria-hidden", "false");
      drawer.scrollTop = 0;
      drawer.focus();
      const u = new URL(location.href); u.searchParams.set("c", key); history.replaceState(null, "", u);
      this.bindNote(key);
    },
    close() {
      const drawer = $("[data-drawer]");
      if (!drawer || !drawer.classList.contains("open")) return;
      drawer.classList.remove("open");
      drawer.setAttribute("aria-hidden", "true");
      $("[data-scrim]").hidden = true;
      const u = new URL(location.href); u.searchParams.delete("c"); history.replaceState(null, "", u);
      const card = $$(".card").find(c => c.dataset.key === ($("[data-panel]") || {}).dataset?.key);
      if (card) card.focus();
    },
    bindNote(key) {
      const ta = $("[data-note]"), state = $("[data-note-state]");
      if (!ta) return;
      let timer, last = ta.value;
      const save = async () => {
        if (ta.value === last) return;
        try { await post("/api/note", { key, note: ta.value }); last = ta.value; state.textContent = "Saved."; }
        catch (err) { state.textContent = err.message; }
      };
      ta.addEventListener("input", () => { state.textContent = "Saving…"; clearTimeout(timer); timer = setTimeout(save, 700); });
      ta.addEventListener("blur", save);
    },
  };

  /* ------------------------------------------------------------------ table view: sort by header, search, open panel */
  const Grid = {
    sorted: { col: null, dir: 1 },
    init() {
      const table = $("[data-grid]");
      if (!table) return;
      this.table = table;
      $$("[data-sort-col]", table).forEach(b => b.addEventListener("click", () => this.sort(+b.dataset.sortCol)));
      table.tBodies[0].addEventListener("click", e => {
        const a = e.target.closest("[data-open]");
        if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        window.Board.open(a.closest("tr").dataset.key);
      });
      const q = $("[data-table-search]");
      if (q) q.addEventListener("input", () => {
        const s = q.value.trim().toLowerCase();
        let shown = 0;
        $$("tr[data-row]", table).forEach(r => { const m = !s || r.dataset.search.includes(s); r.hidden = !m; if (m) shown++; });
        $("[data-empty-table]").hidden = shown > 0;
      });
    },
    sort(col) {
      const th = $$("thead th", this.table)[col];
      const numeric = th.dataset.kind === "num";
      this.sorted = { col, dir: this.sorted.col === col ? -this.sorted.dir : 1 };
      const dir = this.sorted.dir;
      const body = this.table.tBodies[0];
      const rows = $$("tr[data-row]", body);
      const val = r => r.cells[col].dataset.sort;
      rows.sort((a, b) => {
        const x = val(a), y = val(b);
        if (x === "" && y === "") return 0;
        if (x === "") return 1;                    // missing values always last
        if (y === "") return -1;
        const c = numeric ? parseFloat(x) - parseFloat(y) : x.localeCompare(y, undefined, { sensitivity: "base" });
        return c * dir;
      });
      rows.forEach(r => body.appendChild(r));
      $$("thead th", this.table).forEach(h => h.setAttribute("aria-sort", "none"));
      th.setAttribute("aria-sort", dir === 1 ? "ascending" : "descending");
    },
  };

  /* ------------------------------------------------------------------ add candidates */
  const Add = {
    file: null,
    init(running) {
      const input = $("[data-file]"), drop = $("[data-drop]");
      if (!input) return;
      input.addEventListener("change", () => input.files[0] && this.preview(input.files[0]));
      ["dragenter", "dragover"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
      ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("over"); }));
      drop.addEventListener("drop", e => e.dataTransfer.files[0] && this.preview(e.dataTransfer.files[0]));
      $$("[data-reset]").forEach(b => b.addEventListener("click", () => this.reset()));
      $("[data-run]").addEventListener("click", () => this.run());
      if (running) { this.show("progress"); this.poll(running.id); }
    },
    show(which) {
      $("[data-drop]").hidden = which !== "drop";
      $("[data-preview]").hidden = which !== "preview";
      $("[data-progress]").hidden = which !== "progress";
      $("[data-result]").hidden = which !== "result";
      $("[data-error]").hidden = true;
    },
    error(msg) { const e = $("[data-error]"); e.textContent = msg; e.hidden = false; },
    reset() { $("[data-file]").value = ""; this.show("drop"); },
    async preview(f) {
      const fd = new FormData(); fd.append("file", f);
      const r = await fetch("/api/preview", { method: "POST", body: fd });
      const d = await r.json();
      if (!r.ok || !d.ok) { this.show("drop"); return this.error(d.error || "This file could not be read."); }
      this.file = d.file;
      const again = d.count - d.new;
      $("[data-count]").textContent = `${d.count} ${d.count === 1 ? "person" : "people"} in ${d.file}` +
        (again ? ` (${d.new} new, ${again} already here)` : "");
      const ul = $("[data-people]"); ul.innerHTML = "";
      d.people.forEach(p => {
        const li = document.createElement("li");
        li.textContent = p.name;
        if (p.location || p.existing) {
          const s = document.createElement("span"); s.className = "dim";
          s.textContent = " · " + [p.location, p.existing ? "already here" : ""].filter(Boolean).join(", ");
          li.appendChild(s);
        }
        ul.appendChild(li);
      });
      const miss = $("[data-missing]");
      miss.hidden = !d.missing_columns.length;
      miss.textContent = d.missing_columns.length ? "No column found for: " + d.missing_columns.join(", ") + ". Those details will be empty." : "";
      $("[data-run]").textContent = `Run for ${d.count} ${d.count === 1 ? "person" : "people"}`;
      this.show("preview");
    },
    async run() {
      const fd = new FormData();
      fd.append("file", this.file);
      fd.append("use_ai", $("[data-ai]").checked ? "true" : "false");
      fd.append("refresh", $("[data-refresh]").checked ? "true" : "false");
      const r = await fetch("/api/run", { method: "POST", body: fd });
      const d = await r.json();
      if (!r.ok || !d.ok) return this.error(d.error || "Could not start the run.");
      this.show("progress");
      this.render(d.job);
      this.poll(d.job.id);
    },
    render(j) {
      $("[data-progress-bar]").style.width = (j.total ? Math.round(j.done / j.total * 100) : 0) + "%";
      $("[data-progress-title]").textContent = `Adding candidates… ${j.done} of ${j.total}`;
      const log = $("[data-log]"); log.innerHTML = "";
      j.lines.forEach(l => { const li = document.createElement("li"); li.textContent = l; log.appendChild(li); });
    },
    poll(id) {
      const tick = async () => {
        const r = await fetch("/api/jobs/" + id);
        if (!r.ok) return this.error("Lost track of the run. Check the Candidates page.");
        const j = await r.json();
        this.render(j);
        if (j.state === "running") return setTimeout(tick, 1000);
        this.show("result");
        $("[data-result-msg]").textContent = j.message;
      };
      tick();
    },
  };

  /* settings: the note beside each platform follows the Free / Apify choice */
  document.addEventListener("change", e => {
    const r = e.target.closest(".seg input[type=radio]");
    if (!r) return;
    const note = r.closest("tr").querySelector(".methods-note");
    note.textContent = note.dataset[r.value];
  });

  window.Board = Board;
  window.Grid = Grid;
  window.Add = Add;
})();
