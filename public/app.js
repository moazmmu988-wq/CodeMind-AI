// CodeMind AI web client (Phase 1). Vanilla ES modules, no build step.
// All user-controlled text is rendered with textContent (never innerHTML).
const app = document.getElementById("app");
// A phone must never get the desktop sidebar. Width alone is not enough: with "desktop site" on, the layout
// viewport is ~980px wide and the width breakpoints cannot tell a phone from a desktop.
const isPhone = matchMedia("(pointer:coarse)").matches || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
if (isPhone) document.documentElement.classList.add("phone");
let me = null; // { user, quota }

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "text") el.textContent = v;
    else if (k === "style") el.style.cssText = v; // CSSOM is allowed by CSP, inline style attributes are not
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { "X-Requested-With": "codemind", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const err = new Error(data?.error?.message || "حصل خطأ، جرب تاني");
    err.status = res.status; err.code = data?.error?.code;
    throw err;
  }
  return data;
}

const fmtDate = (iso) => new Date(iso).toLocaleDateString("ar-EG", { year: "numeric", month: "short", day: "numeric" });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });

function go(path) { history.pushState({}, "", path); render(); }
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-link]");
  if (a && !e.metaKey && !e.ctrlKey) { e.preventDefault(); go(a.getAttribute("href")); }
});
window.addEventListener("popstate", render);

const msgBox = () => h("div", { role: "alert" });
function showMsg(box, text, kind = "err") { box.className = "msg " + kind; box.textContent = text; }

// ---------- auth pages ----------
function authPage(mode) {
  const isReg = mode === "register";
  const box = msgBox();
  const email = h("input", { type: "email", name: "email", required: true, autocomplete: "email", dir: "ltr" });
  const pw = h("input", { type: "password", name: "password", required: true, minlength: "8",
    autocomplete: isReg ? "new-password" : "current-password", dir: "ltr" });
  const pw2 = isReg && h("input", { type: "password", name: "passwordConfirm", required: true, autocomplete: "new-password", dir: "ltr" });
  const name = isReg && h("input", { type: "text", name: "displayName", maxlength: "60", autocomplete: "nickname" });
  const btn = h("button", { type: "submit", text: isReg ? "إنشاء حساب" : "دخول" });
  const form = h("form", {
    novalidate: false,
    onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true; box.className = ""; box.textContent = "";
      try {
        const body = { email: email.value, password: pw.value };
        if (isReg) { body.passwordConfirm = pw2.value; if (name.value) body.displayName = name.value; }
        await api("POST", isReg ? "/api/auth/register" : "/api/auth/login", body);
        me = null; go("/");
      } catch (err) { showMsg(box, err.message); btn.disabled = false; }
    },
  },
    h("label", {}, "الإيميل", email),
    isReg && h("label", {}, "الاسم (اختياري)", name),
    h("label", {}, "الباسورد", pw),
    isReg && h("label", {}, "تأكيد الباسورد", pw2),
    isReg && h("div", { class: "small muted", text: "8 حروف على الأقل، فيها حرف ورقم." }),
    box, btn);
  return h("div", { class: "center" }, h("div", { class: "card auth" },
    h("div", { class: "logo grad", text: "CodeMind AI" }),
    h("h1", { text: isReg ? "إنشاء حساب جديد" : "تسجيل الدخول" }),
    form,
    h("p", { class: "small muted" }, isReg ? "عندك حساب؟ " : "معندكش حساب؟ ",
      h("a", { href: isReg ? "/login" : "/register", "data-link": true, text: isReg ? "سجل دخول" : "اعمل حساب" }))));
}

// ---------- shell ----------
async function logout() {
  try { await api("POST", "/api/auth/logout"); } catch { /* session may already be gone */ }
  me = null; go("/login");
}

let wideNext = false, fullNext = false;
function shell(active, ...content) {
  const links = [["/", "لوحة التحكم", "dash"], ["/projects", "المشاريع", "projects"], ["/teams", "الفرق", "teams"], ["/settings", "الإعدادات", "settings"]];
  const nav = () => links.map(([href, label, key]) =>
    h("a", { href, "data-link": true, class: active === key ? "active" : "", text: label, ...(active === key ? { "aria-current": "page" } : {}) }));
  const who = h("div", { class: "small muted", text: me.user.displayName || me.user.email });
  return h("div", { class: "layout" + (fullNext ? " full" : "") },
    h("aside", { class: "side" },
      h("div", { class: "grad", text: "CodeMind AI" }), h("nav", {}, nav()),
      h("div", { class: "grow" }), who,
      h("button", { class: "ghost", text: "تسجيل خروج", onclick: logout })),
    h("div", {},
      h("header", { class: "topbar" }, h("div", { class: "grad", text: "CodeMind AI" }), h("nav", {}, nav()),
        h("button", { class: "ghost", text: "خروج", onclick: logout })),
      h("main", { class: "main" + (wideNext ? " wide" : "") }, content)));
}

