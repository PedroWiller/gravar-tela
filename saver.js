// Recebe o vídeo gravado na página e salva com chrome.downloads (que o script da página não pode usar).
addEventListener("message", async (e) => {
  const port = e.ports[0];
  if (!port) return;
  const { token, blob, folder } = e.data || {};
  if (!(blob instanceof Blob) || !(await chrome.runtime.sendMessage({ type: "consume", token }))) {
    return port.postMessage({ error: "pedido não autorizado" });
  }

  const dir = sanitize(folder) || "Gravacoes";
  const url = URL.createObjectURL(blob);
  try {
    const id = await chrome.downloads.download({ url, filename: `${dir}/video-${stamp()}.${extOf(blob.type)}`, saveAs: false });
    // Este iframe é removido depois da resposta: só responde quando o download terminou.
    const state = await new Promise((resolve) => {
      chrome.downloads.onChanged.addListener(function on(d) {
        if (d.id === id && d.state && d.state.current !== "in_progress") {
          chrome.downloads.onChanged.removeListener(on);
          resolve(d.state.current);
        }
      });
    });
    port.postMessage(state === "complete" ? { ok: true, folder: dir } : { error: "download interrompido" });
  } catch (err) {
    port.postMessage({ error: err.message });
  } finally {
    URL.revokeObjectURL(url);
  }
});
