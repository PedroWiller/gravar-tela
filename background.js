// Tokens de uso único: o saver.html fica acessível a qualquer site, então só salva
// quando quem pede tem um token que só o nosso script injetado consegue obter.
const tokens = new Set();

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === "token") {
    const t = crypto.randomUUID();
    tokens.add(t);
    reply(t);
  } else if (msg?.type === "consume") {
    reply(tokens.delete(msg.token));
  }
});
