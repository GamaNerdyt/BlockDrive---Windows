let games = [];
let selected = 0;
let lastAxisMove = 0;
let previousButtons = [];
let menuActive = true;
let settingsOpen = false;
let manageGamesOpen = false;
let managedGames = [];
let managedGameSelected = 0;
let deletingManagedGame = false;
let filesOpen = false;
let filesMode = "browse";
let filesResolver = null;
let filesRoots = { drives: [], places: [] };
let filesEntries = [];
let filesSelected = 0;
let filesCurrentPath = null;
let filesParentPath = null;
let filesLoading = false;
let appDialogState = null;
let dockFocusIndex = -1;

// O menu não usa requestAnimationFrame em loop. Isso evita manter o Electron
// trabalhando a ~60 FPS quando o usuário está parado.
let gamepadTimer = null;
let gamepadConnected = false;
let lastControllerLabel = "";
let settingsFocusIndex = 0;
let resumeGuardUntil = 0;
let requireNeutralAfterResume = false;

// Um único AudioContext é reutilizado. Quando não há música nem efeito tocando,
// ele é suspenso para não manter processamento de áudio desnecessário.
let audioCtx = null;
let musicTimer = null;
let musicStep = 0;
let audioSuspendTimer = null;

const GAMEPAD_POLL_MS = 100;
const AXIS_REPEAT_MS = 180;

const grid = document.getElementById("gameGrid");
const empty = document.getElementById("empty");
const count = document.getElementById("gameCount");
const status = document.getElementById("controllerStatus");
const overlay = document.getElementById("settingsOverlay");

const settings = {
  music: localStorage.getItem("music") !== "off",
  sfx: localStorage.getItem("sfx") !== "off",
  volume: Number(localStorage.getItem("volume") ?? 55),
  fullscreen: localStorage.getItem("fullscreen") !== "off",
  autostart: localStorage.getItem("autostart") !== "off",
  gameFps: Number(localStorage.getItem("gameFps") || 30),
  thermalControl: localStorage.getItem("thermalControl") !== "off"
};

let exitHotkey = "F12";

// Evita valores inválidos no localStorage.
settings.volume = Math.max(0, Math.min(100, Number.isFinite(settings.volume) ? settings.volume : 55));
settings.gameFps = [30, 45, 60].includes(settings.gameFps) ? settings.gameFps : 30;

document.getElementById("musicToggle").checked = settings.music;
document.getElementById("sfxToggle").checked = settings.sfx;
document.getElementById("volumeSlider").value = settings.volume;
document.getElementById("fullscreenToggle").checked = settings.fullscreen;
document.getElementById("autostartToggle").checked = settings.autostart;
document.getElementById("thermalControlToggle").checked = settings.thermalControl;
document.getElementById("gameFpsSelect").value = String(settings.gameFps);

function saveSettings() {
  localStorage.setItem("music", settings.music ? "on" : "off");
  localStorage.setItem("sfx", settings.sfx ? "on" : "off");
  localStorage.setItem("volume", String(settings.volume));
  localStorage.setItem("fullscreen", settings.fullscreen ? "on" : "off");
  localStorage.setItem("autostart", settings.autostart ? "on" : "off");
  localStorage.setItem("gameFps", String(settings.gameFps));
  localStorage.setItem("thermalControl", settings.thermalControl ? "on" : "off");
}

function formatHotkey(key) {
  if (!key) return "F12";
  if (key === " ") return "SPACE";
  if (key.length === 1) return key.toUpperCase();
  return key.toUpperCase();
}

function setHotkeyDisplay() {
  const input = document.getElementById("exitHotkey");
  if (input) input.value = formatHotkey(exitHotkey);
}

function normalizeHotkey(event) {
  return event.key || event.code || "F12";
}

function getAudioContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!audioCtx) audioCtx = new AudioCtx();
  return audioCtx;
}

function scheduleAudioSuspend() {
  if (audioSuspendTimer) clearTimeout(audioSuspendTimer);
  audioSuspendTimer = setTimeout(() => {
    audioSuspendTimer = null;
    if (!settings.music && audioCtx && audioCtx.state === "running") {
      audioCtx.suspend().catch(() => {});
    }
  }, 600);
}