// ---------- shared pieces ----------
function quotaCard(q) {
  const pct = Math.round((q.usedToday / q.dailyLimit) * 100);
  return h("section", { class: "card", "aria-label": "حالة الكوتا" },
    h("div", { class: "row" },
      h("h2", { text: "كوتا إنشاء المشاريع النهاردة" }),
      h("span", { class: "badge " + q.plan, text: q.plan === "pro" ? "Pro" : "Free" })),
    h("div", { class: "grid stats" },
      h("div", { class: "stat" }, h("div", { class: "n", text: String(q.usedToday) }), h("div", { class: "muted small", text: "اتعمل النهاردة" })),
      h("div", { class: "stat" }, h("div", { class: "n", text: String(q.remainingToday) }), h("div", { class: "muted small", text: "متبقي" })),
      h("div", { class: "stat" }, h("div", { class: "n", text: String(q.dailyLimit) }), h("div", { class: "muted small", text: "الحد اليومي" }))),
    h("div", { class: "bar" + (q.remainingToday === 0 ? " full" : ""), role: "progressbar", "aria-valuemin": "0",
      "aria-valuemax": String(q.dailyLimit), "aria-valuenow": String(q.usedToday) }, h("div", { style: `width:${pct}%` })),
    h("p", { class: "small muted" },
      `بيتجدد كل يوم 00:00 بتوقيت UTC (الجاي: ${fmtDate(q.resetsAt)} ${fmtTime(q.resetsAt)} بتوقيتك). المشاريع القديمة بتفضل موجودة ومحدش بيتمسح. حذف مشروع مش بيرجّع الكوتا.`),
    q.planExpired && h("div", { class: "msg err", text: "اشتراك Pro خلص، الحساب رجع Free. مشاريعك وبياناتك زي ما هي." }));
}

function projectItem(p, onDelete) {
  return h("div", { class: "item" },
    h("div", { class: "t" }, h("a", { href: "/projects/" + p.id, "data-link": true }, h("strong", { text: p.name })),
      h("span", { class: "small muted", text: (p.description ? p.description.slice(0, 80) + " · " : "") + fmtDate(p.created_at) })),
    h("div", { class: "row" }, h("a", { class: "btn ghost", href: "/projects/" + p.id, "data-link": true, text: "فتح" }),
      h("button", { class: "danger", text: "حذف", onclick: () => onDelete(p) })));
}

async function confirmDelete(p) {
  return confirm(`حذف المشروع «${p.name}»؟ ده مش هيرجّع الكوتا اليومية.`);
}

// ---------- pages ----------
async function dashboardPage() {
  const root = h("div", {}, h("p", {}, h("span", { class: "spin" }), " جاري التحميل..."));
  const page = shell("dash", h("h1", { text: `أهلاً ${me.user.displayName || ""}`.trim() }), root);
  queueMicrotask(async () => {
    try {
      const [{ quota }, list] = await Promise.all([api("GET", "/api/quota"), api("GET", "/api/projects?limit=5")]);
      const out = h("div", { class: "grid" }, quotaCard(quota),
        h("section", { class: "card" },
          h("div", { class: "row" }, h("h2", { text: "آخر المشاريع" }),
            h("a", { class: "btn", href: "/projects", "data-link": true, text: "كل المشاريع / مشروع جديد" })),
          list.items.length
            ? h("div", { class: "list" }, list.items.map((p) => projectItem(p, async (pr) => {
                if (!(await confirmDelete(pr))) return;
                await api("DELETE", "/api/projects/" + pr.id); render();
              })))
            : h("div", { class: "empty", text: "لسه معندكش مشاريع. ابدأ بأول مشروع." }),
          h("p", { class: "small muted", text: `إجمالي مشاريعك: ${list.total}` })));
      root.replaceChildren(out);
    } catch (err) { root.replaceChildren(h("div", { class: "msg err", text: err.message })); }
  });
  return page;
}

