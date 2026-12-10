// Baixa um stream HLS (.m3u8) sem tocar o vídeo: lê a playlist, baixa todos os segmentos em paralelo,
// decifra (AES-128) se preciso e junta tudo num MP4 (TS é convertido com mux.js; fMP4 é só concatenado).
const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const srcUrl = q.get("url");
const folder = sanitize(q.get("folder")) || "Gravacoes";
const name = sanitize(q.get("name")) || "video";
const referer = q.get("referer");
const CONCURRENCY = 6;
let cancelled = false;

const setStatus = (t) => ($("status").textContent = t);
const fail = (e) => { $("err").textContent = "Erro: " + (e?.message || e); setStatus("Interrompido."); $("bar").hidden = true; };
$("cancel").onclick = () => { cancelled = true; setStatus("Cancelado."); };

// Muitos CDNs exigem Referer/Origin da página original; o fetch da extensão não os envia sozinho.
async function spoofReferer() {
  let origin;
  try { origin = new URL(referer).origin; } catch { return; }
  const tab = await chrome.tabs.getCurrent();
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [tab.id],
    addRules: [{
      id: tab.id, priority: 1,
      action: { type: "modifyHeaders", requestHeaders: [
        { header: "referer", operation: "set", value: referer },
        { header: "origin", operation: "set", value: origin },
      ] },
      condition: { tabIds: [tab.id], resourceTypes: ["xmlhttprequest"] },
    }],
  });
}