function startProceduralMusic() {
  if (!settings.music || !menuActive || settingsOpen || musicTimer) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  if (audioSuspendTimer) {
    clearTimeout(audioSuspendTimer);
    audioSuspendTimer = null;
  }
  ctx.resume().catch(() => {});

  const notes = [261.63, 329.63, 392.00, 523.25, 392.00, 329.63, 293.66, 349.23];

  const tick = () => {
    if (!settings.music || !menuActive || settingsOpen) {
      stopProceduralMusic();
      return;
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = notes[musicStep % notes.length];

    const now = ctx.currentTime;
    const level = Math.max(0.0002, (settings.volume / 100) * 0.018);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(level, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
    musicStep++;
  };

  tick();
  musicTimer = setInterval(tick, 450);
}

function stopProceduralMusic() {
  if (musicTimer) {
    clearInterval(musicTimer);
    musicTimer = null;
  }
  if (!settings.music) scheduleAudioSuspend();
}

function playSfx(type) {
  if (!settings.sfx) return;

  const ctx = getAudioContext();
  if (!ctx) return;
  if (audioSuspendTimer) {
    clearTimeout(audioSuspendTimer);
    audioSuspendTimer = null;
  }

  ctx.resume().catch(() => {});

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);

  const now = ctx.currentTime;
  const freq = type === "confirm" ? 620 : type === "back" ? 180 : 420;
  const level = Math.min(settings.volume / 100, 0.8) * 0.055;

  osc.frequency.setValueAtTime(freq, now);
  osc.frequency.exponentialRampToValueAtTime(freq * 1.25, now + 0.07);
  gain.gain.setValueAtTime(Math.max(level, 0.0001), now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
  osc.start(now);
  osc.stop(now + 0.11);

  scheduleAudioSuspend();
}

function fileUrl(p) {
  if (!p) return "";
  const normalized = String(p).replace(/\\/g, "/");

  // Windows drive path: file:///C:/Users/... (encode spaces and Unicode per segment).
  if (/^[A-Za-z]:\//.test(normalized)) {
    return "file:///" + normalized.split("/").map((part, index) => index === 0 ? part : encodeURIComponent(part)).join("/");
  }

  // UNC path: \\server\share\file -> file://server/share/file
  if (normalized.startsWith("//")) {
    const parts = normalized.slice(2).split("/");
    const host = parts.shift();
    return "file://" + host + "/" + parts.map(encodeURIComponent).join("/");
  }

  // POSIX path.
  return "file://" + normalized.split("/").map(encodeURIComponent).join("/");
}


function showAppDialog({ title = "BLOCKDRIVE", message = "", detail = "", buttons = [] } = {}) {
  const overlayElement = document.getElementById("appDialogOverlay");
  const actions = document.getElementById("appDialogActions");
  document.getElementById("appDialogTitle").textContent = title;
  document.getElementById("appDialogMessage").textContent = message;
  document.getElementById("appDialogDetail").textContent = detail;
  actions.innerHTML = "";
  const choices = buttons.length ? buttons : [{ label: "OK", value: "ok", style: "primary" }];

  return new Promise(resolve => {
    appDialogState = { resolve, choices, selected: Math.max(0, choices.findIndex(choice => choice.style === "primary")) };
    choices.forEach((choice, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `app-dialog-action ${choice.style || ""}`;
      button.textContent = choice.label;
      button.addEventListener("click", () => closeAppDialog(choice.value));
      actions.appendChild(button);
    });
    overlayElement.classList.remove("hidden");
    renderAppDialogFocus();
  });
}

function renderAppDialogFocus() {
  if (!appDialogState) return;
  const buttons = [...document.querySelectorAll("#appDialogActions .app-dialog-action")];
  buttons.forEach((button, index) => {
    button.classList.toggle("selected", index === appDialogState.selected);
    if (index === appDialogState.selected) {
      try { button.focus({ preventScroll: true }); } catch { button.focus(); }
    }
  });
}

function moveAppDialogFocus(delta) {
  if (!appDialogState) return;
  const count = appDialogState.choices.length;
  appDialogState.selected = (appDialogState.selected + delta + count) % count;
  renderAppDialogFocus();
  playSfx("move");
}

function closeAppDialog(value = "cancel") {
  if (!appDialogState) return;
  const current = appDialogState;
  appDialogState = null;
  document.getElementById("appDialogOverlay").classList.add("hidden");
  current.resolve(value);
}

function formatFileSize(bytes) {
  if (!Number.isFinite(Number(bytes))) return "";
  const value = Number(bytes);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function closeFiles(result = null) {
  if (!filesOpen) return;
  filesOpen = false;
  document.getElementById("filesOverlay").classList.add("hidden");
  const resolve = filesResolver;
  filesResolver = null;
  filesEntries = [];
  filesSelected = 0;
  filesCurrentPath = null;
  filesParentPath = null;
  if (resolve) resolve(result);
  if (menuActive && settings.music && !settingsOpen) startProceduralMusic();
}

function renderFileDetails(entry) {
  const panel = document.getElementById("filesDetails");
  panel.innerHTML = "";
  const icon = document.createElement("div");
  icon.className = "files-detail-icon";
  icon.textContent = !entry ? "▤" : entry.type === "directory" ? "📁" : "📄";
  panel.appendChild(icon);

  const name = document.createElement("div");
  name.className = "files-detail-name";
  name.textContent = entry ? entry.name : "Selecione um item";
  panel.appendChild(name);

  const info = document.createElement("div");
  info.className = "files-detail-text";
  if (!entry) {
    info.textContent = "Navegue pelas pastas e unidades com o joystick. Unidades locais, removíveis e CD/DVD são exibidas quando disponíveis.";
  } else if (entry.type === "directory") {
    info.textContent = `${entry.kind || "Pasta"}\n\nPressione A para abrir.`;
  } else {
    const parts = [entry.extension || "Arquivo", formatFileSize(entry.size)];
    if (entry.modified) parts.push(new Date(entry.modified).toLocaleString("pt-BR"));
    info.textContent = parts.filter(Boolean).join("\n");
    if (/\.(png|jpe?g|webp|gif)$/i.test(entry.name)) {
      const preview = document.createElement("img");
      preview.className = "files-detail-preview";
      preview.src = fileUrl(entry.path);
      preview.alt = entry.name;
      preview.onerror = () => preview.remove();
      panel.appendChild(preview);
    }
    const pathText = document.createElement("div");
    pathText.className = "files-detail-text";
    pathText.textContent = entry.path;
    panel.appendChild(pathText);
  }
  panel.appendChild(info);
}

function renderFiles() {
  const places = document.getElementById("filesPlaces");
  const drives = document.getElementById("filesDrives");
  const list = document.getElementById("filesEntries");
  const emptyState = document.getElementById("filesEmpty");
  const errorState = document.getElementById("filesError");
  places.innerHTML = "";
  drives.innerHTML = "";
  list.innerHTML = "";
  errorState.classList.add("hidden");

  for (const place of filesRoots.places || []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "files-place-btn";
    button.textContent = `▸ ${place.name}`;
    button.addEventListener("click", () => loadFilesDirectory(place.path));
    places.appendChild(button);
  }
  for (const drive of filesRoots.drives || []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "files-drive-btn";
    button.textContent = `${drive.driveType === 5 ? "▣" : drive.driveType === 2 ? "▤" : "◫"} ${drive.path}`;
    button.title = drive.name;
    button.addEventListener("click", () => loadFilesDirectory(drive.path));
    drives.appendChild(button);
  }

  document.getElementById("filesPath").textContent = filesCurrentPath || "Este PC · unidades locais e removíveis";
  document.getElementById("filesListTitle").textContent = filesCurrentPath ? "CONTEÚDO DA PASTA" : "LOCAIS E UNIDADES";
  document.getElementById("filesUpBtn").disabled = !filesCurrentPath || filesLoading;
  document.getElementById("filesRootsBtn").disabled = filesLoading;
  document.getElementById("filesRefreshBtn").disabled = filesLoading;
  document.getElementById("filesModeLabel").textContent = filesMode === "select-html"
    ? "SELECIONE UM JOGO HTML" : filesMode === "select-image" ? "SELECIONE UMA IMAGEM" : "MODO EXPLORADOR";
  document.getElementById("filesChooseBtn").classList.toggle("hidden", filesMode === "browse");

  filesEntries.forEach((entry, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "file-entry" + (index === filesSelected ? " selected controller-focused" : "");
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", index === filesSelected ? "true" : "false");
    const icon = document.createElement("span");
    icon.className = "file-entry-icon";
    icon.textContent = entry.type === "directory" ? (entry.kind === "CD / DVD" ? "▣" : "📁") : "📄";
    const name = document.createElement("span");
    name.className = "file-entry-name";
    name.textContent = entry.name;
    const meta = document.createElement("span");
    meta.className = "file-entry-meta";
    meta.textContent = entry.type === "directory" ? (entry.kind || "PASTA") : formatFileSize(entry.size);
    button.append(icon, name, meta);
    button.addEventListener("click", () => {
      filesSelected = index;
      updateFilesSelection();
    });
    button.addEventListener("dblclick", () => {
      filesSelected = index;
      activateFileSelection();
    });
    list.appendChild(button);
  });

  emptyState.classList.toggle("hidden", filesEntries.length > 0 || filesLoading);
  if (filesLoading) emptyState.classList.remove("hidden"), emptyState.textContent = "LENDO PASTA...";
  else if (!filesEntries.length) emptyState.textContent = "Esta pasta está vazia ou não contém itens compatíveis.";

  const selectedEntry = filesEntries[filesSelected];
  renderFileDetails(selectedEntry || null);
  document.getElementById("filesChooseBtn").disabled = !(selectedEntry && selectedEntry.type === "file");
}

function updateFilesSelection() {
  const rows = [...document.querySelectorAll(".file-entry")];
  rows.forEach((row, index) => {
    row.classList.toggle("selected", index === filesSelected);
    row.classList.toggle("controller-focused", index === filesSelected);
    row.setAttribute("aria-selected", index === filesSelected ? "true" : "false");
  });
  const current = rows[filesSelected];
  current?.scrollIntoView({ block: "nearest" });
  renderFileDetails(filesEntries[filesSelected] || null);
  document.getElementById("filesChooseBtn").disabled = !(filesEntries[filesSelected] && filesEntries[filesSelected].type === "file");
}

function moveFileSelection(delta) {
  if (!filesEntries.length) return;
  const next = Math.max(0, Math.min(filesEntries.length - 1, filesSelected + delta));
  if (next !== filesSelected) {
    filesSelected = next;
    updateFilesSelection();
    playSfx("move");
  }
}

async function loadFilesDirectory(targetPath) {
  if (!filesOpen || filesLoading) return;
  filesLoading = true;
  filesEntries = [];
  renderFiles();
  try {
    if (!targetPath) filesRoots = await window.blockdrive.getFileRoots();
    const result = await window.blockdrive.listFiles(targetPath, filesMode);
    if (!result || !result.success) {
      filesCurrentPath = targetPath || null;
      filesParentPath = targetPath ? null : null;
      filesEntries = [];
      renderFiles();
      const error = document.getElementById("filesError");
      error.textContent = result?.error || "Não foi possível ler esta localização.";
      error.classList.remove("hidden");
      return;
    }
    filesCurrentPath = result.currentPath;
    filesParentPath = result.parentPath;
    filesEntries = Array.isArray(result.entries) ? result.entries : [];
    filesSelected = 0;
    renderFiles();
  } catch (error) {
    console.error("Falha no explorador interno:", error);
    filesEntries = [];
    renderFiles();
    const message = document.getElementById("filesError");
    message.textContent = error.message || "Falha ao listar a pasta.";
    message.classList.remove("hidden");
  } finally {
    filesLoading = false;
    const emptyState = document.getElementById("filesEmpty");
    const errorState = document.getElementById("filesError");
    if (!filesEntries.length && errorState.classList.contains("hidden")) {
      emptyState.textContent = "Esta pasta está vazia ou não contém itens compatíveis.";
      emptyState.classList.remove("hidden");
    } else {
      emptyState.classList.add("hidden");
    }
    document.getElementById("filesUpBtn").disabled = !filesCurrentPath;
    document.getElementById("filesRefreshBtn").disabled = false;
  }
}

function openFiles(mode = "browse") {
  if (filesOpen) return Promise.resolve(null);
  filesOpen = true;
  filesMode = mode;
  filesCurrentPath = null;
  filesParentPath = null;
  filesEntries = [];
  filesSelected = 0;
  stopProceduralMusic();
  document.getElementById("filesOverlay").classList.remove("hidden");
  const resultPromise = new Promise(resolve => { filesResolver = resolve; });
  (async () => {
    try {
      await loadFilesDirectory(null);
      if (mode === "browse") document.getElementById("filesChooseBtn").classList.add("hidden");
    } catch (error) {
      console.error("Não foi possível carregar as unidades:", error);
      const errorElement = document.getElementById("filesError");
      errorElement.textContent = error.message || "Não foi possível carregar as unidades.";
      errorElement.classList.remove("hidden");
    }
  })();
  return resultPromise;
}

async function activateFileSelection() {
  if (!filesOpen || filesLoading) return;
  const entry = filesEntries[filesSelected];
  if (!entry) return;
  if (entry.type === "directory") {
    await loadFilesDirectory(entry.path);
    playSfx("confirm");
    return;
  }
  if (filesMode !== "browse") {
    playSfx("confirm");
    closeFiles(entry.path);
  } else {
    renderFileDetails(entry);
    playSfx("confirm");
  }
}

async function goFilesParent() {
  if (!filesOpen || filesLoading) return;
  if (filesParentPath) await loadFilesDirectory(filesParentPath);
  else if (filesCurrentPath) await loadFilesDirectory(null);
  else closeFiles(null);
}

async function loadGames() {
  try {
    const result = await window.blockdrive.getGames();
    games = Array.isArray(result) ? result : [];
    if (selected >= games.length) selected = Math.max(0, games.length - 1);
    render();
  } catch (err) {
    console.error("Erro ao carregar jogos:", err);
    games = [];
    render();
  }
}

function render() {
  grid.innerHTML = "";
  count.textContent = `${games.length} JOGO${games.length === 1 ? "" : "S"}`;

  if (!games.length) {
    grid.style.display = "none";
    empty.style.display = "block";
    return;
  }
  grid.style.display = "flex";
  empty.style.display = "none";

  const fragment = document.createDocumentFragment();

  games.forEach((game, index) => {
    const card = document.createElement("article");
    card.className = "game-card" + (index === selected ? " selected" : "");
    card.tabIndex = 0;

    const cover = document.createElement("div");
    cover.className = "cover";

    if (game.cover) {
      const image = document.createElement("img");
      image.loading = "lazy";
      image.decoding = "async";
      image.alt = game.name;
      image.src = fileUrl(game.cover);
      image.onerror = () => {
        if (game.icon && image.src !== fileUrl(game.icon)) {
          image.src = fileUrl(game.icon);
          image.classList.add("icon-fallback");
        } else {
          image.remove();
          cover.textContent = "S";
        }
      };
      cover.appendChild(image);
    } else if (game.icon) {
      const image = document.createElement("img");
      image.loading = "lazy";
      image.decoding = "async";
      image.alt = game.name;
      image.src = fileUrl(game.icon);
      image.className = "icon-fallback";
      image.onerror = () => { image.remove(); cover.textContent = "S"; };
      cover.appendChild(image);
    } else {
      cover.textContent = "S";
    }

    const bottom = document.createElement("div");
    bottom.className = "card-bottom";

    const title = document.createElement("div");
    title.className = "game-title";
    title.textContent = game.name;

    const meta = document.createElement("div");
    meta.className = "game-meta";
    meta.textContent = [game.author, game.version].filter(Boolean).join(" · ") || "HTML5 / TurboWarp";

    const fav = document.createElement("div");
    fav.className = "favorite";
    fav.textContent = game.favorite ? "★" : "";

    bottom.append(title, meta);
    card.append(cover, bottom, fav);

    card.addEventListener("click", () => {
      selected = index;
      updateSelection();
      launchSelected();
    });

    fragment.appendChild(card);
  });

  grid.appendChild(fragment);
  requestAnimationFrame(updateSelection);
}

function updateSelection() {
  document.querySelectorAll(".game-card").forEach((card, i) =>
    card.classList.toggle("selected", i === selected)
  );

  const current = document.querySelector(".game-card.selected");
  current?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
}

function move(delta) {
  if (!menuActive || settingsOpen || !games.length) return;
  const next = Math.max(0, Math.min(games.length - 1, selected + delta));
  if (next !== selected) {
    selected = next;
    updateSelection();
    playSfx("move");
  }
}

function left() { move(-1); }
function right() { move(1); }

async function launchSelected() {
  if (!menuActive || settingsOpen || !games[selected]) return;

  menuActive = false;
  stopGamepadPolling();
  stopProceduralMusic();
  playSfx("confirm");

  const appShell = document.getElementById("app");
  const transition = document.getElementById("menuTransition");
  appShell.classList.remove("menu-enter");
  appShell.classList.add("menu-exit");
  transition.classList.remove("hidden");
  requestAnimationFrame(() => transition.classList.add("visible"));

  try {
    // Dá tempo para a transição visual terminar antes de esconder o launcher.
    await new Promise(resolve => setTimeout(resolve, 260));
    await window.blockdrive.setExitHotkey(exitHotkey);
    await window.blockdrive.launchGame(games[selected].path);
  } catch (err) {
    console.error("Erro ao abrir jogo:", err);
    transition.classList.remove("visible");
    transition.classList.add("hidden");
    appShell.classList.remove("menu-exit");
    appShell.classList.add("menu-enter");
    menuActive = true;
    resumeGamepadPolling();
    if (settings.music) startProceduralMusic();
  }
}

function toggleSettings(force) {
  settingsOpen = typeof force === "boolean" ? force : !settingsOpen;
  if (!settingsOpen && manageGamesOpen) {
    manageGamesOpen = false;
    document.getElementById("manageGamesOverlay").classList.add("hidden");
  }
  overlay.classList.toggle("hidden", !settingsOpen);

  if (settingsOpen) {
    manageGamesOpen = false;
    document.getElementById("manageGamesOverlay").classList.add("hidden");
    stopProceduralMusic();
    playSfx("confirm");
    settingsFocusIndex = 0;
    setTimeout(() => focusSettingsControl(settingsFocusIndex), 0);
  } else if (menuActive && settings.music) {
    startProceduralMusic();
  }
}

function toggleFavorite() {
  if (!games[selected] || settingsOpen) return;
  games[selected].favorite = !games[selected].favorite;
  render();
  playSfx("confirm");
}

async function refresh() {
  if (!menuActive) return;
  playSfx("confirm");

  const buttons = document.querySelectorAll("button");
  buttons.forEach(b => b.disabled = true);

  try {
    const result = await window.blockdrive.refreshGames();
    games = Array.isArray(result) ? result : [];
    selected = Math.min(selected, Math.max(0, games.length - 1));
    render();
  } catch (err) {
    console.error("Erro ao atualizar jogos:", err);
  } finally {
    buttons.forEach(b => b.disabled = false);
  }
}

function updateControllerStatus(label) {
  if (label === lastControllerLabel) return;
  lastControllerLabel = label;
  status.textContent = label;
}

function getSettingsControls() {
  return [
    document.getElementById("musicToggle"),
    document.getElementById("sfxToggle"),
    document.getElementById("volumeSlider"),
    document.getElementById("gameFpsSelect"),
    document.getElementById("thermalControlToggle"),
    document.getElementById("fullscreenToggle"),
    document.getElementById("autostartToggle"),
    document.getElementById("exitHotkey"),
    document.getElementById("prepareGameSettingsBtn"),
    document.getElementById("manageGamesBtn"),
    document.getElementById("quitBtn"),
    document.getElementById("restartBtn"),
    document.getElementById("shutdownBtn")
  ].filter(Boolean);
}

function focusSettingsControl(index) {
  const controls = getSettingsControls();
  if (!controls.length) return;
  settingsFocusIndex = Math.max(0, Math.min(controls.length - 1, index));
  controls.forEach((control, i) => {
    control.classList.toggle("controller-focused", i === settingsFocusIndex);
    if (i === settingsFocusIndex) {
      try { control.focus({ preventScroll: true }); } catch { control.focus(); }
    }
  });
}

function moveSettingsFocus(delta) {
  const controls = getSettingsControls();
  if (!controls.length) return;
  focusSettingsControl((settingsFocusIndex + delta + controls.length) % controls.length);
  playSfx("move");
}

function renderManagedGames() {
  const list = document.getElementById("managedGamesList");
  const emptyState = document.getElementById("managedGamesEmpty");
  const deleteButton = document.getElementById("deleteSelectedGameBtn");
  if (!list || !emptyState || !deleteButton) return;

  list.innerHTML = "";
  if (!managedGames.length) {
    emptyState.classList.remove("hidden");
    deleteButton.disabled = true;
    return;
  }

  emptyState.classList.add("hidden");
  managedGames.forEach((game, index) => {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "manager-game-option" + (index === managedGameSelected ? " selected" : "");
    option.textContent = game.version ? `${game.name} · ${game.version}` : game.name;
    option.addEventListener("click", () => {
      managedGameSelected = index;
      renderManagedGames();
    });
    list.appendChild(option);
  });

  managedGameSelected = Math.max(0, Math.min(managedGameSelected, managedGames.length - 1));
  deleteButton.disabled = !managedGames[managedGameSelected] || deletingManagedGame;
}

async function refreshManagedGames() {
  try {
    const result = await window.blockdrive.getManagedGames();
    managedGames = Array.isArray(result) ? result : [];
    managedGameSelected = Math.max(0, Math.min(managedGameSelected, managedGames.length - 1));
    renderManagedGames();
  } catch (err) {
    console.error("Erro ao carregar jogos gerenciados:", err);
    managedGames = [];
    renderManagedGames();
  }
}

async function openManageGames() {
  if (!settingsOpen || !menuActive || manageGamesOpen) return;
  manageGamesOpen = true;
  document.getElementById("settingsOverlay").classList.add("hidden");
  document.getElementById("manageGamesOverlay").classList.remove("hidden");
  await refreshManagedGames();
  if (manageGamesOpen) setTimeout(() => document.getElementById("closeManageGames")?.focus(), 0);
}

function closeManageGames() {
  if (!manageGamesOpen) return;
  manageGamesOpen = false;
  document.getElementById("manageGamesOverlay").classList.add("hidden");
  document.getElementById("settingsOverlay").classList.remove("hidden");
  const controls = getSettingsControls();
  const index = controls.findIndex(control => control.id === "manageGamesBtn");
  if (index >= 0) focusSettingsControl(index);
}

function moveManagedGameSelection(delta) {
  if (!managedGames.length) return;
  const next = Math.max(0, Math.min(managedGames.length - 1, managedGameSelected + delta));
  if (next !== managedGameSelected) {
    managedGameSelected = next;
    renderManagedGames();
    playSfx("move");
  }
}

async function deleteSelectedManagedGame() {
  const game = managedGames[managedGameSelected];
  if (!game || deletingManagedGame) return;

  const first = await showAppDialog({
    title: "REMOVER JOGO",
    message: `Deseja remover “${game.name}” da biblioteca BlockDrive?`,
    detail: "O jogo e os arquivos auxiliares da pasta principal serão apagados.",
    buttons: [
      { label: "CONTINUAR", value: "continue", style: "primary" },
      { label: "CANCELAR", value: "cancel" }
    ]
  });
  if (first !== "continue") return;

  const second = await showAppDialog({
    title: "EXCLUSÃO PERMANENTE",
    message: `Apagar definitivamente “${game.name}”?`,
    detail: `Esta ação não pode ser desfeita.\n\n${game.folder}`,
    buttons: [
      { label: "EXCLUIR DEFINITIVAMENTE", value: "delete", style: "danger" },
      { label: "MANTER JOGO", value: "cancel" }
    ]
  });
  if (second !== "delete") return;

  deletingManagedGame = true;
  const button = document.getElementById("deleteSelectedGameBtn");
  if (button) button.disabled = true;
  try {
    const result = await window.blockdrive.removeManagedGame(game.path);
    if (result?.success) {
      playSfx("confirm");
      await loadGames();
      await refreshManagedGames();
      await showAppDialog({ title: "JOGO REMOVIDO", message: `${game.name} foi removido da biblioteca.`, buttons: [{ label: "OK", value: "ok", style: "primary" }] });
    } else {
      await showAppDialog({ title: "NÃO FOI POSSÍVEL REMOVER", message: "O BlockDrive não conseguiu remover este jogo.", detail: result?.error || result?.reason || "Verifique se o arquivo está em uso.", buttons: [{ label: "OK", value: "ok", style: "primary" }] });
    }
  } catch (err) {
    console.error("Erro ao remover jogo:", err);
    await showAppDialog({ title: "ERRO AO REMOVER", message: err.message || "Falha desconhecida.", buttons: [{ label: "OK", value: "ok", style: "primary" }] });
  } finally {
    deletingManagedGame = false;
    renderManagedGames();
  }
}


async function confirmSystemAction(action) {
  const labels = {
    quit: { title: "SAIR DO BLOCKDRIVE", message: "Deseja fechar o BlockDrive?", detail: "O launcher será encerrado." },
    reboot: { title: "REINICIAR COMPUTADOR", message: "Deseja reiniciar o Windows?", detail: "Os aplicativos abertos serão encerrados pelo sistema." },
    shutdown: { title: "DESLIGAR COMPUTADOR", message: "Deseja desligar o Windows?", detail: "Salve seu trabalho antes de continuar." }
  };
  const item = labels[action] || labels.quit;
  const first = await showAppDialog({
    ...item,
    buttons: [
      { label: "CONTINUAR", value: "continue", style: action === "quit" ? "primary" : "danger" },
      { label: "CANCELAR", value: "cancel" }
    ]
  });
  if (first !== "continue") return;

  const second = await showAppDialog({
    title: "SEGUNDA CONFIRMAÇÃO",
    message: action === "quit" ? "Confirmar saída do BlockDrive?" : action === "reboot" ? "Confirmar reinicialização do computador?" : "Confirmar desligamento do computador?",
    detail: "Esta é a última confirmação antes de executar a ação.",
    buttons: [
      { label: "SIM, CONFIRMAR", value: "confirm", style: "danger" },
      { label: "VOLTAR", value: "cancel" }
    ]
  });
  if (second !== "confirm") return;

  const result = action === "quit" ? await window.blockdrive.quit()
    : action === "reboot" ? await window.blockdrive.restartSystem()
      : await window.blockdrive.shutdownSystem();
  if (result && result.success === false) {
    await showAppDialog({ title: "AÇÃO NÃO EXECUTADA", message: "O Windows não aceitou a solicitação.", detail: result.error || "Verifique as permissões do usuário.", buttons: [{ label: "OK", value: "ok", style: "primary" }] });
  }
}

const dockButtons = [
  document.getElementById("shutdownMainBtn"),
  document.getElementById("filesMainBtn"),
  document.getElementById("settingsBtn"),
  document.getElementById("prepareGameBtn")
];

function setDockFocus(index) {
  dockFocusIndex = index;
  dockButtons.forEach((button, i) => button?.classList.toggle("controller-focused", i === dockFocusIndex));
}

function moveDockFocus(delta) {
  const next = Math.max(0, Math.min(dockButtons.length - 1, dockFocusIndex + delta));
  if (next !== dockFocusIndex) {
    setDockFocus(next);
    playSfx("move");
  }
}

function getPadButtonIndex(pad, button) {
  // A Gamepad API só garante os índices 8/9 quando mapping="standard".
  // Controles não padronizados (frequentemente DirectInput) costumam usar 6/7.
  const standard = pad.mapping === "standard";
  if (button === "start") return standard ? 9 : (pad.buttons.length >= 8 ? 7 : null);
  if (button === "select") return standard ? 8 : (pad.buttons.length >= 8 ? 6 : null);
  return null;
}

function activateSettingsControl() {
  const controls = getSettingsControls();
  const control = controls[settingsFocusIndex];
  if (!control) return;
  if (control.id === "exitHotkey") {
    control.focus();
    return;
  }
  control.click();
  playSfx("confirm");
}

function adjustSettingsControl(delta) {
  const controls = getSettingsControls();
  const control = controls[settingsFocusIndex];
  if (!control) return false;

  if (control.type === "range") {
    const step = Number(control.step) || 1;
    const min = Number(control.min || 0);
    const max = Number(control.max || 100);
    const next = Math.max(min, Math.min(max, Number(control.value) + delta * step));
    if (next !== Number(control.value)) {
      control.value = String(next);
      control.dispatchEvent(new Event("input", { bubbles: true }));
      playSfx("move");
    }
    return true;
  }

  if (control.tagName === "SELECT") {
    const next = Math.max(0, Math.min(control.options.length - 1, control.selectedIndex + delta));
    if (next !== control.selectedIndex) {
      control.selectedIndex = next;
      control.dispatchEvent(new Event("change", { bubbles: true }));
      playSfx("move");
    }
    return true;
  }

  return false;
}

function processGamepad() {
  if (!menuActive) return;

  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const pad = [...pads].find(Boolean);

  if (!pad) {
    gamepadConnected = false;
    previousButtons = [];
    updateControllerStatus("CONTROLE: NÃO CONECTADO");
    return;
  }

  gamepadConnected = true;
  updateControllerStatus("CONTROLE: " + pad.id.substring(0, 30));

  const now = performance.now();
  const buttonStates = pad.buttons.map(button => Boolean(button.pressed));
  const pressed = i => i !== null && i !== undefined && Boolean(buttonStates[i]);
  const justPressed = i => i !== null && i !== undefined && pressed(i) && !previousButtons[i];
  const startButton = getPadButtonIndex(pad, "start");
  const selectButton = getPadButtonIndex(pad, "select");

  if (appDialogState) {
    if (justPressed(14) || justPressed(15) || pressed(14) || pressed(15) || (pad.axes[0] ?? 0) < -0.5 || (pad.axes[0] ?? 0) > 0.5) {
      if (now - lastAxisMove > AXIS_REPEAT_MS) {
        moveAppDialogFocus((pressed(14) || (pad.axes[0] ?? 0) < -0.5) ? -1 : 1);
        lastAxisMove = now;
      }
    }
    if (justPressed(0)) closeAppDialog(appDialogState.choices[appDialogState.selected]?.value);
    if (justPressed(1) || justPressed(selectButton)) closeAppDialog("cancel");
    previousButtons = buttonStates;
    return;
  }

  if (filesOpen) {
    if (now - lastAxisMove > AXIS_REPEAT_MS) {
      if (pressed(12) || (pad.axes[1] ?? 0) < -0.5) { moveFileSelection(-1); lastAxisMove = now; }
      else if (pressed(13) || (pad.axes[1] ?? 0) > 0.5) { moveFileSelection(1); lastAxisMove = now; }
      else if (pressed(14) || (pad.axes[0] ?? 0) < -0.5) { goFilesParent(); lastAxisMove = now; }
      else if (pressed(15) || (pad.axes[0] ?? 0) > 0.5) { activateFileSelection(); lastAxisMove = now; }
    }
    if (justPressed(0)) activateFileSelection(); // A abre a pasta ou seleciona o arquivo
    if (justPressed(1)) goFilesParent(); // B volta um nível
    if (justPressed(2)) loadFilesDirectory(null); // X mostra as unidades
    if (justPressed(3)) loadFilesDirectory(filesCurrentPath); // Y atualiza a pasta
    if (justPressed(selectButton)) {
      if (filesCurrentPath) loadFilesDirectory(null);
      else closeFiles(null);
    }
    previousButtons = buttonStates;
    return;
  }

  // Após fechar um jogo, ignora todos os comandos até que o controle esteja
  // neutro. Isso impede que START do atalho START+SELECT abra configurações.
  if (now < resumeGuardUntil || (requireNeutralAfterResume && buttonStates.some(Boolean))) {
    previousButtons = buttonStates;
    return;
  }
  requireNeutralAfterResume = false;

  if (settingsOpen && manageGamesOpen) {
    if (now - lastAxisMove > AXIS_REPEAT_MS) {
      if (pressed(12) || (pad.axes[1] ?? 0) < -0.5 || pressed(14) || (pad.axes[0] ?? 0) < -0.5) {
        moveManagedGameSelection(-1);
        lastAxisMove = now;
      } else if (pressed(13) || (pad.axes[1] ?? 0) > 0.5 || pressed(15) || (pad.axes[0] ?? 0) > 0.5) {
        moveManagedGameSelection(1);
        lastAxisMove = now;
      }
    }
    if (justPressed(0)) deleteSelectedManagedGame(); // A remove o selecionado (com dupla confirmação)
    if (justPressed(1) || justPressed(selectButton)) closeManageGames(); // B/SELECT volta às configurações
    previousButtons = buttonStates;
    return;
  }

  if (settingsOpen) {
    if (now - lastAxisMove > AXIS_REPEAT_MS) {
      if (pressed(12) || (pad.axes[1] ?? 0) < -0.5) {
        moveSettingsFocus(-1);
        lastAxisMove = now;
      } else if (pressed(13) || (pad.axes[1] ?? 0) > 0.5) {
        moveSettingsFocus(1);
        lastAxisMove = now;
      } else if (pressed(14) || (pad.axes[0] ?? 0) < -0.5) {
        if (!adjustSettingsControl(-1)) moveSettingsFocus(-1);
        lastAxisMove = now;
      } else if (pressed(15) || (pad.axes[0] ?? 0) > 0.5) {
        if (!adjustSettingsControl(1)) moveSettingsFocus(1);
        lastAxisMove = now;
      }
    }

    if (justPressed(0)) activateSettingsControl(); // A confirma
    if (justPressed(selectButton)) toggleSettings(false); // SELECT fecha as configurações
    previousButtons = buttonStates;
    return;
  }

  if (dockFocusIndex >= 0) {
    if (now - lastAxisMove > AXIS_REPEAT_MS) {
      if (pressed(14) || (pad.axes[0] ?? 0) < -0.5) { moveDockFocus(-1); lastAxisMove = now; }
      else if (pressed(15) || (pad.axes[0] ?? 0) > 0.5) { moveDockFocus(1); lastAxisMove = now; }
      else if (pressed(13) || (pad.axes[1] ?? 0) > 0.5) { setDockFocus(-1); lastAxisMove = now; }
    }
    if (justPressed(0)) {
      const button = dockButtons[dockFocusIndex];
      setDockFocus(-1);
      button?.click();
    }
    if (justPressed(1) || justPressed(selectButton)) setDockFocus(-1);
  } else {
    if (now - lastAxisMove > AXIS_REPEAT_MS) {
      if (pressed(12) || (pad.axes[1] ?? 0) < -0.5) { setDockFocus(1); lastAxisMove = now; }
      else if (pressed(14) || (pad.axes[0] ?? 0) < -0.5) { left(); lastAxisMove = now; }
      else if (pressed(15) || (pad.axes[0] ?? 0) > 0.5) { right(); lastAxisMove = now; }
    }
    if (justPressed(0)) launchSelected(); // A
    if (justPressed(3)) toggleFavorite(); // Y
  }
  if (justPressed(startButton)) { setDockFocus(-1); toggleSettings(true); } // START mantém acesso rápido às configurações

  previousButtons = buttonStates;
}

function startGamepadPolling() {
  if (gamepadTimer || !menuActive) return;

  // Faz uma leitura imediata e depois somente 10 vezes por segundo,
  // em vez de usar requestAnimationFrame (~60 vezes por segundo).
  processGamepad();
  if (!menuActive || !gamepadConnected) return;
  gamepadTimer = setInterval(processGamepad, GAMEPAD_POLL_MS);
}

function stopGamepadPolling() {
  if (gamepadTimer) {
    clearInterval(gamepadTimer);
    gamepadTimer = null;
  }
  previousButtons = [];
}

function resumeGamepadPolling() {
  stopGamepadPolling();
  previousButtons = [];
  gamepadConnected = false;
  requireNeutralAfterResume = true;
  resumeGuardUntil = performance.now() + 450;

  // Após fechar um jogo, o Chromium pode reexpor o mesmo controle com atraso.
  // Faz polling temporário até reencontrá-lo; depois mantém o loop normal ativo.
  let attempts = 0;
  processGamepad();
  gamepadTimer = setInterval(() => {
    processGamepad();
    if (gamepadConnected) return;
    attempts += 1;
    if (attempts >= 30) stopGamepadPolling();
  }, GAMEPAD_POLL_MS);
}

window.addEventListener("gamepadconnected", e => {
  gamepadConnected = true;
  updateControllerStatus("CONTROLE: " + e.gamepad.id.substring(0, 30));
  startGamepadPolling();
});

window.addEventListener("gamepaddisconnected", () => {
  gamepadConnected = false;
  previousButtons = [];
  updateControllerStatus("CONTROLE: NÃO CONECTADO");
  stopGamepadPolling();
});

window.addEventListener("blur", () => {
  // Não há motivo para ficar consultando o controle quando a janela não está ativa.
  stopGamepadPolling();
});

window.addEventListener("focus", () => {
  if (menuActive) startGamepadPolling();
});

document.addEventListener("keydown", e => {
  if (!menuActive) return;

  if (appDialogState) {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); moveAppDialogFocus(e.key === "ArrowLeft" ? -1 : 1); return; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); closeAppDialog(appDialogState.choices[appDialogState.selected]?.value); return; }
    if (e.key === "Escape") { e.preventDefault(); closeAppDialog("cancel"); return; }
    return;
  }

  if (filesOpen) {
    if (e.key === "ArrowUp") { e.preventDefault(); moveFileSelection(-1); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); moveFileSelection(1); return; }
    if (e.key === "ArrowLeft" || e.key === "Backspace") { e.preventDefault(); goFilesParent(); return; }
    if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); activateFileSelection(); return; }
    if (e.key === "Escape") { e.preventDefault(); closeFiles(null); return; }
    return;
  }

  if (settingsOpen) {
    if (manageGamesOpen) {
      if (e.key === "Escape" || e.key === "Backspace") { e.preventDefault(); closeManageGames(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); moveManagedGameSelection(1); return; }
      if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); moveManagedGameSelection(-1); return; }
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); deleteSelectedManagedGame(); return; }
      return;
    }
    if (e.key === "Escape" || e.key === "Backspace") { e.preventDefault(); toggleSettings(false); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); moveSettingsFocus(1); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); moveSettingsFocus(-1); return; }
    if (e.key === "ArrowLeft") { e.preventDefault(); adjustSettingsControl(-1); return; }
    if (e.key === "ArrowRight") { e.preventDefault(); adjustSettingsControl(1); return; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activateSettingsControl(); return; }
    return;
  }

  switch (e.key) {
    case "ArrowLeft": e.preventDefault(); left(); break;
    case "ArrowRight": e.preventDefault(); right(); break;
    case "Enter":
    case "z":
    case "Z": e.preventDefault(); launchSelected(); break;
    case "y":
    case "Y": e.preventDefault(); toggleFavorite(); break;
    case "F5": e.preventDefault(); refresh(); break;
    case "Escape": e.preventDefault(); confirmSystemAction("quit"); break;
  }
});

