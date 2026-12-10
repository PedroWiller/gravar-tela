// Tokens de uso único: o saver.html fica acessível a qualquer site, então só salva
// quando quem pede tem um token que só o nosso script injetado consegue obter.
const tokens = new Set();

// ---- Detecção de vídeos pela rede (estilo IDM) -------------------------------------------
// Guardamos por aba, em storage.session (o service worker pode ser encerrado a qualquer momento).
// As escritas são enfileiradas para duas respostas simultâneas não se sobrescreverem.
let queue = Promise.resolve();
const withTab = (tabId, fn) =>
  (queue = queue.then(async () => {
    const key = `tab:${tabId}`;
    const list = (await chrome.storage.session.get(key))[key] || [];
    const out = fn(list);
    if (out) await chrome.storage.session.set({ [key]: out });
    return out || list;
  }).catch(() => []));

const header = (d, name) => d.responseHeaders?.find((h) => h.name.toLowerCase() === name)?.value || "";

chrome.webRequest.onHeadersReceived.addListener(
  (d) => {
    if (d.tabId < 0 || d.statusCode >= 400) return;
    let path;
    try { path = new URL(d.url).pathname.toLowerCase(); } catch { return; }
    if (/\.(ts|m4s|m4a|aac|mp3|vtt|jpg|png|js|css)$/.test(path)) return; // segmentos e lixo
    const ct = header(d, "content-type").toLowerCase();

    let kind;
    if (path.endsWith(".m3u8") || ct.includes("mpegurl")) kind = "hls";
    else if (path.endsWith(".webm") || ct.startsWith("video/webm")) kind = "webm";
    else if (/\.(mp4|m4v)$/.test(path) || ct.startsWith("video/mp4")) kind = "mp4";
    else return;

    // Tamanho total: em respostas parciais (206) vem em Content-Range ("bytes 0-99/12345").
    const total = Number(header(d, "content-range").split("/")[1]) || Number(header(d, "content-length")) || 0;
    if (kind !== "hls" && total && total < 150_000) return; // pedaços, anúncios, previews

    withTab(d.tabId, (list) => {
      const key = new URL(d.url).origin + path;
      const rest = list.filter((v) => v.key !== key); // mantém a URL mais recente (tokens expiram)
      rest.push({ key, url: d.url, kind, size: total, ts: Date.now() });
      chrome.action.setBadgeText({ tabId: d.tabId, text: String(rest.length) });
      chrome.action.setBadgeBackgroundColor({ tabId: d.tabId, color: "#e53935" });
      return rest.slice(-30);
    });
  },
  { urls: ["<all_urls>"], types: ["media", "xmlhttprequest", "other"] },
  ["responseHeaders"]
);

// Navegou para outra página na mesma aba: a lista antiga não vale mais.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === "loading" && info.url) {
    chrome.storage.session.remove(`tab:${tabId}`);
    chrome.action.setBadgeText({ tabId, text: "" });
  }
});
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(`tab:${tabId}`));

// ---- Mensagens ----------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === "token") {
    const t = crypto.randomUUID();
    tokens.add(t);
    reply(t);
  } else if (msg?.type === "consume") {
    reply(tokens.delete(msg.token));
  } else if (msg?.type === "list") {
    withTab(msg.tabId, () => null).then(reply);
    return true;
  } else if (msg?.type === "download") {
    // Só aceita pedidos vindos de páginas da própria extensão (popup).
    if (sender.id !== chrome.runtime.id || sender.tab) return;
    chrome.downloads.download({ url: msg.url, filename: msg.filename, saveAs: false })
      .then(() => reply({ ok: true }), (e) => reply({ error: e.message }));
    return true;
  }
});