async function projectsPage() {
  const root = h("div", {}, h("p", {}, h("span", { class: "spin" }), " جاري التحميل..."));
  const page = shell("projects", h("h1", { text: "المشاريع" }), root);
  const load = async () => {
    try {
      const [{ quota }, list] = await Promise.all([api("GET", "/api/quota"), api("GET", "/api/projects?limit=50")]);
      const box = msgBox();
      const name = h("input", { name: "name", required: true, maxlength: "80", placeholder: "اسم المشروع" });
      const desc = h("textarea", { name: "description", maxlength: "1000", placeholder: "وصف مختصر (اختياري)" });
      const btn = h("button", { type: "submit", text: "إنشاء مشروع" });
      const full = quota.remainingToday === 0;
      if (full) btn.disabled = true;
      const form = h("form", {
        onsubmit: async (e) => {
          e.preventDefault(); btn.disabled = true; box.className = "";
          try {
            await api("POST", "/api/projects", { name: name.value, description: desc.value });
            await load();
          } catch (err) { showMsg(box, err.message); btn.disabled = err.code === "quota_exceeded"; if (err.code === "quota_exceeded") load(); }
        },
      }, h("label", {}, "اسم المشروع", name), h("label", {}, "الوصف", desc), box, btn,
        full && h("div", { class: "msg err", text: "وصلت حد إنشاء المشاريع النهاردة، بيتجدد بكرة" }));
      root.replaceChildren(h("div", { class: "grid" }, quotaCard(quota),
        h("section", { class: "card" }, h("h2", { text: "مشروع جديد" }), form),
        h("section", { class: "card" }, h("h2", { text: `كل المشاريع (${list.total})` }),
          list.items.length
            ? h("div", { class: "list" }, list.items.map((p) => projectItem(p, async (pr) => {
                if (!(await confirmDelete(pr))) return;
                try { await api("DELETE", "/api/projects/" + pr.id); await load(); } catch (err) { showMsg(box, err.message); }
              })))
            : h("div", { class: "empty", text: "مفيش مشاريع لسه." }))));
    } catch (err) { root.replaceChildren(h("div", { class: "msg err", text: err.message })); }
  };
  queueMicrotask(load);
  return page;
}


// ---------- project workspace: file tree + editor + live preview ----------
function treeRows(paths) {
  const rows = [], seen = new Set();
  for (const p of paths) {
    const parts = p.split("/");
    for (let i = 0; i < parts.length - 1; i++) {
      const dir = parts.slice(0, i + 1).join("/");
      if (!seen.has(dir)) { seen.add(dir); rows.push({ dir: true, name: parts[i], depth: i, path: dir }); }
    }
    rows.push({ dir: false, name: parts[parts.length - 1], depth: parts.length - 1, path: p });
  }
  return rows;
}