document.getElementById("refreshBtn").onclick = refresh;
async function prepareGame() {
  try {
    stopProceduralMusic();
    const sourceHtml = await openFiles("select-html");
    if (!sourceHtml) return;

    const check = await window.blockdrive.prepareGame({ sourceHtml, checkOnly: true });
    if (!check?.success) {
      await showAppDialog({ title: "IMPORTAÇÃO NÃO INICIADA", message: check?.error || "Não foi possível verificar o jogo.", buttons: [{ label: "OK", value: "ok", style: "primary" }] });
      return;
    }

    let overwrite = false;
    if (check.needsOverwrite) {
      const choice = await showAppDialog({
        title: "JOGO JÁ EXISTE",
        message: `A pasta “${check.name}” já está na biblioteca.`,
        detail: "Deseja substituir game.html e game.json? A capa atual será mantida caso você não escolha outra.",
        buttons: [
          { label: "ATUALIZAR JOGO", value: "overwrite", style: "primary" },
          { label: "CANCELAR", value: "cancel" }
        ]
      });
      if (choice !== "overwrite") return;
      overwrite = true;
    }

    const coverChoice = await showAppDialog({
      title: "ADICIONAR CAPA",
      message: "Deseja escolher uma imagem de capa para este jogo?",
      detail: "O arquivo selecionado será copiado para a pasta do jogo como cover.ext.",
      buttons: [
        { label: "ESCOLHER IMAGEM", value: "yes", style: "primary" },
        { label: "SEM CAPA", value: "no" }
      ]
    });

    let coverPath = null;
    if (coverChoice === "yes") {
      coverPath = await openFiles("select-image");
      if (!coverPath) {
        const continueWithoutCover = await showAppDialog({
          title: "CAPA NÃO SELECIONADA",
          message: "Nenhuma imagem foi escolhida.",
          detail: "Deseja continuar importando o jogo sem uma nova capa?",
          buttons: [
            { label: "CONTINUAR SEM CAPA", value: "continue", style: "primary" },
            { label: "CANCELAR IMPORTAÇÃO", value: "cancel" }
          ]
        });
        if (continueWithoutCover !== "continue") return;
      }
    }

    const result = await window.blockdrive.prepareGame({ sourceHtml, coverPath, overwrite });
    if (result?.success) {
      await loadGames();
      await showAppDialog({
        title: "JOGO IMPORTADO",
        message: `${result.name} foi adicionado à biblioteca.`,
        detail: `Local de instalação:\n${result.folder}`,
        buttons: [{ label: "ÓTIMO", value: "ok", style: "primary" }]
      });
    } else {
      await showAppDialog({ title: "FALHA NA IMPORTAÇÃO", message: result?.error || "O jogo não pôde ser preparado.", buttons: [{ label: "OK", value: "ok", style: "primary" }] });
    }
  } catch (err) {
    console.error("Erro ao preparar jogo:", err);
    await showAppDialog({ title: "ERRO NA IMPORTAÇÃO", message: err.message || "Falha desconhecida.", buttons: [{ label: "OK", value: "ok", style: "primary" }] });
  } finally {
    if (menuActive && settings.music && !settingsOpen && !filesOpen) startProceduralMusic();
  }
}

