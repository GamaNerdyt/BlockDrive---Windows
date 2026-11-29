const { contextBridge, ipcRenderer } = require("electron");

// Saída segura do jogo:
// - START + SELECT
// - tecla configurada + START
// O listener roda somente na janela do jogo, nunca no launcher.
let exitHotkey = "F12";
let previousButtons = [];
let pollTimer = null;
let lastComboAt = 0;
const POLL_MS = 100;
const COMBO_COOLDOWN_MS = 800;

function normalizeKey(key) {
  if (!key) return "";
  if (key === " ") return "Space";
  return String(key).toLowerCase();
}

function pressed(pad, index) {
  return Boolean(pad?.buttons?.[index]?.pressed);
}

function closeGame(reason) {
  const now = performance.now();
  if (now - lastComboAt < COMBO_COOLDOWN_MS) return;
  lastComboAt = now;
  ipcRenderer.send("game-exit-request", reason);
}

function pollGamepad() {
  if (!navigator.getGamepads) return;
  const pad = [...navigator.getGamepads()].find(Boolean);
  if (!pad) {
    previousButtons = [];
    return;
  }

  const start = pressed(pad, 9);
  const select = pressed(pad, 8);
  const startJustPressed = start && !previousButtons[9];

  // Combinação universal de console: SELECT + START.
  if (start && select) {
    closeGame("start+select");
  }

  // Tecla configurada + START.
  if (startJustPressed && window.__blockdriveExitHotkeyDown) {
    closeGame("hotkey+start");
  }

  previousButtons = pad.buttons.map(button => Boolean(button.pressed));
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(pollGamepad, POLL_MS);
  pollGamepad();
}

window.addEventListener("gamepadconnected", startPolling);
window.addEventListener("focus", startPolling);

window.addEventListener("keydown", event => {
  if (normalizeKey(event.key) === normalizeKey(exitHotkey)) {
    window.__blockdriveExitHotkeyDown = true;
  }
});

window.addEventListener("keyup", event => {
  if (normalizeKey(event.key) === normalizeKey(exitHotkey)) {
    window.__blockdriveExitHotkeyDown = false;
  }
});

window.addEventListener("blur", () => {
  window.__blockdriveExitHotkeyDown = false;
});

function showThermalStatus(status) {
  if (!status || status.state === "normal" || status.state === "unknown" || !document.body) return;
  let el = document.getElementById("blockdrive-thermal-warning");
  if (!el) { el = document.createElement("div"); el.id = "blockdrive-thermal-warning"; el.style.cssText = "position:fixed;top:14px;right:14px;z-index:2147483647;padding:9px 13px;border-radius:8px;background:rgba(20,20,20,.88);color:#fff;font:700 13px Arial,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.35);pointer-events:none"; document.body.appendChild(el); }
  el.textContent = `Temperatura ${Number(status.temperature).toFixed(1)} °C · FPS ${status.effectiveFps} (controle térmico)`;
  el.style.border = status.state === "critical" ? "1px solid #ff8a8a" : "1px solid #d6b86a";
}
ipcRenderer.on("thermal-status", (_event, status) => showThermalStatus(status));

contextBridge.exposeInMainWorld("blockdriveGame", {
  fullscreen: true,
  setExitHotkey: key => {
    exitHotkey = key || "F12";
  }
});

// O preload recebe a configuração pelo main process assim que a página carregar.
ipcRenderer.on("game-exit-hotkey", (_event, key) => {
  exitHotkey = key || "F12";
});

startPolling();
