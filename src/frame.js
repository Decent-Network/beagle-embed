// The panel document a host serves at /beagle-frame.html.
//
// A real same-origin URL, not about:blank. about:blank shares the host page's
// session history on Safari, so the chat's back button leaves the site. The
// script choices stay in the query string: setting location.hash from the
// frame can push the host page.
//
// This page runs in the host's origin, next to the visitor's Beagle key
// (beagle-connect:identity), and anybody can make a link to it. So nothing in
// its own address decides what runs or where it connects:
//   - scripts: only the exact files (origin + path) written into the page when
//     it is made — app.beagle.chat's vendor files and beagle-web.js, the site's
//     own /vendor/beagle-ui.js and /vendor/peer-webrtc.js, and what the site
//     names in buildFrameHtml({ scripts }). The query only picks among them;
//   - relays: only bridge.beagle.chat and im.beagle.chat, or what the site
//     names in buildFrameHtml({ bridges });
//   - it runs only inside a page of its own origin (every ancestor): opened
//     directly by a link, or framed by another site, it does nothing at all —
//     no scripts and no friend request. So the address in the query is one the
//     site's own page put there (openChat), never one from a stranger's link.
// A profile, when the host passed one, is in sessionStorage under
// beagle-embed:profile — too large for a query string once it carries a picture.

/** Scripts every frame may load: app.beagle.chat's files and the site's own copies. */
export const FRAME_SCRIPTS = Object.freeze([
  "https://app.beagle.chat/vendor/react.production.min.js",
  "https://app.beagle.chat/vendor/react-dom.production.min.js",
  "https://app.beagle.chat/vendor/qrcode.js",
  "https://app.beagle.chat/vendor/peer-webrtc.js",
  "https://app.beagle.chat/vendor/chat-components.js",
  "https://app.beagle.chat/beagle-web.js",
  "/vendor/beagle-ui.js",
  "/vendor/peer-webrtc.js",
]);

/** Relays every frame may use. */
export const FRAME_BRIDGES = Object.freeze([
  "wss://bridge.beagle.chat/relay-ws",
  "wss://im.beagle.chat/relay-ws",
]);

function check(list, what, test) {
  if (!Array.isArray(list)) throw new TypeError(`${what} must be an array`);
  for (const item of list) {
    if (typeof item !== "string" || !test(item)) throw new TypeError(`${what}: not allowed: ${JSON.stringify(item)}`);
  }
  return list;
}

// A script entry: an https URL with a path, or an exact path on the site ("/…", not "//…").
const scriptEntry = (s) => {
  if (/^\/(?!\/)/.test(s)) return !/[?#\\]/.test(s);
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.search && !u.hash && !u.username && !u.password && u.pathname !== "/";
  } catch { return false; }
};
const bridgeEntry = (s) => { try { const u = new URL(s); return u.protocol === "wss:" && !u.username && !u.password; } catch { return false; } };

// Inside a <script>: JSON, with "<" escaped so nothing can close the tag.
const inline = (value) => JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * The frame document, with the allowed scripts and relays written in.
 * `scripts`: more files this site serves (exact, e.g. "/api/beagle-ui"); `bridges`: more relays.
 */