document.getElementById("prepareGameBtn").onclick = prepareGame;
document.getElementById("prepareGameSettingsBtn").onclick = prepareGame;
document.getElementById("manageGamesBtn").onclick = openManageGames;
document.getElementById("closeManageGames").onclick = closeManageGames;
document.getElementById("deleteSelectedGameBtn").onclick = deleteSelectedManagedGame;
document.getElementById("emptyRefresh").onclick = refresh;
document.getElementById("settingsBtn").onclick = () => toggleSettings(true);
document.getElementById("shutdownMainBtn").onclick = () => confirmSystemAction("shutdown");
document.getElementById("filesMainBtn").onclick = () => openFiles("browse");
document.getElementById("closeFiles").onclick = () => closeFiles(null);
document.getElementById("filesCancelBtn").onclick = () => closeFiles(null);
document.getElementById("filesUpBtn").onclick = goFilesParent;
document.getElementById("filesRootsBtn").onclick = () => loadFilesDirectory(null);
document.getElementById("filesRefreshBtn").onclick = () => loadFilesDirectory(filesCurrentPath);
document.getElementById("filesChooseBtn").onclick = activateFileSelection;
document.getElementById("closeSettings").onclick = () => toggleSettings(false);
document.getElementById("quitBtn").onclick = () => confirmSystemAction("quit");
document.getElementById("restartBtn").onclick = () => confirmSystemAction("reboot");
document.getElementById("shutdownBtn").onclick = () => confirmSystemAction("shutdown");

