/* X-Ray viewer — review notes: a verdict and comments on any step, written
   while going through the page with the business side. Notes are kept in this
   browser; "Export" writes a file that can be imported on another machine, or
   placed next to the page's data so the next build carries the notes with it. */
window.XR = window.XR || {};

(function (XR) {
  "use strict";

  const { esc, rich, t } = XR;
  const D = XR.DATA;
  const STATUSES = ["ok", "question", "wrong"];
  const GLYPH = { ok: "✓", question: "?", wrong: "✕", note: "•" };
  const FAMILY = { ok: "green", question: "amber", wrong: "rose", note: "slate" };
  const ORDER = ["wrong", "question", "note", "ok"];
  const NOT_REVIEWED = ["start", "end"];
  const STORE_KEY = `xray-notes:${XR.meta.modulePath || XR.meta.module || ""}:${XR.meta.title || ""}`;
  const AUTHOR_KEY = "xray-author";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const MARK_RADIUS = 9;
  const SHOWN_STAMP = 16; /* "YYYY-MM-DD HH:MM" of the stored "YYYY-MM-DD HH:MM:SS" */

  const embedded = (D._notes && D._notes.steps) || {};
  const index = {};         /* key -> { item, d, target } for every step a note can hang on */
  const keys = new Map();   /* item -> key */
  let local = {};           /* what this browser added; the only part that is stored and can be deleted */
  let steps = {};           /* embedded and local notes merged: what the page shows */
  let current = null;       /* key of the step open in the inspector */

  const blank = () => ({ status: "", statusBy: "", statusAt: "", label: "", comments: [] });
  const kindOf = (rec) => (rec ? rec.status || (rec.comments.length ? "note" : "") : "");
  const author = () => (XR.store.get(AUTHOR_KEY) || "").trim();
  const byline = (who, when) => [who, String(when || "").slice(0, SHOWN_STAMP)].filter(Boolean).join(" · ");
  const sameComment = (a, b) => a.text === b.text && a.author === b.author && a.at === b.at;

  function stamp() {
    const d = new Date();
    const two = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  }

  function buildIndex() {
    (D.diagrams || []).forEach((d) => {
      const add = (item, id, target) => {
        const key = `${d.id}:${id}`;
        index[key] = { item, d, target };
        keys.set(item, key);
      };
      (d.nodes || d.components || d.states || []).forEach((x) => add(x, x.id, `${d.id}:${x.id}`));
      /* Sequence messages have no id; they are numbered as the diagram numbers them. */
      let n = 0;
      const messages = (list) => (list || []).forEach((s) => {
        if (s.alt) s.alt.forEach((branch) => messages(branch.steps));
        else if (s.opt) messages(s.opt.steps);
        else if (s.loop) messages(s.loop.steps);
        else if (!s.note) { n += 1; add(s, s.id || `#${n}`, null); }
      });
      if (d.kind === "sequence") messages(d.steps);
    });
  }

  /** Adds the notes of `from` to `into`: comments are united, the newer verdict wins. */
  function merge(into, from, isEmbedded) {
    Object.keys(from || {}).forEach((key) => {
      const src = from[key] || {};
      const dst = into[key] || blank();
      const comments = dst.comments.slice();
      (src.comments || []).forEach((c) => {
        if (!c || !c.text) return;
        const clean = { text: String(c.text), author: String(c.author || ""), at: String(c.at || ""), embedded: Boolean(isEmbedded) };
        if (!comments.some((o) => sameComment(o, clean))) comments.push(clean);
      });
      comments.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
      const valid = src.status === "" || STATUSES.includes(src.status);
      const newer = valid && src.statusAt && String(src.statusAt) >= String(dst.statusAt || "");
      into[key] = {
        ...dst, comments, label: src.label || dst.label,
        ...(newer ? { status: src.status, statusBy: String(src.statusBy || ""), statusAt: String(src.statusAt) } : {})
      };
    });
    return into;
  }

  function recompute() {
    steps = merge(merge({}, embedded, true), local, false);
  }

  function persist() {
    XR.store.set(STORE_KEY, JSON.stringify(local));
    recompute();
    refresh();
  }

  const labelOf = (key) => (index[key] ? index[key].item.label || "" : (steps[key] || blank()).label);

  function setStatus(key, status) {
    const mine = local[key] || blank();
    const shown = (steps[key] || blank()).status;
    local = { ...local, [key]: { ...mine, label: labelOf(key), status: shown === status ? "" : status, statusBy: author(), statusAt: stamp() } };
    persist();
  }

  function addComment(key, text) {
    const clean = text.trim();
    if (!clean) return;
    const mine = local[key] || blank();
    const comment = { text: clean, author: author(), at: stamp() };
    local = { ...local, [key]: { ...mine, label: labelOf(key), comments: mine.comments.concat([comment]) } };
    persist();
  }

  function removeComment(key, comment) {
    const mine = local[key];
    if (!mine) return;
    local = { ...local, [key]: { ...mine, comments: mine.comments.filter((c) => !sameComment(c, comment)) } };
    persist();
  }

  /* ---------- the block in the step inspector ---------- */

  function blockHtml(key) {
    const rec = steps[key] || blank();
    const buttons = STATUSES.map((s, k) =>
      `<button type="button" class="rv-btn fam-${FAMILY[s]}" data-rv-status="${s}" aria-pressed="${rec.status === s}" ` +
      `title="${esc(t("rv_key", { k: k + 1 }))}">${GLYPH[s]} ${esc(t("rv_" + s))}</button>`).join("");
    const verdictBy = rec.status ? `<div class="rv-meta">${esc(byline(rec.statusBy, rec.statusAt))}</div>` : "";
    const comments = rec.comments.map((c, k) =>
      `<div class="rv-comment"><div>${rich(c.text).replace(/\n/g, "<br>")}</div><div class="rv-meta">` +
      `${esc(byline(c.author, c.at) || t("rv_anonymous"))}${c.embedded ? ` · ${esc(t("rv_embedded"))}`
        : ` <button type="button" class="rv-del" data-rv-del="${k}" aria-label="${esc(t("rv_delete"))}" title="${esc(t("rv_delete"))}">✕</button>`}</div></div>`).join("");
    return `<h4>${esc(t("review"))}</h4><div class="rv-status">${buttons}</div>${verdictBy}${comments}` +
      `<textarea class="rv-input" rows="3" placeholder="${esc(t("rv_placeholder"))}" aria-label="${esc(t("rv_placeholder"))}"></textarea>` +
      `<div class="rv-row"><button type="button" class="btn" data-rv-add>${esc(t("rv_add"))}</button>` +
      `<input class="rv-name" type="text" value="${esc(author())}" placeholder="${esc(t("rv_name"))}" aria-label="${esc(t("rv_name"))}" maxlength="40"></div>`;
  }

  /** Puts the review block into the open inspector; steps that cannot be identified get none. */
  function attach(inspector, item) {
    current = keys.get(item) || null;
    if (!current) return;
    const body = inspector.querySelector(".insp-body");
    body.insertAdjacentHTML("beforeend", `<div class="rv" data-rv-key="${esc(current)}">${blockHtml(current)}</div>`);
  }

  function redrawBlock() {
    const inspector = document.getElementById("inspector");
    const block = inspector.querySelector(".rv");
    if (!block || !inspector.classList.contains("open") || block.dataset.rvKey !== current) return;
    const draft = block.querySelector(".rv-input").value;
    block.innerHTML = blockHtml(current);
    block.querySelector(".rv-input").value = draft;
  }

  function wireInspector() {
    const inspector = document.getElementById("inspector");
    const keyHere = (el) => { const b = el.closest(".rv"); return b ? b.dataset.rvKey : null; };
    const submit = (block) => {
      const input = block.querySelector(".rv-input");
      const text = input.value;
      input.value = "";
      addComment(block.dataset.rvKey, text);
    };
    inspector.addEventListener("click", (e) => {
      const key = keyHere(e.target);
      if (!key) return;
      const status = e.target.closest("[data-rv-status]");
      if (status) { setStatus(key, status.dataset.rvStatus); return; }
      if (e.target.closest("[data-rv-add]")) { submit(e.target.closest(".rv")); return; }
      const del = e.target.closest("[data-rv-del]");
      if (del) removeComment(key, (steps[key] || blank()).comments[Number(del.dataset.rvDel)]);
    });
    inspector.addEventListener("input", (e) => {
      if (e.target.classList.contains("rv-name")) XR.store.set(AUTHOR_KEY, e.target.value);
    });
    inspector.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.target.classList.contains("rv-input")) {
        e.preventDefault();
        submit(e.target.closest(".rv"));
      }
    });
    /* 1 / 2 / 3 give the verdict for the step that is open: quick enough to keep up with a conversation. */
    document.addEventListener("keydown", (e) => {
      const typing = /^(input|textarea|select)$/i.test((e.target && e.target.tagName) || "");
      const slot = ["1", "2", "3"].indexOf(e.key);
      if (typing || slot < 0 || e.metaKey || e.ctrlKey || e.altKey || !current || !inspector.classList.contains("open")) return;
      setStatus(current, STATUSES[slot]);
    });
  }

  /* ---------- marks on the diagram ---------- */

  function mark(panel) {
    if (!panel || panel.el.hidden) return;
    panel.stage.querySelectorAll(".xr-mark").forEach((el) => el.remove());
    panel.stage.querySelectorAll("g.xr-node").forEach((g) => {
      const kind = kindOf(steps[keys.get(panel.map[g.dataset.key])]);
      if (!kind) return;
      let box = null;
      try { box = g.getBBox(); } catch (e) { box = null; }
      if (!box || !box.width) return;
      const badge = document.createElementNS(SVG_NS, "g");
      badge.setAttribute("class", `xr-mark xr-mark-${kind}`);
      badge.setAttribute("transform", `translate(${box.x + box.width - 4}, ${box.y + 4})`);
      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("r", String(MARK_RADIUS));
      const glyph = document.createElementNS(SVG_NS, "text");
      glyph.setAttribute("text-anchor", "middle");
      glyph.setAttribute("dy", ".35em");
      glyph.textContent = GLYPH[kind];
      badge.appendChild(circle);
      badge.appendChild(glyph);
      g.appendChild(badge);
    });
    panel.extra.querySelectorAll("tr[data-note-key]").forEach((tr) => { tr.dataset.note = kindOf(steps[tr.dataset.noteKey]); });
  }

  /* ---------- the section on the page ---------- */

  function rows() {
    return Object.keys(steps).map((key) => ({ key, rec: steps[key], kind: kindOf(steps[key]), at: index[key] }))
      .filter((r) => r.kind).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  }

  function progress(list) {
    const reviewable = Object.keys(index).filter((k) => !NOT_REVIEWED.includes(index[k].item.type));
    const count = (kind) => list.filter((r) => r.kind === kind).length;
    return {
      all: reviewable.length, done: list.filter((r) => r.rec.status && r.at).length,
      ok: count("ok"), question: count("question"), wrong: count("wrong"), note: count("note")
    };
  }

  function progressText(p) {
    return [t("rv_progress", { done: p.done, all: p.all })]
      .concat(["ok", "question", "wrong"].filter((k) => p[k]).map((k) => `${p[k]} ${t("rv_" + k).toLowerCase()}`)).join(" · ");
  }

  function renderSection() {
    const host = document.getElementById("review");
    if (!host) return;
    const kit = XR.sectionKit;
    const list = rows();
    const actions = `<div class="rv-actions">` +
      (list.length ? `<button type="button" class="btn" data-rv-copy>${esc(t("rv_copy"))}</button>` +
        `<button type="button" class="btn" data-rv-export>${esc(t("rv_export"))}</button>` : "") +
      `<button type="button" class="btn" data-rv-import>${esc(t("rv_import"))}</button>` +
      (Object.keys(local).length ? `<button type="button" class="btn" data-rv-clear>${esc(t("rv_clear"))}</button>` : "") +
      `<input type="file" accept=".json,application/json" data-rv-file hidden></div>`;
    if (!list.length) {
      host.innerHTML = kit.card("review-notes", t("review_notes"), t("review_sub"), `<p class="rv-empty">${esc(t("rv_empty"))}</p>${actions}`);
      return;
    }
    const body = list.map((r) => {
      const where = r.at ? esc(r.at.d.title || r.at.d.id) : esc(t("rv_gone"));
      const notes = r.rec.comments.map((c) =>
        `<div class="rv-comment"><div>${rich(c.text).replace(/\n/g, "<br>")}</div><div class="rv-meta">${esc(byline(c.author, c.at) || t("rv_anonymous"))}</div></div>`).join("");
      return `<tr><td><span class="chip fam-${FAMILY[r.kind]}">${GLYPH[r.kind]} ${esc(t("rv_" + r.kind))}</span>` +
        `${r.rec.status ? `<div class="rv-meta">${esc(byline(r.rec.statusBy, r.rec.statusAt))}</div>` : ""}</td>` +
        `<td><strong>${esc(labelOf(r.key))}</strong><div class="rv-meta">${where}</div></td><td>${notes}</td>` +
        `<td>${r.at && r.at.target ? kit.showBtn([r.at.target], labelOf(r.key)) : ""}</td></tr>`;
    });
    const targets = list.filter((r) => r.at && r.at.target).map((r) => r.at.target);
    const all = targets.length > 1 ? ` ${kit.showBtn(targets, t("review_notes"))}` : "";
    host.innerHTML = kit.card("review-notes", t("review_notes"), t("review_sub"),
      `<p class="rv-progress">${esc(progressText(progress(list)))}${all}</p>` +
      kit.table([{ label: t("rv_verdict") }, { label: t("rv_step") }, { label: t("rv_notes") }, { label: "" }], body) + actions);
  }

  /* ---------- sharing ---------- */

  function asText() {
    const b = XR.build;
    const list = rows();
    const lines = [`${t("review_notes")} — ${XR.meta.title || ""}${XR.meta.modulePath ? ` (${XR.meta.modulePath})` : ""}`];
    if (b.generatedAt || b.commit) lines.push([b.generatedAt ? t("generated", { d: b.generatedAt }) : "", b.commit ? t("commit", { c: b.commit }) : ""].filter(Boolean).join(", "));
    lines.push(progressText(progress(list)));
    ORDER.forEach((kind) => {
      const group = list.filter((r) => r.kind === kind);
      if (!group.length) return;
      lines.push("", `${GLYPH[kind]} ${t("rv_" + kind).toUpperCase()}`);
      group.forEach((r) => {
        lines.push(`- ${labelOf(r.key)}${r.at ? ` [${r.at.d.title || r.at.d.id}]` : ` [${t("rv_gone")}]`}`);
        r.rec.comments.forEach((c) => lines.push(`    ${c.text.replace(/\s*\n\s*/g, " ")}${byline(c.author, c.at) ? ` (${byline(c.author, c.at)})` : ""}`));
        const ref = r.at && (r.at.item.refs || []).map(XR.normRef)[0];
        if (ref) lines.push(`    ${t("code")}: ${XR.refFull(ref)}${ref.symbol ? ` (${ref.symbol})` : ""}`);
      });
    });
    return lines.join("\n");
  }

  function exportFile() {
    const clean = {};
    Object.keys(steps).forEach((key) => {
      const rec = steps[key];
      if (kindOf(rec)) clean[key] = { ...rec, comments: rec.comments.map((c) => ({ text: c.text, author: c.author, at: c.at })) };
    });
    const payload = {
      xrayNotes: 1,
      page: { title: XR.meta.title, module: XR.meta.module, modulePath: XR.meta.modulePath, commit: XR.build.commit, generatedAt: XR.build.generatedAt },
      exportedAt: stamp(), exportedBy: author(), steps: clean
    };
    const name = (decodeURIComponent(location.pathname.split("/").pop() || "") || "xray").replace(/\.html?$/i, "") + ".notes.json";
    XR.options.download(new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" }), name);
    XR.toast(t("exported"));
  }

  function importFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let incoming = null;
      try { incoming = JSON.parse(String(reader.result)); } catch (e) { incoming = null; }
      if (!incoming || typeof incoming.steps !== "object" || !incoming.steps) { XR.toast(t("rv_bad_file")); return; }
      local = merge({ ...local }, incoming.steps, false);
      persist();
      XR.toast(t("rv_imported", { n: Object.keys(incoming.steps).length }));
    };
    reader.readAsText(file);
  }

  function wireSection() {
    const host = document.getElementById("review");
    if (!host) return;
    host.addEventListener("click", (e) => {
      if (e.target.closest("[data-rv-copy]")) XR.copy(asText());
      else if (e.target.closest("[data-rv-export]")) exportFile();
      else if (e.target.closest("[data-rv-import]")) host.querySelector("[data-rv-file]").click();
      else if (e.target.closest("[data-rv-clear]") && window.confirm(t("rv_clear_confirm"))) { local = {}; persist(); }
    });
    host.addEventListener("change", (e) => {
      if (e.target.matches("[data-rv-file]") && e.target.files[0]) importFile(e.target.files[0]);
    });
  }

  function refresh() {
    redrawBlock();
    mark(XR.ui.panels[XR.ui.active]);
    renderSection();
  }

  XR.review = {
    init() {
      buildIndex();
      try { local = JSON.parse(XR.store.get(STORE_KEY) || "{}") || {}; } catch (e) { local = {}; }
      recompute();
      wireInspector();
      wireSection();
      renderSection();
    },
    attach,
    mark,
    keyOf: (item) => keys.get(item) || "",
    closed() { current = null; }
  };
})(window.XR);
