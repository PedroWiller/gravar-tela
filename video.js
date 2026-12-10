// Injetado na página pelo popup: lista os <video>, grava o escolhido com captureStream() e salva.
(() => {
  if (window.__gravadorVideo) return window.__gravadorVideo.show();

  const host = document.createElement("div");
  host.style.cssText = "all:initial;position:fixed;top:16px;right:16px;z-index:2147483647";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `
    <style>
      .box { font: 14px system-ui, sans-serif; background: #fff; color: #111; padding: 12px; border-radius: 8px;
             box-shadow: 0 4px 16px rgba(0,0,0,.3); width: 280px; }
      .top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
      select, button { font: inherit; width: 100%; margin: 4px 0; padding: 6px; box-sizing: border-box; }
      #close { width: auto; margin: 0; padding: 2px 8px; }
      #st { margin: 6px 0 0; font-size: 12px; }
    </style>
    <div class="box">
      <div class="top"><b>🎬 Gravar vídeo</b><button id="close" aria-label="Fechar">×</button></div>
      <select id="sel" aria-label="Vídeo"></select>
      <button id="rec">● Gravar</button>
      <p id="st" role="status"></p>
    </div>`;
  document.documentElement.append(host);
  const $ = (id) => root.getElementById(id);

  let list = [], recorder, chunks, timer, marked, mime;

  function fmt(s) {
    if (!isFinite(s)) return "ao vivo";
    s = Math.round(s);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  function refresh() {
    list = [...document.querySelectorAll("video")];
    $("sel").innerHTML = "";
    list.forEach((v, i) => $("sel").add(new Option(`Vídeo ${i + 1} — ${v.videoWidth}x${v.videoHeight} (${fmt(v.duration)})`, i)));
    $("rec").disabled = !list.length;
    $("st").textContent = list.length ? "" : "Nenhum vídeo encontrado nesta página.";
    mark();
  }

  // Contorna o vídeo selecionado para saber qual é.
  function mark() {
    if (marked) marked.style.outline = marked.dataset.gvOutline || "";
    marked = list[$("sel").value];
    if (marked) {
      marked.dataset.gvOutline = marked.style.outline;
      marked.style.outline = "4px solid #e53935";
    }
  }

  async function start() {
    const v = list[$("sel").value];
    if (v.paused) await v.play();
    // Lança erro em vídeo com DRM (Netflix etc.) ou vindo de outro domínio sem permissão.
    const stream = v.captureStream();
    // shortcut: grava as trilhas atuais; se o site trocar a fonte (ex.: anúncio no meio), a gravação para. Se isso incomodar, passar por canvas + AudioContext.
    const tracks = stream.getTracks();
    if (!stream.getVideoTracks().length) throw new Error("o vídeo ainda não carregou, dê play e tente de novo");

    chunks = [];
    mime = pickMime();
    // Grava na resolução do próprio vídeo; "maxima" porque reencodar perde qualidade a cada geração.
    const opts = recOptions(mime, "maxima", stream.getVideoTracks()[0], { width: v.videoWidth, height: v.videoHeight });
    recorder = new MediaRecorder(new MediaStream(tracks), opts);
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = save;
    recorder.start(1000);
    tracks.forEach((t) => (t.onended = stop));
    v.addEventListener("ended", stop, { once: true });

    const t0 = Date.now();
    const tick = () => ($("st").textContent = `● Gravando ${fmt((Date.now() - t0) / 1000)}${tracks.some((t) => t.kind === "audio") ? "" : " (sem áudio)"}`);
    tick();
    timer = setInterval(tick, 1000);
    $("rec").textContent = "■ Parar e salvar";
    $("sel").disabled = $("close").disabled = true;
  }

  function stop() {
    if (recorder?.state === "recording") recorder.stop();
  }

  async function save() {
    clearInterval(timer);
    $("rec").disabled = true;
    $("st").textContent = "Salvando...";
    try {
      const blob = new Blob(chunks, { type: mime });
      const folder = askFolder();
      const token = await chrome.runtime.sendMessage({ type: "token" });
      // O Blob vai para uma página da extensão via postMessage, porque só ela pode usar chrome.downloads.
      const frame = document.createElement("iframe");
      frame.style.display = "none";
      frame.src = chrome.runtime.getURL("saver.html");
      const loaded = new Promise((r) => (frame.onload = r));
      root.append(frame);
      await loaded;
      const res = await new Promise((resolve) => {
        const ch = new MessageChannel();
        ch.port1.onmessage = (e) => resolve(e.data);
        frame.contentWindow.postMessage({ token, blob, folder }, new URL(frame.src).origin, [ch.port2]);
      });
      frame.remove();
      $("st").textContent = res.ok ? `Salvo em Downloads/${res.folder}/` : "Erro ao salvar: " + res.error;
    } catch (e) {
      $("st").textContent = "Erro ao salvar: " + e.message;
    }
    chunks = [];
    $("rec").textContent = "● Gravar";
    $("rec").disabled = $("sel").disabled = $("close").disabled = false;
  }

  $("sel").onchange = mark;
  $("sel").onfocus = () => { if (recorder?.state !== "recording") refresh(); };
  $("rec").onclick = () => {
    if (recorder?.state === "recording") return stop();
    start().catch((e) => ($("st").textContent = "Não foi possível gravar: " + e.message));
  };
  $("close").onclick = () => {
    if (marked) marked.style.outline = marked.dataset.gvOutline || "";
    host.remove();
  };

  window.__gravadorVideo = {
    show() {
      if (!host.isConnected) document.documentElement.append(host);
      if (recorder?.state !== "recording") refresh();
    },
  };
  refresh();
})();
