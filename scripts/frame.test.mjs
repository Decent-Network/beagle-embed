// The frame runs in the host's origin next to the visitor's key, and anybody can link to it.
// These run its script in a sandbox: what it writes (scripts), which relay it keeps, and whom it adds.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { buildFrameHtml, FRAME_HTML } from "../src/frame.js";

const ADDR = "Sw1d4dJQVyxC1VY1RyqcBg5oc8z7HgGT4r4qMpWBXDozt8BaEJ3s";
const SITE = "https://beagle.chat";
// beagle.chat's ChatWithUs settings (src/components/ChatWithUs.tsx).
const BEAGLE_CHAT = {
  react: "https://app.beagle.chat/vendor/react.production.min.js",
  reactDom: "https://app.beagle.chat/vendor/react-dom.production.min.js",
  qrcode: "https://app.beagle.chat/vendor/qrcode.js",
  peerWebrtc: "https://app.beagle.chat/vendor/peer-webrtc.js",
  chatComponents: "https://app.beagle.chat/vendor/chat-components.js",
  beagleWeb: "https://app.beagle.chat/beagle-web.js",
  beagleUi: "/vendor/beagle-ui.js",
};

function inlineScript(html) {
  const m = html.match(/<script>\n([\s\S]*?)\n<\/script>/);
  assert.ok(m, "frame has its inline script");
  return m[1];
}