async function workspacePage(id) {
  let project;
  try { project = (await api("GET", "/api/projects/" + id)).project; }
  catch (err) { return shell("projects", h("div", { class: "msg err", text: err.message }), h("a", { href: "/projects", "data-link": true, text: "رجوع للمشاريع" })); }
  wideNext = true; fullNext = true;
  const state = { files: [], current: null, dirty: false, tab: "code" };
  const msg = msgBox();
  const tree = h("div", { class: "tree", role: "tree", "aria-label": "ملفات المشروع" });
  const pathLabel = h("div", { class: "small muted", dir: "ltr", text: "اختار ملف من الشجرة" });
  const editor = h("textarea", { class: "code", dir: "ltr", spellcheck: "false", disabled: true, "aria-label": "محرر الكود" });
  const saveBtn = h("button", { text: "حفظ", disabled: true });
  const delBtn = h("button", { class: "danger", text: "حذف الملف", disabled: true });
  const frame = h("iframe", { class: "preview", title: "معاينة الموقع", sandbox: "allow-scripts" });
  const pvMsg = h("div", { class: "small muted", text: "" });
  const zipInput = h("input", { type: "file", accept: ".zip,application/zip", style: "display:none" });

  const setTab = (t) => { state.tab = t; root.dataset.tab = t; for (const b of tabs.children) b.className = b.dataset.t === t ? "active" : ""; for (const b of root.querySelectorAll(".vbtn")) b.classList.toggle("on", (t === "preview") === (b.dataset.v === "preview")); };
  const tabs = h("div", { class: "tabs", role: "tablist" },
    ...[["files", "الملفات"], ["code", "الكود"], ["preview", "المعاينة"]].map(([t, label]) =>
      h("button", { class: "ghost", "data-t": t, role: "tab", text: label, onclick: () => setTab(t) })));

  async function refreshPreview() {
    try {
      const { url } = await api("POST", `/api/projects/${id}/preview`, {});
      frame.src = url; pvMsg.textContent = "المعاينة شغالة (الرابط صالح ساعة)";
    } catch (err) { pvMsg.textContent = err.message; }
  }
  function renderTree() {
    tree.replaceChildren(...(state.files.length ? treeRows(state.files.map((f) => f.path)).map((r) =>
      h("button", { class: "node" + (r.dir ? " dir" : "") + (state.current === r.path ? " sel" : ""), role: "treeitem",
        style: `padding-inline-start:${0.6 + r.depth * 0.9}rem`, dir: "ltr", disabled: r.dir,
        text: (r.dir ? "📁 " : "") + r.name, onclick: () => openFile(r.path) })) : [h("div", { class: "empty", text: "مفيش ملفات" })]));
  }
  async function loadFiles() {
    state.files = (await api("GET", `/api/projects/${id}/files`)).files; renderTree();
  }
  async function openFile(path) {
    if (state.dirty && !confirm("فيه تعديلات متحفظتش. تتجاهلها؟")) return;
    msg.className = "";
    try {
      const f = await api("GET", `/api/projects/${id}/files?path=${encodeURIComponent(path)}`);
      state.current = path; state.dirty = false; pathLabel.textContent = path;
      if (f.binary) { editor.value = ""; editor.disabled = true; saveBtn.disabled = true; showMsg(msg, "ملف ثنائي (صورة/خط): بيظهر في المعاينة بس مش بيتعدّل هنا.", "ok"); }
      else { editor.value = f.content; editor.disabled = false; saveBtn.disabled = true; }
      delBtn.disabled = false; renderTree(); if (state.tab === "files") setTab("code");
    } catch (err) { showMsg(msg, err.message); }
  }
  editor.addEventListener("input", () => { state.dirty = true; saveBtn.disabled = false; });
  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    try {
      await api("PUT", `/api/projects/${id}/files`, { path: state.current, content: editor.value });
      state.dirty = false; showMsg(msg, "اتحفظ", "ok"); await refreshPreview();
    } catch (err) { showMsg(msg, err.message); saveBtn.disabled = false; }
  });
  delBtn.addEventListener("click", async () => {
    if (!state.current || !confirm(`حذف الملف ${state.current}؟`)) return;
    try {
      await api("DELETE", `/api/projects/${id}/files?path=${encodeURIComponent(state.current)}`);
      state.current = null; state.dirty = false; editor.value = ""; editor.disabled = true; saveBtn.disabled = true; delBtn.disabled = true;
      pathLabel.textContent = "اختار ملف من الشجرة"; await loadFiles(); await refreshPreview(); msg.className = "";
    } catch (err) { showMsg(msg, err.message); }
  });
  const newBtn = h("button", { class: "ghost", text: "+ ملف جديد", onclick: async () => {
    const path = prompt("اسم الملف (مثال: js/game.js)");
    if (!path) return;
    try { await api("PUT", `/api/projects/${id}/files`, { path: path.trim(), content: "" }); await loadFiles(); await openFile(path.trim()); }
    catch (err) { showMsg(msg, err.message); }
  } });
  const zipBtn = h("button", { class: "ghost", text: "رفع ZIP", onclick: () => zipInput.click() });
  zipInput.addEventListener("change", async () => {
    const f = zipInput.files[0]; zipInput.value = "";
    if (!f) return;
    zipBtn.disabled = true;
    try {
      const res = await fetch(`/api/projects/${id}/upload`, { method: "POST", credentials: "same-origin",
        headers: { "X-Requested-With": "codemind", "Content-Type": "application/zip" }, body: f });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "فشل الرفع");
      const sk = data.skipped.length ? ` · اتخطى ${data.skipped.length} (${[...new Set(data.skipped.map((x) => x.reason))].join("، ")})` : "";
      showMsg(msg, `اتضاف ${data.added.length} ملف${sk}`, "ok");
      await loadFiles(); await refreshPreview();
    } catch (err) { showMsg(msg, err.message); } finally { zipBtn.disabled = false; }
  });
  
  // ---- conversation feed + composer (Atoms-style) ----
  const aiKind = h("select", { "aria-label": "نوع المهمة" },
    ...[["build", "ابني المشروع على مراحل (تشغيل وتحقق فعلي بعد كل مرحلة)"], ["review", "مراجعة (تحليل + أخطاء + أمان) بطلب واحد"], ["tests", "اكتب اختبارات"], ["fix", "اقتراح تعديلات"], ["full", "كامل: مراجعة ثم تعديلات واختبارات"]].map(([v, l]) => h("option", { value: v, text: l })));
  const aiThink = h("select", { "aria-label": "مستوى التفكير" }, ...[["", "التفكير: تلقائي (عميق للبناء والتعديل، خفيف للباقي)"], ["minimal", "تفكير أدنى (أرخص)"], ["low", "تفكير خفيف"], ["medium", "تفكير متوسط"], ["high", "تفكير عميق (أقوى وأغلى في الكوتة)"]].map(([v, l]) => h("option", { value: v, text: l })));
  const aiText = h("textarea", { rows: "1", maxlength: "30000", placeholder: "وصف التطبيق الذي تريد إنشاءه", "aria-label": "طلبك للفريق" });
  const aiBtn = h("button", { class: "send", "aria-label": "إرسال", text: "↑" });
  const aiStatus = h("div", { class: "small muted", role: "status" });
  const feed = h("div", { class: "feed", role: "log", "aria-label": "المحادثة" });
  const PH = { pending: "مستني", building: "بيبني", verifying: "بيتحقق (تشغيل فعلي)", done: "اشتغلت ✓", unchecked: "اتبنت من غير تحقق سلوك ⚠", failed: "فشلت ✗", skipped: "اتخطت" };
  const timers = new Map(); const nodes = new Map(); let lastDay = "";
  const dayOf = (iso) => new Date(iso).toLocaleDateString("ar-EG", { day: "numeric", month: "long", year: "numeric" });
  const timeOf = (iso) => new Date(iso).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
  function bubble(text) {
    const long = text.length > 260;
    const b = h("div", { class: "bubble" + (long ? " clamp" : "") }, h("div", { class: "btext", dir: "auto", text }));
    if (long) { const more = h("button", { class: "link", text: "عرض المزيد", onclick: () => { const c = b.classList.toggle("clamp"); more.textContent = c ? "عرض المزيد" : "عرض أقل"; } }); b.append(more); }
    return b;
  }
  function agentBody(t) {
    const lbl = { running: "شغال...", done: "خلص", failed: "فشل" }[t.task.status] || t.task.status;
    const running = t.agents.filter((a) => a.status === "running").map((a) => a.agent).join("، ");
    return [h("div", { class: "small " + (t.task.status === "failed" ? "errtext" : "muted"), text: lbl + (running ? " · " + running : "") + (t.agents.find((a) => a.model) ? " · " + t.agents.find((a) => a.model).model : "") }),
      ...t.phases.map((p) => h("div", { class: "phase ph-" + p.status },
        h("strong", { text: `${p.idx + 1}. ${p.title}` }), " ", h("span", { class: "badge", text: PH[p.status] || p.status }), p.attempts ? h("span", { class: "small muted", text: ` · محاولات: ${p.attempts}` }) : null,
        p.attemptsLog.length ? h("details", {}, h("summary", { class: "small", text: "نتايج الفحوص الفعلية" }),
          ...p.attemptsLog.map((a) => h("div", { class: "small", dir: "auto" }, h("div", { text: `محاولة ${a.attempt}: كتب ${a.wrote.length} ملف` + (a.skipped.length ? `، رفض ${a.skipped.length}` : "") }),
            ...a.checks.map((c) => h("div", { class: c.ok ? "" : "errtext", text: (c.ok ? "✓ " : "✗ ") + c.name + (c.ok ? "" : " — " + c.detail) }))))) : null)),
      t.task.result ? h("details", { open: t.task.status !== "running" }, h("summary", { class: "small", text: "التقرير" }), h("pre", { class: "aiout", dir: "auto", text: t.task.result })) : null];
  }
  function messageNode(t) {
    const body = h("div", { class: "abody" }, agentBody(t));
    const copy = h("button", { class: "icon", title: "نسخ", "aria-label": "نسخ", text: "⧉", onclick: () => navigator.clipboard?.writeText(t.task.result || "") });
    return { el: h("div", { class: "agentmsg" }, h("div", { class: "avatar", "aria-hidden": "true", text: "ق" }),
      h("div", { class: "amain" }, h("div", { class: "ahead" }, h("strong", { text: "قائد الفريق" }), h("span", { class: "muted small", text: "Team Leader" }), h("span", { class: "muted small", text: timeOf(t.task.createdAt) })),
        body, h("div", { class: "aactions" }, copy, h("button", { class: "pill", text: "المعاينة", onclick: () => { setTab("preview"); refreshPreview(); } })))), body };
  }
  function addTask(t, prepend) {
    const day = dayOf(t.task.createdAt);
    const parts = [];
    if (day !== lastDay) { parts.push(h("div", { class: "daysep" }, h("span", { text: day }))); lastDay = day; }
    parts.push(bubble(t.task.request || ""));
    const m = messageNode(t); parts.push(m.el); nodes.set(t.task.id, m.body);
    feed.append(...parts); feed.scrollTop = feed.scrollHeight;
  }
  async function pollTask(taskId) {
    clearTimeout(timers.get(taskId));
    try {
      const t = await api("GET", "/api/ai/tasks/" + taskId);
      const body = nodes.get(taskId); if (body) body.replaceChildren(...agentBody(t));
      if (t.task.status === "running") { timers.set(taskId, setTimeout(() => pollTask(taskId), 1500)); aiBtn.disabled = true; }
      else { aiBtn.disabled = false; await loadFiles(); refreshPreview(); }
      feed.scrollTop = feed.scrollHeight;
    } catch (err) { aiStatus.textContent = err.message; aiBtn.disabled = false; }
  }
  async function loadFeed() {
    try {
      const { tasks } = await api("GET", `/api/projects/${id}/ai`);
      const full = [];
      for (const x of tasks.slice().reverse()) full.push(await api("GET", "/api/ai/tasks/" + x.id));
      if (!full.length) feed.append(h("div", { class: "empty", text: "ابدأ بوصف التطبيق اللي عايزه. الفريق هيقسّمه لمراحل ويتحقق من كل مرحلة بتشغيل فعلي." }));
      for (const t of full) { addTask(t); if (t.task.status === "running") pollTask(t.task.id); }
    } catch (err) { aiStatus.textContent = err.message; }
  }
  aiBtn.addEventListener("click", async () => {
    const text = aiText.value;
    if (!text.trim()) return;
    aiBtn.disabled = true; aiStatus.classList.remove("errtext"); aiStatus.textContent = "";
    try {
      const r = await api("POST", `/api/projects/${id}/ai`, { kind: aiKind.value, request: text, ...(aiThink.value ? { thinking: aiThink.value } : {}) });
      feed.querySelector(".empty")?.remove(); aiText.value = ""; aiText.style.height = "";
      const t = await api("GET", "/api/ai/tasks/" + r.id); addTask(t); pollTask(r.id);
    } catch (err) {
      aiStatus.textContent = err.message; aiStatus.classList.add("errtext"); aiBtn.disabled = false;
      if (err.code === "no_ai_keys") aiStatus.append(" ", h("a", { href: "/settings", "data-link": true, text: "افتح الإعدادات" }));
    }
  });
  aiText.addEventListener("input", () => { aiText.style.height = "auto"; aiText.style.height = Math.min(aiText.scrollHeight, 160) + "px"; });
  aiText.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) aiBtn.click(); });
  const optsBox = h("div", { class: "opts", hidden: true }, aiKind, aiThink, h("div", { class: "small muted", text: "التفكير العميق بيحرق كوتة Gemini أسرع بكتير. لو الكوتة بتخلص، قلّله." }));
  const composer = h("div", { class: "composer" }, optsBox, aiStatus,
    h("div", { class: "cbox" }, aiText,
      h("div", { class: "crow" }, h("button", { class: "icon", title: "رفع ZIP", "aria-label": "إضافة ملفات", text: "+", onclick: () => zipInput.click() }),
        h("button", { class: "icon", title: "إعدادات المهمة", "aria-label": "إعدادات المهمة", text: "⚙", onclick: () => { optsBox.hidden = !optsBox.hidden; } }), h("span", { class: "grow" }), aiBtn)));
  const chat = h("section", { class: "chat" }, feed, composer);

  // ---- top bar (one row) ----
  const projMenu = h("div", { class: "pmenu", hidden: true });
  const nameBtn = h("button", { class: "namebtn", "aria-haspopup": "true", onclick: async () => {
    projMenu.hidden = !projMenu.hidden;
    if (!projMenu.hidden) { try { const { projects } = await api("GET", "/api/projects"); projMenu.replaceChildren(...projects.map((p) => h("a", { href: "/projects/" + p.id, "data-link": true, text: p.name })), h("a", { href: "/projects", "data-link": true, class: "muted", text: "كل المشاريع" })); } catch (err) { projMenu.textContent = err.message; } }
  } }, h("span", { text: project.name }), h("span", { class: "chev", text: "⌄" }));
  const runBadge = h("span", { class: "runbadge", title: "عدد مهام الفريق في المشروع", text: "◷ ·0" });
  const viewBtns = [["preview", "معاينة"], ["code", "كود"]].map(([v, l]) => h("button", { class: "vbtn", "data-v": v, text: l, onclick: () => setTab(v) }));
  const frameBtn = h("button", { class: "icon", title: "تبديل إطار المعاينة (موبايل / متصفح)", "aria-label": "تبديل إطار المعاينة", text: "▭", onclick: () => { stage.classList.toggle("browser"); } });
  const topbar = h("div", { class: "wstop" },
    h("div", { class: "tl" }, h("a", { href: "/projects", "data-link": true, class: "icon", title: "المشاريع", text: "←" }), nameBtn, runBadge, projMenu),
    h("div", { class: "tr" }, h("button", { class: "icon", title: "تحديث المعاينة", "aria-label": "تحديث المعاينة", text: "⟳", onclick: refreshPreview }), h("div", { class: "seg" }, ...viewBtns), newBtn, zipBtn, zipInput, frameBtn,
      h("select", { class: "lang", "aria-label": "اللغة" }, h("option", { text: "العربية" }))));
  const device = h("div", { class: "device" }, h("i", { class: "btn b1" }), h("i", { class: "btn b2" }), h("i", { class: "btn b3" }), h("i", { class: "btn b4" }),
    h("div", { class: "screen" }, h("div", { class: "notch" }), h("div", { class: "urlbar", dir: "ltr", text: "معاينة" }), frame));
  const stage = h("section", { class: "stage" },
    h("div", { class: "p-preview pvwrap" }, pvMsg, device),
    h("div", { class: "codewrap" }, h("section", { class: "card pane p-files" }, h("h2", { text: "الملفات" }), tree),
      h("section", { class: "card pane p-code" }, h("div", { class: "row" }, pathLabel, h("div", { class: "row" }, saveBtn, delBtn)), editor)));
  const root = h("div", { class: "ws wsx", "data-tab": "preview" }, topbar, msg, tabs, h("div", { class: "wsmain" }, chat, stage));
  api("GET", `/api/projects/${id}/ai`).then((r) => { runBadge.textContent = "◷ ·" + r.tasks.length; }).catch(() => {});
  loadFeed();
  setTab("preview");
  queueMicrotask(async () => {
    try { await loadFiles(); if (state.files.some((f) => f.path === "index.html")) await openFile("index.html"); await refreshPreview(); }
    catch (err) { showMsg(msg, err.message); }
  });
  return shell("projects", root);
}