document.getElementById("musicToggle").onchange = e => {
  settings.music = e.target.checked;
  saveSettings();
  if (settings.music && menuActive && !settingsOpen) startProceduralMusic();
  else stopProceduralMusic();
};

document.getElementById("sfxToggle").onchange = e => {
  settings.sfx = e.target.checked;
  saveSettings();
  if (!settings.sfx && !settings.music) scheduleAudioSuspend();
};

document.getElementById("volumeSlider").oninput = e => {
  settings.volume = Number(e.target.value);
  saveSettings();
};

document.getElementById("gameFpsSelect").onchange = async e => {
  settings.gameFps = Number(e.target.value);
  saveSettings();
  await window.blockdrive.setGameFps(settings.gameFps);
};
document.getElementById("thermalControlToggle").onchange = async e => {
  settings.thermalControl = e.target.checked;
  saveSettings();
  await window.blockdrive.setThermalControl(settings.thermalControl);
};

document.getElementById("autostartToggle").onchange = async e => {
  settings.autostart = e.target.checked;
  saveSettings();
  const ok = await window.blockdrive.setAutostart(settings.autostart);
  if (!ok && settings.autostart) {
    settings.autostart = false;
    e.target.checked = false;
    saveSettings();
  }
};

document.getElementById("exitHotkey").addEventListener("keydown", async e => {
  e.preventDefault();
  e.stopPropagation();
  const key = normalizeHotkey(e);
  if (["Escape", "Enter", "Tab"].includes(key)) return;
  exitHotkey = key;
  localStorage.setItem("exitHotkey", exitHotkey);
  setHotkeyDisplay();
  await window.blockdrive.setExitHotkey(exitHotkey);
});

