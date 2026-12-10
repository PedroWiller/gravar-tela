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
