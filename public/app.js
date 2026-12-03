// CodeMind AI web client (Phase 1). Vanilla ES modules, no build step.
// All user-controlled text is rendered with textContent (never innerHTML).
const app = document.getElementById("app");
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

function shell(active, ...content) {
  const links = [["/", "لوحة التحكم", "dash"], ["/projects", "المشاريع", "projects"]];
  const nav = () => links.map(([href, label, key]) =>
    h("a", { href, "data-link": true, class: active === key ? "active" : "", text: label, ...(active === key ? { "aria-current": "page" } : {}) }));
  const who = h("div", { class: "small muted", text: me.user.displayName || me.user.email });
  return h("div", { class: "layout" },
    h("aside", { class: "side" },
      h("div", { class: "grad", text: "CodeMind AI" }), h("nav", {}, nav()),
      h("div", { class: "grow" }), who,
      h("button", { class: "ghost", text: "تسجيل خروج", onclick: logout })),
    h("div", {},
      h("header", { class: "topbar" }, h("div", { class: "grad", text: "CodeMind AI" }), h("nav", {}, nav()),
        h("button", { class: "ghost", text: "خروج", onclick: logout })),
      h("main", { class: "main" }, content)));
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
    h("div", { class: "t" }, h("strong", { text: p.name }),
      h("span", { class: "small muted", text: (p.description ? p.description.slice(0, 80) + " · " : "") + fmtDate(p.created_at) })),
    h("button", { class: "danger", text: "حذف", onclick: () => onDelete(p) }));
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
  if (path === "/projects") return app.replaceChildren(await projectsPage());
  if (path === "/") return app.replaceChildren(await dashboardPage());
  app.replaceChildren(shell("", h("div", { class: "empty" }, h("h1", { text: "الصفحة مش موجودة" }), h("a", { href: "/", "data-link": true, text: "ارجع للوحة التحكم" }))));
}
render();