document.getElementById("exitHotkey").addEventListener("focus", e => {
  e.target.select();
});

document.getElementById("fullscreenToggle").onchange = async e => {
  settings.fullscreen = e.target.checked;
  saveSettings();
  const isFullscreen = await window.blockdrive.getFullscreen();
  if (isFullscreen !== settings.fullscreen) await window.blockdrive.toggleFullscreen();
};

window.blockdrive.onGameClosed(() => {
  menuActive = true;
  settingsOpen = false;
  manageGamesOpen = false;
  overlay.classList.add("hidden");
  document.getElementById("manageGamesOverlay").classList.add("hidden");
  const appShell = document.getElementById("app");
  const transition = document.getElementById("menuTransition");
  transition.classList.remove("visible");
  transition.classList.add("hidden");
  appShell.classList.remove("menu-exit", "menu-enter");
  void appShell.offsetWidth;
  appShell.classList.add("menu-enter");
  loadGames();

  setTimeout(() => {
    window.focus();
    if (settings.music) startProceduralMusic();
  }, 120);
});

window.blockdrive.onGamepadResume(() => {
  menuActive = true;
  resumeGamepadPolling();
});

// O navegador pode bloquear áudio até uma interação do usuário. O clique serve
// somente para liberar o AudioContext; não cria nenhum loop de processamento.
document.addEventListener("pointerdown", () => {
  if (settings.music && menuActive && !settingsOpen) startProceduralMusic();
}, { once: true });