async function retry(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      if (cancelled || i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 500 * i));
    }
  }
}
const get = (url) => retry(async () => {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${new URL(url).pathname}`);
  return r;
});

function attrs(s) {
  const o = {};
  for (const m of s.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) o[m[1]] = m[2].replace(/^"|"$/g, "");
  return o;
}

function parseMaster(text, base) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const audioWithUri = new Set();
  const variants = [];
  lines.forEach((l, i) => {
    if (l.startsWith("#EXT-X-MEDIA:")) {
      const a = attrs(l.slice(13));
      if (a.TYPE === "AUDIO" && a.URI) audioWithUri.add(a["GROUP-ID"]);
    } else if (l.startsWith("#EXT-X-STREAM-INF:")) {
      const a = attrs(l.slice(18));
      const uri = lines.slice(i + 1).find((x) => x && !x.startsWith("#"));
      if (uri) variants.push({ url: new URL(uri, base).href, bw: Number(a.BANDWIDTH) || 0, res: a.RESOLUTION || "", audio: a.AUDIO });
    }
  });
  variants.sort((a, b) => b.bw - a.bw);
  return { variants, audioWithUri };
}

function parseMedia(text, base) {
  const segs = [];
  let seq = 0, key = null, map = null, dur = 0, ended = false;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (l.startsWith("#EXT-X-MEDIA-SEQUENCE:")) seq = Number(l.split(":")[1]) || 0;
    else if (l.startsWith("#EXT-X-ENDLIST")) ended = true;
    else if (l.startsWith("#EXT-X-KEY:")) {
      const a = attrs(l.slice(11));
      if (a.METHOD === "NONE") key = null;
      else if (a.METHOD === "AES-128") key = { url: new URL(a.URI, base).href, iv: a.IV };
      else throw new Error(`Criptografia ${a.METHOD} não é suportada (provavelmente DRM).`);
    } else if (l.startsWith("#EXT-X-MAP:")) {
      map = new URL(attrs(l.slice(11)).URI, base).href;
    } else if (l.startsWith("#EXTINF:")) dur = parseFloat(l.slice(8)) || 0;
    else if (l && !l.startsWith("#")) {
      segs.push({ url: new URL(l, base).href, key, seq: seq + segs.length, dur });
    }
  }
  return { segs, map, ended };
}

const keys = new Map();
function importKey(url) {
  if (!keys.has(url)) keys.set(url, get(url).then((r) => r.arrayBuffer()).then((b) => crypto.subtle.importKey("raw", b, "AES-CBC", false, ["decrypt"])));
  return keys.get(url);
}
async function decrypt(buf, seg) {
  const iv = new Uint8Array(16);
  if (seg.key.iv) {
    const hex = seg.key.iv.replace(/^0x/i, "").padStart(32, "0");
    for (let i = 0; i < 16; i++) iv[i] = parseInt(hex.substr(i * 2, 2), 16);
  } else new DataView(iv.buffer).setUint32(12, seg.seq);
  return crypto.subtle.decrypt({ name: "AES-CBC", iv }, await importKey(seg.key.url), buf);
}
async function fetchSegment(seg) {
  const buf = await retry(async () => (await get(seg.url)).arrayBuffer());
  return seg.key ? decrypt(buf, seg) : buf;
}

async function download(playlistUrl, text) {
  const { segs, map, ended } = parseMedia(text, playlistUrl);
  if (!segs.length) throw new Error("A playlist não tem segmentos.");
  if (!ended) $("warn").textContent = "Esta é uma transmissão ao vivo: só o que já está disponível será baixado.";

  $("bar").hidden = false;
  $("bar").max = segs.length;
  const total = segs.reduce((s, x) => s + x.dur, 0);
  setStatus(`Baixando ${segs.length} segmentos${total ? ` (~${Math.round(total / 60)} min)` : ""}...`);

  // Pool de downloads em paralelo; o consumidor processa na ordem certa.
  const slots = segs.map(() => { const s = {}; s.p = new Promise((r) => (s.r = r)); return s; });
  let next = 0;
  const worker = async () => {
    while (next < segs.length && !cancelled) {
      const i = next++;
      try { slots[i].r({ buf: await fetchSegment(segs[i]) }); } catch (err) { slots[i].r({ err }); cancelled = true; }
    }
  };
  Array.from({ length: CONCURRENCY }, worker);

  const parts = [];
  if (map) parts.push(await (await get(map)).arrayBuffer());

  let tx, initPushed = false;
  for (let i = 0; i < segs.length; i++) {
    const { buf, err } = await slots[i].p;
    if (err) throw err;
    if (cancelled) throw new Error("cancelado");
    if (!map && new Uint8Array(buf)[0] === 0x47) { // MPEG-TS → MP4
      if (!tx) {
        tx = new muxjs.mp4.Transmuxer();
        tx.on("data", (s) => {
          if (!initPushed) { parts.push(s.initSegment); initPushed = true; }
          parts.push(s.data);
        });
      }
      tx.push(new Uint8Array(buf));
      tx.flush();
    } else parts.push(buf); // fMP4: já é MP4
    $("bar").value = i + 1;
    setStatus(`Baixando... ${i + 1}/${segs.length}`);
  }
  if (!parts.length) throw new Error("Nenhum dado de vídeo foi gerado.");

  setStatus("Salvando...");
  const url = URL.createObjectURL(new Blob(parts, { type: "video/mp4" }));
  const id = await chrome.downloads.download({ url, filename: `${folder}/${name}-${stamp()}.mp4`, saveAs: false });
  await new Promise((resolve) => chrome.downloads.onChanged.addListener(function on(d) {
    if (d.id === id && d.state && d.state.current !== "in_progress") { chrome.downloads.onChanged.removeListener(on); resolve(); }
  }));
  URL.revokeObjectURL(url);
  setStatus(`Pronto! Salvo em Downloads/${folder}/`);
  $("cancel").hidden = true;
}

async function main() {
  await spoofReferer();
  let url = srcUrl;
  let text = await (await get(url)).text();
  if (!text.includes("#EXTM3U")) throw new Error("Isto não parece uma playlist HLS.");

  if (text.includes("#EXT-X-STREAM-INF")) {
    const { variants, audioWithUri } = parseMaster(text, url);
    if (!variants.length) throw new Error("Nenhuma qualidade encontrada na playlist.");
    variants.forEach((v, i) => $("variants").add(new Option(`${v.res || "?"} · ${Math.round(v.bw / 1000)} kbps`, i)));
    $("pick").hidden = false;
    setStatus("Escolha a qualidade.");
    await new Promise((r) => ($("go").onclick = r));
    $("pick").hidden = true;
    const v = variants[$("variants").value];
    if (v.audio && audioWithUri.has(v.audio)) $("warn").textContent = "Este vídeo tem áudio em arquivo separado, que ainda não é suportado: o MP4 pode sair sem som.";
    url = v.url;
    text = await (await get(url)).text();
  }
  await download(url, text);
}

main().catch(fail);