// ---------- settings: Gemini keys (Phase 3) ----------
async function settingsPage() {
  const msg = msgBox();
  const list = h("div", { class: "keys" });
  const input = h("input", { type: "password", dir: "ltr", autocomplete: "off", placeholder: "الصق مفتاح Gemini هنا", "aria-label": "مفتاح Gemini" });
  const addBtn = h("button", { text: "حفظ المفتاح" });
  const probeBtn = h("button", { class: "ghost", text: "اختبار كل المفاتيح (نداء حقيقي رخيص لكل مفتاح)" });
  const info = h("div", { class: "small muted" });
  const STATE = { ok: "سليم", cooldown: "في فترة انتظار (429)", invalid: "مرفوض من Gemini" };
  let probeRes = {};
  function draw(s) {
    info.textContent = `الموديلات: خفيف ${s.models.lite} · عادي ${s.models.standard} · قوي ${s.models.pro} · حد أقصى ${s.maxKeys} مفاتيح و${s.parallelCap} Agents في نفس الوقت`;
    addBtn.disabled = probeBtn.disabled = s.keys.length >= s.maxKeys;
    input.disabled = false;
    list.replaceChildren(...(s.keys.length ? s.keys.map((k) => h("div", { class: "keyrow card" },
      h("div", {}, h("strong", { dir: "ltr", text: "••••" + k.last4 }), " ", h("span", { class: "badge", text: STATE[k.state] || k.state }),
        k.cooling.length ? h("div", { class: "small muted", text: "انتظار: " + k.cooling.map((c) => c.seconds + " ث").join("، ") }) : null,
        k.reason ? h("div", { class: "small errtext", text: k.reason }) : null,
        probeRes[k.id] ? h("div", { class: "small " + (probeRes[k.id].ok ? "" : "errtext"), text: "آخر اختبار: " + probeRes[k.id].message }) : null),
      h("button", { class: "danger", text: "حذف", onclick: async () => {
        if (!confirm("حذف المفتاح ده؟")) return;
        try { draw(await api("DELETE", "/api/settings/ai/keys/" + k.id)); } catch (e) { showMsg(msg, e.message); } } }))) :
      [h("div", { class: "empty", text: "مفيش مفاتيح لسه. الفريق مش هيشتغل من غير مفتاح." })]));
  }
  addBtn.addEventListener("click", async () => {
    const key = input.value.trim();
    if (!key) { showMsg(msg, "الصق مفتاح Gemini في الخانة الأول وبعدين اضغط حفظ."); input.focus(); return; }
    addBtn.disabled = true;
    try {
      const s = await api("POST", "/api/settings/ai/keys", { key });
      input.value = ""; draw(s);
      showMsg(msg, "المفتاح اتضاف. اضغط «اختبار كل المفاتيح» عشان تتأكد إنه شغال.", "ok");
    }
    catch (e) { showMsg(msg, e.message); addBtn.disabled = false; }
  });
  probeBtn.addEventListener("click", async () => {
    probeBtn.disabled = true; showMsg(msg, "بيجرب المفاتيح واحد واحد...", "ok");
    try { const r = await api("POST", "/api/settings/ai/probe", {}); probeRes = Object.fromEntries(r.results.map((x) => [x.id, x]));
      const ok = r.results.filter((x) => x.ok).length; showMsg(msg, `${ok} من ${r.results.length} شغالين (موديل ${r.model})`, ok ? "ok" : "err"); draw(r.settings); }
    catch (e) { showMsg(msg, e.message); } finally { probeBtn.disabled = false; }
  });
  try { draw(await api("GET", "/api/settings/ai")); } catch (e) { showMsg(msg, e.message); }
  return shell("settings", h("h1", { text: "الإعدادات" }), msg,
    h("section", { class: "card" }, h("h2", { text: "مفاتيح Gemini" }),
      h("p", { class: "small muted", text: "المفاتيح بتتخزن على جهازك بس (data/secrets.json)، ومش بتظهر هنا غير آخر 4 حروف، ومش بتتسجل في أي لوج." }),
      info, list, h("div", { class: "row" }, input, addBtn), probeBtn));
}

