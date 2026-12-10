const $ = (id) => document.getElementById(id);
let recorder, chunks, streams, mime;

async function start() {
  const quality = $("quality").value;
  const display = await navigator.mediaDevices.getDisplayMedia({
    // displaySurface "browser" abre o seletor na lista de abas, a única que tem áudio no macOS
    video: { displaySurface: "browser", frameRate: { ideal: QUALITY[quality].fps } },
    audio: { suppressLocalAudioPlayback: false },
    systemAudio: "include",
    selfBrowserSurface: "exclude",
    surfaceSwitching: "include",
  });
  streams = [display];
  const tracks = [...display.getVideoTracks()];
  const hasTabAudio = display.getAudioTracks().length > 0;
  const audioSources = hasTabAudio ? [display] : [];

  if ($("mic").checked) {
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    streams.push(mic);
    audioSources.push(mic);
  }

  // Mistura áudio da tela + microfone numa única trilha.
  if (audioSources.length) {
    const ctx = new AudioContext();
    await ctx.resume(); // criado depois de um await pode nascer "suspended" e gravar silêncio
    const dest = ctx.createMediaStreamDestination();
    audioSources.forEach((s) => ctx.createMediaStreamSource(s).connect(dest));
    tracks.push(...dest.stream.getAudioTracks());
  }

  chunks = [];
  mime = pickMime();
  recorder = new MediaRecorder(new MediaStream(tracks), recOptions(mime, quality, display.getVideoTracks()[0]));
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = save;
  recorder.start(1000);

  // Usuário clicou "Parar compartilhamento" na barra do Chrome.
  display.getVideoTracks()[0].onended = stop;

  $("preview").srcObject = display;
  $("start").disabled = true;
  $("stop").disabled = false;
  $("status").textContent = hasTabAudio
    ? "● Gravando (com áudio da tela)..."
    : "● Gravando SEM áudio da tela. Para pegar o som de um vídeo, pare, escolha a aba \"Guia do Chrome\" e ative \"Compartilhar áudio da guia\".";
}

function stop() {
  if (recorder?.state === "recording") recorder.stop();
  streams?.forEach((s) => s.getTracks().forEach((t) => t.stop()));
}

async function save() {
  const blob = new Blob(chunks, { type: mime });
  const folder = askFolder();
  const url = URL.createObjectURL(blob);
  try {
    await chrome.downloads.download({ url, filename: `${folder}/gravacao-${stamp()}.${extOf(mime)}`, saveAs: false });
    $("status").textContent = `Salvo em Downloads/${folder}/`;
  } catch (e) {
    $("status").textContent = "Erro ao salvar: " + e.message;
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);

  $("preview").srcObject = null;
  $("start").disabled = false;
  $("stop").disabled = true;
}

$("start").onclick = () => start().catch((e) => {
  stop();
  $("status").textContent = "Não foi possível iniciar: " + e.message;
});
$("stop").onclick = stop;