window.blockdrive.onThermalStatus(status => {
  const el = document.getElementById("thermalStatus");
  if (!el || !status) return;
  if (!Number.isFinite(Number(status.temperature))) { el.textContent = "CPU: sensor não encontrado"; return; }
  el.textContent = `CPU: ${Number(status.temperature).toFixed(1)} °C${status.automatic ? ` · FPS ${status.effectiveFps}` : ""}`;
});

(async function initializeLauncher() {
  try {
    exitHotkey = localStorage.getItem("exitHotkey") || await window.blockdrive.getExitHotkey() || "F12";
    await window.blockdrive.setExitHotkey(exitHotkey);
    setHotkeyDisplay();

    const actualFps = await window.blockdrive.getGameFps();
    if (!localStorage.getItem("gameFps")) {
      settings.gameFps = actualFps || 30;
      document.getElementById("gameFpsSelect").value = String(settings.gameFps);
    }
    await window.blockdrive.setGameFps(settings.gameFps);
    const actualThermal = await window.blockdrive.getThermalControl();
    settings.thermalControl = actualThermal;
    document.getElementById("thermalControlToggle").checked = actualThermal;
    localStorage.setItem("thermalControl", actualThermal ? "on" : "off");

    const actualAutostart = await window.blockdrive.getAutostart();
    settings.autostart = actualAutostart;
    document.getElementById("autostartToggle").checked = actualAutostart;
    localStorage.setItem("autostart", actualAutostart ? "on" : "off");
  } catch (err) {
    console.warn("Não foi possível carregar configurações do sistema:", err);
    setHotkeyDisplay();
  }

  await loadGames();
  const splash = document.getElementById("loadingScreen");
  splash.classList.add("hidden-loading");
  setTimeout(() => splash.remove(), 350);
})();

// Só inicia polling se já houver um controle conectado.
setTimeout(() => {
  if (menuActive) startGamepadPolling();
}, 100);

if (settings.music) {
  // Não tenta tocar áudio automaticamente em loop antes da primeira interação.
  // Quando permitido pelo navegador, o primeiro clique/controle inicia a música.
}
