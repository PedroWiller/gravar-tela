const $ = (id) => document.getElementById(id);
const msg = (t) => ($("msg").textContent = t);

// O popup fecha ao perder o foco, por isso a gravação de tela roda numa aba própria
// e a de vídeo roda dentro da página.
$("screen").onclick = () => {
  chrome.tabs.create({ url: "recorder.html" });
  window.close();
};

$("video").onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["util.js", "video.js"] });
    window.close();
  } catch (e) {
    msg("Não dá para gravar nesta página: " + e.message);
  }
};

const folder = () => sanitize($("folder").value) || "Gravacoes";
const fmtSize = (n) => (n ? (n >= 1e9 ? (n / 1e9).toFixed(2) + " GB" : (n / 1e6).toFixed(1) + " MB") : "tamanho desconhecido");

async function init() {
  const saved = (await chrome.storage.local.get("folder")).folder;
  if (saved) $("folder").value = saved;
  $("folder").onchange = () => chrome.storage.local.set({ folder: folder() });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const base = sanitize(tab.title).slice(0, 80) || "video";
  const list = (await chrome.runtime.sendMessage({ type: "list", tabId: tab.id })) || [];
  $("empty").hidden = list.length > 0;

  for (const v of list.slice().reverse()) {
    const u = new URL(v.url);
    const li = document.createElement("li");
    li.innerHTML = `<span class="tag"></span><div class="info"><div class="url"></div><div class="meta"></div></div><button>Baixar</button>`;
    li.querySelector(".tag").textContent = v.kind.toUpperCase();
    li.querySelector(".url").textContent = u.hostname + u.pathname;
    li.querySelector(".url").title = v.url;
    li.querySelector(".meta").textContent = v.kind === "hls" ? "stream → converte para MP4" : fmtSize(v.size);
    li.querySelector("button").onclick = () => download(v, tab, base);
    $("list").append(li);
  }
}

async function download(v, tab, base) {
  const dir = folder();
  await chrome.storage.local.set({ folder: dir });
  if (v.kind === "hls") {
    // O download dos segmentos roda numa aba da extensão (o popup fecharia no meio).
    const p = new URLSearchParams({ url: v.url, folder: dir, name: base, referer: tab.url || "" });
    chrome.tabs.create({ url: chrome.runtime.getURL("hls.html?" + p) });
    return window.close();
  }
  const r = await chrome.runtime.sendMessage({
    type: "download",
    url: v.url,
    filename: `${dir}/${base}-${stamp()}.${v.kind}`,
  });
  if (r?.error) return msg("Erro ao baixar: " + r.error);
  msg("");
  window.close(); // o progresso aparece na barra de downloads do Chrome
}

init();