// ---------- teams screen (live via SSE, polling fallback) ----------
let teamsStream = null;
function stopTeamsStream() { if (teamsStream) { teamsStream.stop(); teamsStream = null; } }

const STATE_LABEL = { idle: "فاضي", working: "شغّال", done: "خلّص", failed: "فشل" };

async function teamsPage() {
  const list = h("div", { class: "grid" }, h("p", {}, h("span", { class: "spin" }), " جاري التحميل..."));
  const live = h("span", { class: "badge", text: "..." });
  const box = msgBox();
  const render = (teams) => {
    const anyActivity = teams.some((t) => t.agents.some((a) => a.state !== "idle"));
    list.replaceChildren(...[
      !anyActivity && h("div", { class: "msg ok", text: "مفيش مهام شغالة دلوقتي. الوكلاء هيبدأوا يشتغلوا لما مرحلة الـ AI تتفعل، وهتشوف حالتهم هنا لحظة بلحظة." }),
      teams.map((t) => h("section", { class: "card" }, h("h2", { text: t.name }),
        h("div", { class: "list" }, t.agents.map((a) => h("div", { class: "item agent " + a.state },
          h("div", { class: "t" }, h("strong", { text: a.role }), h("span", { class: "small muted", dir: "ltr", text: a.name }),
            h("span", { class: "small", text: a.task || (a.state === "idle" ? "مفيش مهمة" : "") })),
          h("span", { class: "badge st-" + a.state, text: STATE_LABEL[a.state] }))))))].flat().filter(Boolean));
  };
  const form = h("form", { class: "row", onsubmit: async (e) => {
    e.preventDefault();
    try { const r = await api("POST", "/api/teams", { name: nameIn.value }); nameIn.value = ""; box.className = ""; render(r.teams); }
    catch (err) { showMsg(box, err.message); }
  } });
  const nameIn = h("input", { name: "name", maxlength: "40", required: true, placeholder: "اسم فريق جديد" });
  form.append(nameIn, h("button", { type: "submit", text: "إضافة فريق" }));

  const page = shell("teams", h("div", { class: "row" }, h("h1", { text: "الفرق" }), live), list,
    h("section", { class: "card" }, h("h2", { text: "فريق جديد" }), form, box));
  // live stream with polling fallback
  let es = null, timer = null, stopped = false;
  const setLive = (ok) => { live.textContent = ok ? "مباشر" : "بيعيد الاتصال..."; live.className = "badge" + (ok ? " pro" : ""); };
  const poll = async () => { try { render((await api("GET", "/api/teams")).teams); setLive(false); } catch { /* retry */ } };
  const connect = () => {
    if (stopped) return;
    es = new EventSource("/api/teams/stream");
    es.addEventListener("teams", (e) => { setLive(true); render(JSON.parse(e.data)); });
    es.onerror = () => { setLive(false); if (es.readyState === 2 && !timer) timer = setInterval(poll, 3000); };
  };
  stopTeamsStream();
  teamsStream = { stop() { stopped = true; if (es) es.close(); if (timer) clearInterval(timer); } };
  try { render((await api("GET", "/api/teams")).teams); } catch (err) { list.replaceChildren(h("div", { class: "msg err", text: err.message })); }
  connect();
  return page;
}

