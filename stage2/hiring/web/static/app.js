/* Small vanilla JS: decisions without reloads, tabs/search, the side panel, notes, and the add-candidates run. */
(function () {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const BASE = window.S2_BASE || "";    // "/s2" when served behind the Next.js app, "" standalone
  const LABEL = { shortlisted: "shortlisted", maybe: "marked maybe", rejected: "rejected", null: "moved back to review" };
  // Button text: what pressing does, or (once pressed) the decision with a tick.
  const BTN = { shortlisted: ["Shortlist", "✓ Shortlisted"], maybe: ["Maybe", "✓ Maybe"], rejected: ["Reject", "✓ Rejected"] };
  const UNDO_ASK = { shortlisted: "Remove {n} from the shortlist?", maybe: "Clear 'maybe' for {n}?", rejected: "Undo the rejection of {n}?" };
  const saving = new Set();      // candidate keys with a decision on its way: further clicks are ignored

  async function post(url, body) {
    const r = await fetch(BASE + url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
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
        const em = e.target.closest("[data-email-one]");
        if (em) Mail.open({ keys: [$("[data-panel]").dataset.key], again: em.dataset.again === "1" });
      });
      const bulk = $("[data-email-bulk]");
      if (bulk) bulk.addEventListener("click", () => Mail.open({ keys: [], again: false }));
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
      const bulk = $("[data-email-bulk]");
      if (bulk) {
        bulk.hidden = !$$(".card").some(c => c.dataset.status === "shortlisted");
        const n = $$(".card").filter(c => c.dataset.status === "shortlisted" && c.dataset.emailed !== "1").length;
        $("[data-email-n]").textContent = n;
        bulk.classList.toggle("btn-primary", n > 0);
      }
      const empty = $("[data-empty-tab]");
      if (!empty) return;
      const msg = { review: "Everyone has a decision. Nice work.", shortlisted: "No one shortlisted yet.",
                    maybe: "No one marked maybe.", rejected: "No one rejected.", all: "No candidates." };
      const q = (($("[data-search]") || {}).value || "").trim();
      empty.textContent = q ? `No one matches “${q}”.` : msg[this.tab];
      empty.hidden = shown > 0;
    },
    async decide(key, status) {
      if (saving.has(key)) return;                           // a double click must not send two decisions
      const card = $$(".card").find(c => c.dataset.key === key);
      const panel = $("[data-panel]");
      const prev = card ? card.dataset.status : (panel ? panel.dataset.status : "review");
      const wasAuto = (card || panel || document.body).hasAttribute("data-auto");   // rejected by the score rule
      const next = prev === status ? null : status;          // pressing the active choice clears it
      const name = card ? $(".name", card).textContent : ($("#panel-name") || {}).textContent;
      // Pressing the active choice again would clear it: ask first, so a stray second click changes nothing.
      if (next === null && !window.confirm(UNDO_ASK[status].replace("{n}", (name || "this candidate").trim()))) return;
      saving.add(key);
      const btns = $$("[data-decide]").filter(b => (b.closest(".card") || b.closest("[data-panel]")).dataset.key === key);
      btns.forEach(b => (b.disabled = true));
      try {
        const res = await post("/api/decision", { key, status: next });
        this.apply(key, next, res.counts);
        const back = prev === "review" ? null : prev;      // undo restores exactly the previous state
        toast(`${name} ${LABEL[next]}.`, async () => {
          const r2 = await post("/api/decision", wasAuto ? { key, auto: true } : { key, status: back });
          this.apply(key, r2.status, r2.counts, r2.auto);
        });
      } catch (err) {
        toast(err.message);
      } finally {
        saving.delete(key);
        btns.forEach(b => (b.disabled = false));
      }
    },
    apply(key, status, counts, auto) {
      const st = status || "review";
      const targets = $$(".card").filter(c => c.dataset.key === key);
      const panel = $("[data-panel]");
      if (panel && panel.dataset.key === key) targets.push(panel);
      targets.forEach(t => {
        t.dataset.status = st;
        t.toggleAttribute("data-auto", !!auto);
        $$("[data-auto-note]", t).forEach(n => (n.hidden = !auto));
        $$("[data-decide]", t).forEach(b => {
          const on = b.dataset.decide === status;
          b.setAttribute("aria-pressed", String(on));
          if (BTN[b.dataset.decide]) b.textContent = BTN[b.dataset.decide][on ? 1 : 0];
        });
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
      const r = await fetch(BASE + "/panel?key=" + encodeURIComponent(key));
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
      const r = await fetch(BASE + "/api/preview", { method: "POST", body: fd });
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
      const r = await fetch(BASE + "/api/run", { method: "POST", body: fd });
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
        const r = await fetch(BASE + "/api/jobs/" + id);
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


  /* ------------------------------------------------------------------ congratulations email: confirm, send, result */
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  const Mail = {
    dlg: null,
    async open(opts) {
      this.opts = opts;
      if (!this.dlg) {
        this.dlg = el("dialog", "mail-dlg");
        this.dlg.setAttribute("aria-labelledby", "mail-title");
        document.body.appendChild(this.dlg);
        this.dlg.addEventListener("click", e => { if (e.target === this.dlg && !this.busy) this.dlg.close(); });
      }
      this.dlg.replaceChildren(el("p", "dim", "Preparing the email…"));
      if (!this.dlg.open) this.dlg.showModal();
      try {
        const d = await post("/api/email/preview", opts);
        this.confirm(d);
      } catch (err) {
        this.message("Could not prepare the email", err.message);
      }
    },
    shell(title) {
      const box = el("div", "mail-box");
      const h = el("h2", "mail-title", title);
      h.id = "mail-title";
      box.appendChild(h);
      this.dlg.replaceChildren(box);
      return box;
    },
    actions(box, buttons) {
      const row = el("div", "mail-actions");
      buttons.forEach(b => row.appendChild(b));
      box.appendChild(row);
    },
    button(label, cls, fn) {
      const b = el("button", cls, label);
      b.type = "button";
      b.addEventListener("click", fn);
      return b;
    },
    skippedList(box, skipped) {
      if (!skipped.length) return;
      const groups = {};
      skipped.forEach(s => (groups[s.reason] = groups[s.reason] || []).push(s.name));
      Object.entries(groups).forEach(([reason, names]) => {
        const p = el("p", "mail-skip");
        p.appendChild(el("b", null, reason.replace(/\.$/, "") + " (skipped, " + names.length + "): "));
        p.appendChild(document.createTextNode(names.join(", ")));
        box.appendChild(p);
      });
    },
    message(title, text, link) {
      const box = this.shell(title);
      const p = el("p", "mail-note", text + " ");
      if (link) { const a = el("a", null, link.label); a.href = link.href; p.appendChild(a); }
      box.appendChild(p);
      this.actions(box, [this.button("Close", "btn", () => this.dlg.close())]);
    },
    confirm(d) {
      if (!d.password_ok) return this.message("Email is not set up yet", d.message, { href: BASE + "/settings#email", label: "Open Settings" });
      if (!d.recipients.length) {
        const box = this.shell("No one to email");
        box.appendChild(el("p", "mail-note", d.again ? "This candidate cannot be emailed." : "Everyone shortlisted has already been emailed, or cannot be."));
        this.skippedList(box, d.skipped);
        return this.actions(box, [this.button("Close", "btn", () => this.dlg.close())]);
      }
      const n = d.recipients.length;
      const box = this.shell(d.again ? "Send the email again?" : `Send to ${n} ${n === 1 ? "person" : "people"}?`);
      if (d.again) box.appendChild(el("p", "mail-note", "This candidate has already been emailed. Sending again will email them a second time."));
      const list = el("ul", "mail-list");
      d.recipients.forEach(r => list.appendChild(el("li", null, `${r.name} <${r.email}>`)));
      box.appendChild(list);
      this.skippedList(box, d.skipped);
      const ex = d.example;
      box.appendChild(el("p", "mail-cap", n > 1 ? `The exact email for ${ex.name} (everyone gets the same wording with their own first name):` : "The exact email:"));
      const m = el("div", "mail-preview");
      [["From", d.sender], ["To", ex.to], ["Subject", ex.subject]].forEach(([k, v]) => {
        const r = el("div", "mail-hdr"); r.appendChild(el("b", null, k)); r.appendChild(el("span", null, v)); m.appendChild(r);
      });
      if (ex.html) {
        const f = el("iframe", "mail-frame");
        f.title = "Email preview";
        f.setAttribute("sandbox", "");
        f.srcdoc = ex.html;
        m.appendChild(f);
      } else {
        m.appendChild(el("pre", "mail-body", ex.body));
      }
      box.appendChild(m);
      box.appendChild(el("p", "mail-cap", "Sent one by one, about a second apart."));
      const send = this.button(d.again ? "Send again" : "Send", "btn btn-primary", () => this.send(d, send, cancel));
      const cancel = this.button("Cancel", "btn", () => this.dlg.close());
      this.actions(box, [cancel, send]);
      send.focus();
    },
    async send(d, send, cancel) {
      this.busy = true;
      send.disabled = cancel.disabled = true;
      send.textContent = "Sending…";
      try {
        const r = await post("/api/email/send", { keys: d.recipients.map(x => x.key), again: d.again });
        this.busy = false;
        this.result(r);
      } catch (err) {
        this.busy = false;
        this.message("Sending failed", err.message);
      }
    },
    result(r) {
      const box = this.shell(`Sent ${r.sent.length}, failed ${r.failed.length}`);
      if (r.sent.length) box.appendChild(el("p", "mail-ok", "Sent to: " + r.sent.map(x => x.name).join(", ")));
      if (r.failed.length) {
        box.appendChild(el("p", "mail-bad", "Failed:"));
        const ul = el("ul", "mail-list");
        r.failed.forEach(f => ul.appendChild(el("li", null, `${f.name}: ${f.error}`)));
        box.appendChild(ul);
        box.appendChild(el("p", "mail-cap", "Failed emails are not counted as sent. Click the email button again to retry them."));
      }
      this.skippedList(box, r.skipped);
      this.actions(box, [this.button("Close", "btn btn-primary", () => { this.dlg.close(); location.reload(); })]);
      this.dlg.addEventListener("close", () => location.reload(), { once: true });
    },
  };

  /* Shortlisted page: one button per person, and one for everyone not yet emailed */
  document.addEventListener("click", e => {
    const row = e.target.closest("[data-email-row]");
    if (row) return Mail.open({ keys: [row.closest("tr").dataset.key], again: row.dataset.again === "1" });
    if (e.target.closest("[data-email-all]")) Mail.open({ keys: [], again: false });
  });

  /* settings: the test email uses what is typed in the form, without saving it */
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-email-test]");
    if (!b) return;
    const f = b.closest("form"), out = $("[data-test-result]", f);
    const v = n => f.elements[n].value;
    b.disabled = true;
    out.hidden = false;
    out.className = "test-result";
    out.textContent = "Sending…";
    try {
      const r = await post("/api/email/test", { to: v("test_to"), subject: v("subject"), body: v("body"),
        sender_name: v("sender_name"), sender_address: v("sender_address"), password: v("app_password"),
        ...Object.fromEntries(["sig_company", "sig_tagline", "sig_name", "sig_title", "sig_phone", "sig_linkedin", "sig_website"]
          .map(k => [k, v(k)])) });
      out.textContent = r.message;
      out.classList.add("ok");
    } catch (err) {
      out.textContent = err.message;
      out.classList.add("bad");
    } finally { b.disabled = false; }
  });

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
