// O popup fecha ao perder o foco, por isso a gravação de tela roda numa aba própria
// e a de vídeo roda dentro da página.
document.getElementById("screen").onclick = () => {
  chrome.tabs.create({ url: "recorder.html" });
  window.close();
};

document.getElementById("video").onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["util.js", "video.js"] });
    window.close();
  } catch (e) {
    document.getElementById("msg").textContent = "Não dá para gravar nesta página: " + e.message;
  }
};