// ---------- router ----------
async function render() {
  const path = location.pathname;
  const isAuthPath = path === "/login" || path === "/register";
  if (!me) {
    try { me = await api("GET", "/api/me"); } catch (err) {
      if (err.status !== 401) { app.replaceChildren(h("div", { class: "center" }, h("div", { class: "msg err", text: err.message }))); return; }
    }
  }
  if (!me) {
    if (!isAuthPath) return go("/login");
    return app.replaceChildren(authPage(path === "/register" ? "register" : "login"));
  }
  if (isAuthPath) return go("/");
  stopTeamsStream(); wideNext = false; fullNext = false;
  const wp = /^\/projects\/([0-9a-f-]{36})$/.exec(path);
  if (wp) return app.replaceChildren(await workspacePage(wp[1]));
  if (path === "/settings") return app.replaceChildren(await settingsPage());
  if (path === "/teams") return app.replaceChildren(await teamsPage());
  if (path === "/projects") return app.replaceChildren(await projectsPage());
  if (path === "/") return app.replaceChildren(await dashboardPage());
  app.replaceChildren(shell("", h("div", { class: "empty" }, h("h1", { text: "الصفحة مش موجودة" }), h("a", { href: "/", "data-link": true, text: "ارجع للوحة التحكم" }))));
}
render();