/** parents: origins from the parent up to the top; [] = opened directly. */
function run(html, { origin = SITE, query = {}, parents = [SITE], session = {} } = {}) {
  const href = new URL("/beagle-frame.html?" + new URLSearchParams(query), origin).href;
  const location = new URL(href);
  const written = [];
  const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
  const sessionStorage = store();
  for (const [k, v] of Object.entries(session)) sessionStorage.setItem(k, v);
  const win = { location, navigator: { userAgent: "Chrome" }, localStorage: store(), sessionStorage, document: { write: (s) => written.push(s) }, URL, URLSearchParams, JSON };
  // The parent chain: a cross-origin window's location throws, as in a browser.
  let chain = win;
  const frames = [win];
  for (const o of parents) {
    const w = { get location() { if (o !== origin) throw new Error("SecurityError"); return new URL(o); } };
    chain.parent = w;
    frames.push(w);
    chain = w;
  }
  chain.parent = chain;
  const top = chain;
  for (const f of frames) f.top = top;
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(inlineScript(html), win);
  const scripts = written.filter((s) => s.startsWith("<script src=")).map((s) => JSON.parse(s.slice(12, s.indexOf("><"))));
  const module = written.find((s) => s.startsWith("<script type=module>")) || "";
  const ui = (module.match(/from ("[^"]*")/) || [])[1];
  const addr = (module.match(/var addr = ("[^"]*")/) || [])[1];
  return { scripts, ui: ui && JSON.parse(ui), addr: addr && JSON.parse(addr), bridge: win.__BEAGLE_BRIDGE__, written };
}

test("beagle.chat's chat opens as before: its six scripts and its own beagle-ui", () => {
  const r = run(FRAME_HTML, { query: { ...BEAGLE_CHAT, bridge: "wss://bridge.beagle.chat/relay-ws", address: ADDR } });
  assert.deepEqual(r.scripts, Object.values(BEAGLE_CHAT).slice(0, 6));
  assert.equal(r.ui, "https://beagle.chat/vendor/beagle-ui.js");
  assert.equal(r.bridge, "wss://bridge.beagle.chat/relay-ws");
  assert.equal(r.addr, ADDR);
});

test("a site's own files are named when the page is made, never in the address (interview.network's /api/beagle-ui)", () => {
  const query = { ...BEAGLE_CHAT, beagleUi: "/api/beagle-ui?v=friend-hold2" };
  assert.equal(run(FRAME_HTML, { origin: "https://interview.network", parents: ["https://interview.network"], query }).ui, undefined);
  const made = buildFrameHtml({ scripts: ["/api/beagle-ui"] });
  assert.equal(run(made, { origin: "https://interview.network", parents: ["https://interview.network"], query }).ui, "https://interview.network/api/beagle-ui?v=friend-hold2");
});

test("foreign scripts are never written: another host, a look-alike host, our host on another path, http, data:, javascript:", () => {
  const bad = [
    "https://evil.example/beagle-web.js",
    "https://app.beagle.chat.evil.example/beagle-web.js",
    "https://app-beagle.chat/beagle-web.js",
    "https://evil.example/app.beagle.chat/beagle-web.js",
    "https://app.beagle.chat/vendor/evil.js",
    "https://app.beagle.chat/vendor/../uploads/x.js",
    "https://app.beagle.chat:8443/beagle-web.js",
    "http://app.beagle.chat/beagle-web.js",
    "//evil.example/beagle-web.js",
    "data:text/javascript,alert(1)",
    "javascript:alert(1)",
    "/uploads/evil.js",
  ];
  for (const src of bad) {
    const r = run(FRAME_HTML, { query: { beagleWeb: src, beagleUi: src } });
    assert.deepEqual(r.scripts, [], src);
    assert.equal(r.ui, undefined, src);
    assert.equal(r.written.length, 0, src);
  }
});

test("relays: only ours, or what the site named when the page was made", () => {
  const q = (bridge) => ({ beagleUi: "/vendor/beagle-ui.js", bridge });
  assert.equal(run(FRAME_HTML, { query: q("wss://evil.example/relay-ws") }).bridge, "");
  assert.equal(run(FRAME_HTML, { query: q("wss://bridge.beagle.chat.evil.example/relay-ws") }).bridge, "");
  assert.equal(run(FRAME_HTML, { query: q("wss://evil.example/r,wss://im.beagle.chat/relay-ws") }).bridge, "wss://im.beagle.chat/relay-ws");
  const made = buildFrameHtml({ bridges: ["wss://relay.example.org/ws"] });
  assert.equal(run(made, { query: q("wss://relay.example.org/ws") }).bridge, "wss://relay.example.org/ws");
});

test("not opened directly, not framed by another site (parent or any ancestor): nothing runs", () => {
  const query = { ...BEAGLE_CHAT };
  for (const parents of [[], ["https://evil.example"], [SITE, "https://evil.example"], ["https://app.beagle.chat"]]) {
    const r = run(FRAME_HTML, { query: { ...query, address: ADDR }, parents });
    assert.equal(r.written.length, 0, JSON.stringify(parents));
    assert.equal(r.bridge, undefined);
  }
});

test("a link opened directly sends no friend request; inside our page the page's address is used", () => {
  const withLink = { ...BEAGLE_CHAT, address: ADDR };
  assert.equal(run(FRAME_HTML, { query: withLink, parents: [] }).written.length, 0, "a direct link runs nothing");
  assert.equal(run(FRAME_HTML, { query: withLink, parents: ["https://evil.example"] }).written.length, 0, "framed by another site");
  assert.equal(run(FRAME_HTML, { query: withLink }).addr, ADDR);
  assert.equal(run(FRAME_HTML, { query: { ...BEAGLE_CHAT, address: "x\";alert(1);//" } }).addr, "");
  assert.equal(run(FRAME_HTML, { query: BEAGLE_CHAT }).addr, "");
});

test("a site's lists take only exact https files or exact paths, and wss relays", () => {
  for (const bad of ["https://cdn.example", "https://cdn.example/", "//cdn.example/x.js", "http://cdn.example/x.js", "/x.js?v=1", "/x.js#a", "data:text/javascript,1", "", 5]) {
    assert.throws(() => buildFrameHtml({ scripts: [bad] }), TypeError, String(bad));
  }
  for (const bad of ["ws://relay.example/ws", "https://relay.example/ws", "wss://u:p@relay.example/ws"]) {
    assert.throws(() => buildFrameHtml({ bridges: [bad] }), TypeError, bad);
  }
  assert.doesNotThrow(() => buildFrameHtml({ scripts: ["https://cdn.example/x.js", "/api/beagle-ui"], bridges: ["wss://relay.example/ws"] }));
  assert.doesNotMatch(buildFrameHtml({ scripts: ["/a</script><script>alert(1)//"] }), /<\/script><script>alert/);
});
