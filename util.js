// Compartilhado por recorder.html, saver.html e o script injetado na página.

// Remove caracteres inválidos em nomes de pasta e impede "../" sair de Downloads.
function sanitize(name) {
  return String(name ?? "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/^\.+/, "").trim();
}
console.assert(sanitize("../a/b:c") === "abc" && sanitize("  Reunião 1 ") === "Reunião 1");

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function askFolder() {
  while (true) {
    const input = prompt("Nome da pasta para salvar a gravação:", "Gravacoes");
    if (input === null) return "Gravacoes"; // cancelar não descarta a gravação
    const folder = sanitize(input);
    if (folder) return folder;
  }
}

// Prefere gravar em MP4 (Chrome recente); cai para WebM se não houver suporte.
// avc1.640033 = H.264 High Profile (melhor qualidade por bit que o Baseline padrão).
function pickMime() {
  const opts = [
    "video/mp4;codecs=avc1.640033,mp4a.40.2",
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm",
  ];
  return opts.find((m) => MediaRecorder.isTypeSupported(m)) || "video/webm";
}
const extOf = (mime) => (String(mime).includes("mp4") ? "mp4" : "webm");

// Bits por pixel por quadro de cada nível; o padrão do Chrome (~2,5 Mbps) borra texto e movimento.
const QUALITY = {
  alta: { bpp: 0.12, fps: 30 },
  maxima: { bpp: 0.2, fps: 60 },
};

// Opções do MediaRecorder com bitrate proporcional à resolução e fps reais do vídeo.
function recOptions(mime, quality, videoTrack, fallback = {}) {
  const q = QUALITY[quality] || QUALITY.alta;
  const s = videoTrack?.getSettings?.() || {};
  const w = s.width || fallback.width || 1920;
  const h = s.height || fallback.height || 1080;
  const fps = s.frameRate || q.fps;
  const video = Math.round(Math.min(Math.max(w * h * fps * q.bpp, 4e6), 50e6)); // entre 4 e 50 Mbps
  return { mimeType: mime, videoBitsPerSecond: video, audioBitsPerSecond: 192_000 };
}
console.assert(recOptions("x", "alta", null).videoBitsPerSecond === 7464960);