export function buildFrameHtml({ scripts = [], bridges = [] } = {}) {
  const allowScripts = [...FRAME_SCRIPTS, ...check(scripts, "scripts", scriptEntry)];
  const allowBridges = [...FRAME_BRIDGES, ...check(bridges, "bridges", bridgeEntry)];
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;height:100%;background:#0b0b0f}</style>
</head>
<body>
<div id="root"></div>
<script>
(function () {
  // Written when this page was made; nothing in the address can add to them.
  var SCRIPTS = ${inline(allowScripts)};
  var BRIDGES = ${inline(allowBridges)};
  // Only inside a page of this origin: every ancestor, not just the parent.
  function ownParent() {
    try {
      if (window.parent === window) return false;
      var w = window;
      while (w !== w.top) {
        w = w.parent;
        if (w.location.origin !== location.origin) return false;
      }
      return true;
    } catch (e) { return false; }
  }
  if (!ownParent()) return;
  var allowed = [];
  for (var s = 0; s < SCRIPTS.length; s++) {
    try { var a = new URL(SCRIPTS[s], location.origin); allowed.push(a.origin + a.pathname); } catch (e) {}
  }
  function safe(value) {
    if (!value) return "";
    try {
      var u = new URL(value, location.href);
      if (u.protocol !== "https:" && u.protocol !== "http:") return "";
      return allowed.indexOf(u.origin + u.pathname) >= 0 ? u.href : "";
    } catch (e) { return ""; }
  }
  try {
    var ua = navigator.userAgent || "";
    if (/AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/.test(ua)) {
      localStorage.setItem("beagle-web:backend", "ls");
    }
  } catch (e) {}
  var q = new URLSearchParams(location.search);
  globalThis.__BEAGLE_BRIDGE__ = (q.get("bridge") || "").split(",").filter(function (r) { return BRIDGES.indexOf(r) >= 0; }).join(",");
  try {
    var mirror = "beagle-web:kv:identity";
    if (!localStorage.getItem(mirror)) {
      var raw = localStorage.getItem("beagle-connect:identity");
      if (raw) {
        var file = JSON.parse(raw);
        if (file && file.format === "decent-peer-tox-keypair-v1" && typeof file.publicKey === "string" && typeof file.secretKey === "string") {
          localStorage.setItem(mirror, JSON.stringify({ v: { format: file.format, publicKey: file.publicKey, secretKey: file.secretKey } }));
        }
      }
    }
  } catch (e) {}
  var names = ["react", "reactDom", "qrcode", "peerWebrtc", "chatComponents", "beagleWeb"];
  for (var i = 0; i < names.length; i++) {
    var src = safe(q.get(names[i]) || "");
    if (src) document.write("<script src=" + JSON.stringify(src) + "><\\/script>");
  }
  var ui = safe(q.get("beagleUi") || "");
  if (!ui) return;
  // Set by the site's own page (we are inside it, see ownParent); a Carrier address or nothing.
  var address = q.get("address") || "";
  if (!/^[1-9A-HJ-NP-Za-km-z]{30,80}$/.test(address)) address = "";
  document.write("<script type=module>import { mount, setUiHost } from " + JSON.stringify(ui) + ";\\n"
    + "setUiHost({ hostNeedsWelcome: true, hostPrefersRtcFile: true, hostHasKeyBackup: true, hostAssistant: false, hostEnsWrite: false,"
    + " fileUrl: function (name) { return '/api/file-download?name=' + encodeURIComponent(name); },"
    + " fileDownloadUrl: function (name) { return '/api/file-download?name=' + encodeURIComponent(name) + '&dl=1'; } });\\n"
    + "mount(document.getElementById('root'));\\n"
    + "var raw = ''; try { raw = sessionStorage.getItem('beagle-embed:profile') || ''; } catch (e) {}\\n"
    + "if (!raw) {} else { var profile; try { profile = JSON.parse(raw); } catch (e) { profile = null; }\\n"
    + "var want = profile && String(profile.name || '').trim();\\n"
    + "if (want && want !== 'visitor') { var n = 0; var tick = function () {\\n"
    + "fetch('/api/state').then(function (r) { return r.json(); }).then(function (j) {\\n"
    + "var me = j.me || {}; var held = String(me.name || '').trim();\\n"
    + "if (!(me.userId || me.hasIdentity)) throw new Error('wait');\\n"
    + "if (held === want) return;\\n"
    + "var punk = Number.isInteger(profile.punkId) ? profile.punkId : null;\\n"
    + "var avatar = typeof profile.avatarDataUrl === 'string' && profile.avatarDataUrl.indexOf('data:image/') === 0 ? profile.avatarDataUrl : null;\\n"
    + "return fetch('/api/set-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: want, description: profile.description || '', punkId: punk, avatarDataUrl: avatar, onboarded: true }) });\\n"
    + "}).catch(function () { if (n++ < 20) setTimeout(tick, 300); }); }; tick(); } }\\n"
    + "var addr = " + JSON.stringify(address) + ";\\n"
    + "if (addr) { var asked = 'beagle-embed:asked:' + addr; var have = ''; try { have = sessionStorage.getItem(asked) || ''; } catch (e) {}\\n"
    + "if (!have) { var a = 0; var ask = function () {\\n"
    + "fetch('/api/state').then(function (r) { return r.json(); }).then(function (j) {\\n"
    + "var me = j.me || {}; if (!(me.userId || me.hasIdentity) || !String(me.name || '').trim()) throw new Error('wait');\\n"
    + "return fetch('/api/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address: addr, hello: 'Hello from the beagle.chat panel' }) });\\n"
    + "}).then(function () { try { sessionStorage.setItem(asked, '1'); } catch (e) {} }).catch(function () { if (a++ < 40) setTimeout(ask, 500); }); }; ask(); } }\\n"
    + "<\\/script>");
})();
</script>
</body>
</html>
`;
}

/** The frame with the default lists: what frame/beagle-frame.html holds. */
export const FRAME_HTML = buildFrameHtml();
