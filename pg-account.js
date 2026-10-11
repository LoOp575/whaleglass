/* PumpGlass Pro: правая часть шапки (SIGN IN / GET PRO / аватар и меню аккаунта).
   Один файл на все страницы обоих серверов. Ничего не рисует, пока /pro/me не скажет enabled:true
   (флаг PRO_ENABLED или cookie предпросмотра). Переключатель языка (.pg-lang) переносится внутрь нашего блока,
   чтобы порядок был: язык | SIGN IN | GET PRO. */
(function () {
  "use strict";
  if (window.__pgAcc) return; window.__pgAcc = 1;
  if (/[?&](shot|card)=1/.test(location.search)) return;

  var LANGS = ["ru","tr","vi","es","id","de","fr","ko","ja","pt","ar"];
  var m = location.pathname.match(/^\/(ru|tr|vi|es|id|de|fr|ko|ja|pt|ar)(\/|$)/);
  var L = m ? m[1] : "en";
  function lp(p) { return L === "en" ? p : "/" + L + p; }

  var T = {
    en: {in:"SIGN IN", get:"GET PRO", until:"Pro until {d}", renew:"Renew", getm:"Get Pro", tg:"Connect Telegram", gg:"Connect Google", out:"Sign out", acc:"Account"},
    ru: {in:"ВОЙТИ", get:"ПОДКЛЮЧИТЬ PRO", until:"Pro до {d}", renew:"Продлить", getm:"Подключить Pro", tg:"Подключить Telegram", gg:"Подключить Google", out:"Выйти", acc:"Аккаунт"},
    tr: {in:"GİRİŞ", get:"PRO'YU AL", until:"Pro {d} tarihine kadar", renew:"Yenile", getm:"Pro'yu al", tg:"Telegram'ı bağla", gg:"Google'ı bağla", out:"Çıkış yap", acc:"Hesap"},
    vi: {in:"ĐĂNG NHẬP", get:"NÂNG CẤP PRO", until:"Pro đến {d}", renew:"Gia hạn", getm:"Nâng cấp Pro", tg:"Kết nối Telegram", gg:"Kết nối Google", out:"Đăng xuất", acc:"Tài khoản"},
    es: {in:"ENTRAR", get:"OBTENER PRO", until:"Pro hasta el {d}", renew:"Renovar", getm:"Obtener Pro", tg:"Conectar Telegram", gg:"Conectar Google", out:"Cerrar sesión", acc:"Cuenta"},
    id: {in:"MASUK", get:"DAPATKAN PRO", until:"Pro hingga {d}", renew:"Perpanjang", getm:"Dapatkan Pro", tg:"Hubungkan Telegram", gg:"Hubungkan Google", out:"Keluar", acc:"Akun"},
    de: {in:"ANMELDEN", get:"PRO HOLEN", until:"Pro bis {d}", renew:"Verlängern", getm:"Pro holen", tg:"Telegram verbinden", gg:"Google verbinden", out:"Abmelden", acc:"Konto"},
    fr: {in:"CONNEXION", get:"PASSER À PRO", until:"Pro jusqu'au {d}", renew:"Renouveler", getm:"Passer à Pro", tg:"Connecter Telegram", gg:"Connecter Google", out:"Se déconnecter", acc:"Compte"},
    ko: {in:"로그인", get:"PRO 시작하기", until:"Pro {d}까지", renew:"연장", getm:"Pro 시작하기", tg:"Telegram 연결하기", gg:"Google 연결하기", out:"로그아웃", acc:"계정"},
    ja: {in:"ログイン", get:"PROにする", until:"Pro：{d}まで", renew:"更新", getm:"Proにする", tg:"Telegramを接続", gg:"Googleを接続", out:"ログアウト", acc:"アカウント"},
    pt: {in:"ENTRAR", get:"ASSINAR PRO", until:"Pro até {d}", renew:"Renovar", getm:"Assinar Pro", tg:"Conectar Telegram", gg:"Conectar Google", out:"Sair", acc:"Conta"},
    ar: {in:"تسجيل الدخول", get:"احصل على Pro", until:"Pro حتى {d}", renew:"تجديد", getm:"احصل على Pro", tg:"اربط Telegram", gg:"اربط Google", out:"تسجيل الخروج", acc:"الحساب"}
  };
  var t = T[L] || T.en;

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
  function fmtDate(ts) {
    try { return new Intl.DateTimeFormat(L === "pt" ? "pt-BR" : L, {day:"numeric", month:"short", year:"numeric"}).format(new Date(ts * 1000)); }
    catch (e) { return new Date(ts * 1000).toISOString().slice(0, 10); }
  }

  var BOLT = '<svg class="pa-bolt" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg>';
  var USER = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>';
  var CARET = '<svg class="pa-caret" viewBox="0 0 24 24" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';

  var GLOBE = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#C9CEC6" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/></svg>');
  var CSS =
    ".pgx-tab{font-weight:400!important}" +
    ".pa{display:flex;align-items:center;gap:10px;margin-left:auto;flex:none;font-family:'JetBrains Mono',ui-monospace,monospace}" +
    ".pa .pg-lang{position:relative!important;right:auto!important;top:auto!important;margin:0!important}" +
    ".pa .pg-lang-b{height:32px!important;border:0!important;background:transparent!important;padding:0 6px!important;gap:6px!important;font-weight:500!important;font-size:12px!important;color:#C9CEC6!important}" +
    ".pa .pg-lang-b:before{content:'';width:15px;height:15px;background:url(\"" + GLOBE + "\") no-repeat center/contain;flex:none}" +
    ".pa .pg-lang-b:hover{color:#F2F5F2!important}" +
    ".pa a,.pa button{text-decoration:none}" +
    ".pa-user{width:32px;height:32px;border-radius:50%;background:#1A1E1A;display:inline-flex;align-items:center;justify-content:center;flex:none}" +
    ".pa-user:hover{background:#242A24}" +
    ".pa-user svg{width:16px;height:16px;fill:none;stroke:#C9CEC6;stroke-width:1.8;stroke-linecap:round}" +
    ".pa-pro{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 14px;border-radius:8px;background:#E2E5E0;color:#070807!important;font:600 12px 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.6px;white-space:nowrap}" +
    ".pa-pro:hover{background:#FFFFFF}" +
    ".pa-bolt{width:12px;height:12px;fill:none;stroke:#070807;stroke-width:2.4;stroke-linejoin:round}" +
    ".pa-s{display:none}" +
    ".pa-me{position:relative}" +
    ".pa-mb{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 11px 0 3px;border:0;border-radius:999px;background:#1A1E1A;color:#96E75B;cursor:pointer;font:600 11px 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.8px}" +
    ".pa-mb:hover{background:#242A24}" +
    ".pa-mb.only{padding:0;width:32px;justify-content:center}" +
    ".pa-av{width:26px;height:26px;border-radius:50%;background:#3A4458;color:#E2E5E0;display:inline-flex;align-items:center;justify-content:center;font:600 12px system-ui,sans-serif;overflow:hidden;flex:none}" +
    ".pa-mb.only .pa-av{width:32px;height:32px}" +
    ".pa-av img{width:100%;height:100%;object-fit:cover}" +
    ".pa-caret{display:none}" +
    ".pa-m{display:none;position:absolute;right:0;top:calc(100% + 8px);min-width:230px;padding:6px;background:#0E110E;border:1px solid #2A302A;border-radius:10px;box-shadow:0 12px 30px -10px rgba(0,0,0,.8);z-index:210}" +
    ".pa-me.open .pa-m{display:block}" +
    ".pa-m .h{padding:8px 10px 6px;color:#F2F5F2;font:500 12.5px system-ui,sans-serif;word-break:break-all}" +
    ".pa-m .u{padding:0 10px 8px;color:#96E75B;font:500 12px system-ui,sans-serif;border-bottom:1px solid #1E231E;margin-bottom:4px}" +
    ".pa-m a{display:block;padding:8px 10px;border-radius:6px;color:#E2E5E0!important;font:500 12.5px system-ui,sans-serif;white-space:nowrap}" +
    ".pa-m a:hover{background:#171C17}" +
    ".pa-m a.dim{color:#8A928A!important}" +
    "@media (max-width:900px){" +
      ".pa .pg-lang-b:before{display:none}.pa .pg-lang-b svg{display:none}.pa .pg-lang-b{padding:0 6px!important}" +
      ".pa-user{background:transparent;width:30px;height:30px}.pa-user svg{width:19px;height:19px}" +
      ".pa-pro{height:28px!important;font-size:11.5px}" +
      ".pa{position:absolute;right:12px;top:11px;gap:6px;margin:0}" +
      ".pa-pro{order:-1;padding:0 10px;height:32px}" +
      ".pa-l{display:none}.pa-s{display:inline}" +
      ".pa .pg-lang-b{padding:0 4px!important}" +
      ".pa-mb{padding:0 9px 0 3px}" +
    "}" +
    "body.shot-mode .pa{display:none!important}" +
    "[dir=rtl] .pa-m{right:auto;left:0}";

  var KEY = "pg_me";
  var nav = null, box = null, styled = false, last = "";

  function build(d) {
    var here = location.pathname + location.search;
    var proBtn = '<a class="pa-pro" href="' + esc(lp("/pricing")) + '">' + BOLT +
                 '<span class="pa-l">' + esc(t.get) + '</span><span class="pa-s">PRO</span></a>';
    if (!d.signed_in) {
      return '<a class="pa-user" href="' + esc(lp("/signin") + "?next=" + encodeURIComponent(here)) + '" aria-label="' + esc(t.in) + '" title="' + esc(t.in) + '">' + USER + "</a>" + proBtn;
    }
    var av = d.avatar_url && (/^https:\/\//.test(d.avatar_url) || /^\/[^\/]/.test(d.avatar_url))
      ? '<img src="' + esc(d.avatar_url) + '" alt="" referrerpolicy="no-referrer">'
      : esc((d.initial || "?").slice(0, 1));
    var items = '<div class="h">' + esc(d.display || d.email || t.acc) + "</div>";
    if (d.pro) items += '<div class="u">' + esc(t.until.replace("{d}", fmtDate(d.pro_until))) + "</div>";
    items += '<a href="' + esc(lp("/pricing")) + '">' + esc(d.pro ? t.renew : t.getm) + "</a>";
    if (!d.tg_connected) items += '<a href="' + esc(lp("/signin")) + '">' + esc(t.tg) + "</a>";
    if (!d.google_connected) items += '<a href="' + esc(lp("/signin")) + '">' + esc(t.gg) + "</a>";
    items += '<a class="dim" href="' + esc("/pro/logout?next=" + encodeURIComponent(here)) + '">' + esc(t.out) + "</a>";
    var btn = d.pro
      ? '<button type="button" class="pa-mb pro" aria-haspopup="true"><span class="pa-av">' + av + '</span><span>PRO</span>' + CARET + "</button>"
      : '<button type="button" class="pa-mb only" aria-haspopup="true" aria-label="' + esc(t.acc) + '"><span class="pa-av">' + av + "</span></button>";
    return '<div class="pa-me">' + btn + '<div class="pa-m" role="menu">' + items + "</div></div>" + (d.pro ? "" : proBtn);
  }

  function takeLang() {
    var lg = nav && nav.querySelector(".pg-lang");
    if (lg && box && lg.parentNode !== box) box.insertBefore(lg, box.firstChild);
    return !!lg;
  }

  function bindMenu() {
    var me = box.querySelector(".pa-me");
    if (!me) return;
    me.querySelector("button").addEventListener("click", function (e) { e.stopPropagation(); me.classList.toggle("open"); });
    var o = me.querySelector("a.dim");
    if (o) o.addEventListener("click", function () { try { localStorage.setItem(KEY, JSON.stringify({enabled: true, signed_in: false})); } catch (e) {} });
  }

  function render(d) {
    var sig = JSON.stringify([d.enabled, d.signed_in, d.pro, d.pro_until, d.display, d.avatar_url, d.initial, d.tg_connected]);
    if (sig === last) return;
    last = sig;
    nav = nav || document.querySelector(".pgx-nav .pgx-wrap");
    if (!nav) return;
    if (!d.enabled) {
      if (box) { var lg = box.querySelector(".pg-lang"); if (lg) nav.appendChild(lg); box.remove(); box = null; }
      return;
    }
    if (!styled) { var st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st); styled = true; }
    var lgKeep = box && box.querySelector(".pg-lang");
    if (!box) { box = document.createElement("div"); box.className = "pa"; nav.appendChild(box); }
    box.innerHTML = build(d);
    if (lgKeep) box.insertBefore(lgKeep, box.firstChild);
    if (!takeLang()) {
      var mo = new MutationObserver(function () { if (takeLang()) mo.disconnect(); });
      mo.observe(nav, {childList: true});
      setTimeout(function () { mo.disconnect(); }, 8000);
    }
    bindMenu();
  }

  document.addEventListener("click", function (e) {
    var me = box && box.querySelector(".pa-me");
    if (me && !me.contains(e.target)) me.classList.remove("open");
  });
  document.addEventListener("keydown", function (e) {
    var me = box && box.querySelector(".pa-me");
    if (me && e.key === "Escape") me.classList.remove("open");
  });

  /* сразу из памяти, потом уточняем у сервера */
  var prev = null;
  try { var c = JSON.parse(localStorage.getItem(KEY) || "null"); prev = c; if (c && c.enabled) render(c); } catch (e) {}   // no cache: draw nothing until /pro/me answers
  function refresh() {
    fetch("/pro/me", {credentials: "same-origin", cache: "no-store"})
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d) return;
        if (prev && d.enabled){                       // what changed since the last page: sign in, Telegram, Pro
          if (!prev.signed_in && d.signed_in) track("login");
          if (prev.signed_in && d.signed_in && !prev.tg_connected && d.tg_connected) track("tg_connect");
          if (prev.signed_in && d.signed_in && !prev.pro && d.pro) track("pay_success");
        }
        prev = d;
        try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) {}
        render(d);
      })
      .catch(function () {});
  }
  /* ---- pro funnel events: the site counter defines window.pgTrack a bit later on the page */
  function track(e, m){ (function t(n){ if (window.pgTrack) window.pgTrack(e, (m || "").slice(0, 60)); else if (n < 40) setTimeout(function(){ t(n + 1); }, 250); })(0); }
  function place(a){
    var cls = (a.className && typeof a.className === "string" ? a.className.split(" ")[0] : "") || (a.closest("footer") ? "footer" : "link");
    var sec = location.pathname.replace(/^\/(ru|tr|vi|es|id|de|fr|ko|ja|pt|ar)(?=\/|$)/, "").split("/")[1] || "home";
    return cls + "@" + sec;
  }
  document.addEventListener("click", function (e) {
    var row = e.target.closest && e.target.closest("tr.pc-lk");
    var a = e.target.closest && e.target.closest("a[href]");
    if (a && /(^|\/)pricing\/?(\?|#|$)/.test(a.getAttribute("href"))) track("unlock_click", place(a));
    else if (row) track("unlock_click", "pc-row@pump-catcher");
  }, true);
  document.addEventListener("submit", function (e) {
    var f = e.target; if (!f || !/\/pricing\/order/.test(f.getAttribute("action") || "")) return;
    var pl = f.querySelector('[name="plan"]'); track("plan_select", pl ? pl.value : "");
  }, true);
  if (/^(\/(ru|tr|vi|es|id|de|fr|ko|ja|pt|ar))?\/pricing\/?$/.test(location.pathname)) track("pricing_view");

  if (document.querySelector(".pgx-nav .pgx-wrap")) refresh();
  else document.addEventListener("DOMContentLoaded", refresh);
})();
