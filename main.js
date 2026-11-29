const {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut
} = require("electron");

const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { execFile } = require("node:child_process");

let mainWindow = null;
let gameWindow = null;

const MAX_SCAN_DEPTH = 4;
const DEFAULT_EXIT_HOTKEY = "F12";
const DEFAULT_GAME_FPS = 30;
const DEFAULT_THERMAL_CONTROL = true;
const THERMAL_POLL_MS = 2000;
const THERMAL_WARNING_C = 78;
const THERMAL_CRITICAL_C = 85;
const THERMAL_EMERGENCY_C = 95;
let thermalTimer = null;
let thermalHotCount = 0;
let lastThermal = { temperature: null, source: "indisponível", state: "unknown", effectiveFps: DEFAULT_GAME_FPS };

// Bloqueios de atalhos dentro do aplicativo.
// Atalhos do kernel, como Ctrl+Alt+Del e troca de VT (Ctrl+Alt+F*),
// NÃO podem ser bloqueados de forma confiável por um aplicativo Electron;
// o modo quiosque do SO (scripts/kiosk-*.sh) trata esses casos.
const APP_GLOBAL_SHORTCUTS = ["CommandOrControl+Alt+T", "CommandOrControl+Shift+I", "F12"];

function registerAppShortcuts() {
  for (const accelerator of APP_GLOBAL_SHORTCUTS) {
    try { globalShortcut.register(accelerator, () => {}); } catch {}
  }
}

function unregisterAppShortcuts() {
  try { globalShortcut.unregisterAll(); } catch {}
}

function autostartDesktopPath() {
  return path.join(app.getPath("home"), ".config", "autostart", "blockdrive.desktop");
}

function autostartStatePath() {
  return path.join(app.getPath("userData"), "autostart-state.json");
}

function readAutostartPreference() {
  try {
    const data = JSON.parse(fs.readFileSync(autostartStatePath(), "utf8"));
    return typeof data.enabled === "boolean" ? data.enabled : null;
  } catch {
    return null;
  }
}

function writeAutostartPreference(enabled) {
  try {
    fs.mkdirSync(path.dirname(autostartStatePath()), { recursive: true });
    fs.writeFileSync(autostartStatePath(), JSON.stringify({ enabled: Boolean(enabled) }, null, 2) + "\n", "utf8");
  } catch (err) {
    console.error("Erro ao salvar preferência de inicialização:", err);
  }
}

function setAutostart(enabled) {
  if (!app.isPackaged) return false;

  if (process.platform === "win32") {
    try {
      const launchPath = process.env.PORTABLE_EXECUTABLE_FILE || app.getPath("exe");
      app.setLoginItemSettings({ openAtLogin: Boolean(enabled), path: launchPath, args: [] });
      writeAutostartPreference(Boolean(enabled));
      return true;
    } catch (err) {
      console.error("Erro ao configurar inicialização do Windows:", err);
      return false;
    }
  }
  if (process.platform !== "linux") return false;

  const file = autostartDesktopPath();
  try {
    if (!enabled) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      writeAutostartPreference(false);
      return true;
    }

    fs.mkdirSync(path.dirname(file), { recursive: true });
    const exe = app.getPath("exe");
    const escapedExe = exe.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const desktop = [
      "[Desktop Entry]",
      "Type=Application",
      "Version=1.0",
      "Name=BlockDrive",
      "Comment=Launcher de jogos Scratch/TurboWarp",
      `Exec="${escapedExe}"`,
      `TryExec="${escapedExe}"`,
      "Terminal=false",
      "StartupNotify=false",
      "X-GNOME-Autostart-enabled=true",
      "X-GNOME-Autostart-Delay=3",
      "X-KDE-autostart-after=panel",
      "NoDisplay=false",
      "Categories=Game;"
    ].join("\n") + "\n";
    fs.writeFileSync(file, desktop, "utf8");
    writeAutostartPreference(true);
    return true;
  } catch (err) {
    console.error("Erro ao configurar inicialização automática:", err);
    return false;
  }
}

async function performSystemAction(action) {
  if (action === "quit") {
    app.quit();
    return { success: true };
  }

  if (!['reboot', 'shutdown'].includes(action)) {
    return { success: false, error: "Ação desconhecida." };
  }

  let command;
  let args;
  if (process.platform === "win32") {
    command = "shutdown.exe";
    args = action === "reboot" ? ["/r", "/t", "0"] : ["/s", "/t", "0"];
  } else if (process.platform === "linux") {
    command = "systemctl";
    args = [action === "reboot" ? "reboot" : "poweroff"];
  } else {
    return { success: false, error: "Ação indisponível neste sistema operacional." };
  }

  return new Promise(resolve => {
    execFile(command, args, { windowsHide: true, timeout: 10000 }, error => {
      if (error) {
        console.error(`Falha ao ${action}:`, error);
        resolve({ success: false, error: error.message || "O sistema recusou o comando." });
      } else {
        resolve({ success: true });
      }
    });
  });
}

function readCpuTemperature() {
  // O Windows nem sempre expõe temperatura real da CPU por uma API padrão.
  // Não usamos sensores ACPI genéricos como se fossem temperatura do processador.
  if (process.platform === "win32") return { temperature: null, source: "sensor de CPU não disponível pela API padrão do Windows" };
  if (process.platform !== "linux") return { temperature: null, source: "não disponível neste sistema" };
  const candidates = [];
  try {
    for (const name of fs.readdirSync("/sys/class/thermal")) {
      if (!name.startsWith("thermal_zone")) continue;
      const base = path.join("/sys/class/thermal", name);
      try {
        const type = fs.readFileSync(path.join(base, "type"), "utf8").trim();
        const raw = Number(fs.readFileSync(path.join(base, "temp"), "utf8").trim());
        if (!Number.isFinite(raw)) continue;
        const c = raw > 1000 ? raw / 1000 : raw;
        if (c < 0 || c > 130) continue;
        const priority = /x86_pkg_temp|coretemp|cpu|k10temp|zenpower|soc/i.test(type) ? 0 : 10;
        candidates.push({ c, source: type || name, priority });
      } catch {}
    }
  } catch {}
  try {
    for (const name of fs.readdirSync("/sys/class/hwmon")) {
      const base = path.join("/sys/class/hwmon", name);
      let type = "";
      try { type = fs.readFileSync(path.join(base, "name"), "utf8").trim(); } catch {}
      for (const file of fs.readdirSync(base)) {
        if (!/^temp\\d+_input$/.test(file)) continue;
        try {
          const raw = Number(fs.readFileSync(path.join(base, file), "utf8").trim());
          if (!Number.isFinite(raw)) continue;
          const c = raw > 1000 ? raw / 1000 : raw;
          if (c < 0 || c > 130) continue;
          const priority = /k10temp|zenpower|coretemp|cpu|soc/i.test(type) ? 1 : 20;
          candidates.push({ c, source: type || name, priority });
        } catch {}
      }
    }
  } catch {}
  if (!candidates.length) return { temperature: null, source: "sensor não encontrado" };
  candidates.sort((a,b) => a.priority - b.priority || b.c - a.c);
  const chosen = candidates[0];
  return { temperature: Math.round(chosen.c * 10) / 10, source: chosen.source };
}
function thermalStateFor(temp) {
  if (!Number.isFinite(temp)) return "unknown";
  if (temp >= THERMAL_EMERGENCY_C) return "emergency";
  if (temp >= THERMAL_CRITICAL_C) return "critical";
  if (temp >= THERMAL_WARNING_C) return "warning";
  return "normal";
}
function applyThermalControl() {
  const sensor = readCpuTemperature();
  const temp = sensor.temperature;
  const state = thermalStateFor(temp);
  const requested = Number(global.gameFps) || DEFAULT_GAME_FPS;
  let effective = requested;
  if (global.thermalControl !== false && Number.isFinite(temp)) {
    if (temp >= THERMAL_CRITICAL_C) effective = Math.min(effective, 30);
    else if (temp >= THERMAL_WARNING_C) effective = Math.min(effective, 45);
    if (temp >= THERMAL_EMERGENCY_C) thermalHotCount++;
    else thermalHotCount = 0;
  } else thermalHotCount = 0;
  if (gameWindow && !gameWindow.isDestroyed()) {
    try { gameWindow.webContents.setFrameRate(effective); } catch {}
    gameWindow.webContents.send("thermal-status", { temperature: temp, source: sensor.source, state, effectiveFps: effective, requestedFps: requested, automatic: global.thermalControl !== false });
  }
  lastThermal = { temperature: temp, source: sensor.source, state, effectiveFps: effective, requestedFps: requested, automatic: global.thermalControl !== false };
  if (global.thermalControl !== false && thermalHotCount >= 3 && gameWindow && !gameWindow.isDestroyed()) {
    console.warn("Temperatura crítica persistente; encerrando o jogo para proteger o sistema.");
    gameWindow.close();
    thermalHotCount = 0;
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("thermal-status", lastThermal);
}
function startThermalMonitor() {
  if (thermalTimer) return;
  applyThermalControl();
  thermalTimer = setInterval(applyThermalControl, THERMAL_POLL_MS);
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 960,
    minHeight: 540,
    backgroundColor: "#111111",
    fullscreen: true,
    kiosk: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, "index.html"));
}

function getGameDirectories() {
  const home = app.getPath("home") || os.homedir();
  const dirs = [];

  // Permite ao usuário apontar uma biblioteca personalizada sem recompilar.
  if (process.env.BLOCKDRIVE_GAMES_DIR) dirs.push(process.env.BLOCKDRIVE_GAMES_DIR);

  // Biblioteca persistente do usuário (não fica dentro de Program Files nem do app.asar).
  dirs.push(
    path.join(home, "BlockDrive", "games"),
    path.join(home, "Games", "BlockDrive"),
    path.join(home, "Games", "blockdrive"),
    path.join(app.getPath("documents"), "BlockDrive", "games")
  );

  // Jogos incluídos no pacote e biblioteca ao lado do executável.
  // O último caminho é especialmente útil para a versão Portable.
  try { dirs.push(path.join(app.getAppPath(), "games")); } catch {}
  if (process.resourcesPath) dirs.push(path.join(process.resourcesPath, "games"));
  dirs.push(path.join(__dirname, "games"));
  try {
    const exePath = app.getPath("exe");
    const exeDir = path.dirname(exePath);
    dirs.push(path.join(exeDir, "games"));
    dirs.push(path.join(exeDir, "BlockDrive", "games"));
  } catch {}

  if (process.platform === "win32") {
    const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
    const portableFile = process.env.PORTABLE_EXECUTABLE_FILE;
    if (portableDir) {
      dirs.push(path.join(portableDir, "games"));
      dirs.push(path.join(portableDir, "BlockDrive", "games"));
    }
    if (portableFile) dirs.push(path.join(path.dirname(portableFile), "games"));

    // Pesquisa limitada a locais convencionados em cada unidade fixa/removível.
    // Não varre a unidade inteira, evitando lentidão e leitura de pastas do sistema.
    const relativeLocations = [
      "BlockDrive\\games",
      "Games\\BlockDrive",
      "Games\\blockdrive",
      "BlockDrive\\Games",
      "games"
    ];
    for (let code = 65; code <= 90; code++) {
      const driveRoot = `${String.fromCharCode(code)}:\\`;
      for (const relative of relativeLocations) dirs.push(path.join(driveRoot, relative));
    }
  }

  // Linux: mantém a compatibilidade com mídia removível.
  if (process.platform === "linux") {
    const username = os.userInfo().username;
    const mediaRoots = [path.join("/media", username), path.join("/run/media", username)];
    for (const root of mediaRoots) {
      try {
        for (const name of fs.readdirSync(root)) {
          const candidate = path.join(root, name);
          try { if (fs.statSync(candidate).isDirectory()) dirs.push(candidate); } catch {}
        }
      } catch {}
    }
  }

  // Só retorna diretórios existentes e remove duplicatas (case-insensitive no Windows).
  const unique = new Map();
  for (const candidate of dirs) {
    if (!candidate) continue;
    try {
      const resolved = path.resolve(candidate);
      if (!fs.statSync(resolved).isDirectory()) continue;
      const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
      if (!unique.has(key)) unique.set(key, resolved);
    } catch {}
  }
  return [...unique.values()];
}

// Explorador interno: só expõe volumes locais, removíveis e ópticos.
// Não enumera unidades de rede e não atravessa links simbólicos/junctions.
let volumeCache = { expiresAt: 0, volumes: [] };
const BLOCKED_FOLDER_NAMES = new Set([
  "windows", "program files", "program files (x86)", "programdata", "recovery",
  "$recycle.bin", "system volume information", "config.msi", "$winreagent",
  "perflogs", "documents and settings", "msocache", "appdata"
]);
const BLOCKED_FILE_NAMES = new Set([
  "pagefile.sys", "hiberfil.sys", "swapfile.sys", "bootmgr", "bootnxt",
  "ntuser.dat", "ntuser.dat.log1", "ntuser.dat.log2", "desktop.ini"
]);

function execFilePromise(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true, timeout: 7000, maxBuffer: 1024 * 1024, ...options }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

async function getAllowedVolumes(force = false) {
  if (!force && Date.now() < volumeCache.expiresAt && volumeCache.volumes.length) {
    return volumeCache.volumes;
  }

  let volumes = [];
  if (process.platform === "win32") {
    const script = [
      "$ErrorActionPreference='Stop'",
      "$items = Get-CimInstance Win32_LogicalDisk -ErrorAction SilentlyContinue",
      "if (-not $items) { $items = Get-WmiObject Win32_LogicalDisk -ErrorAction SilentlyContinue }",
      "$items | Where-Object { $_.DriveType -in @(2,3,5) } | Select-Object @{Name='root';Expression={$_.DeviceID + [IO.Path]::DirectorySeparatorChar}}, @{Name='label';Expression={$_.VolumeName}}, @{Name='driveType';Expression={$_.DriveType}} | ConvertTo-Json -Compress"
    ].join("; ");
    try {
      const stdout = await execFilePromise("powershell.exe", ["-NoProfile", "-NoLogo", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]);
      const parsed = JSON.parse(stdout.trim() || "[]");
      const rows = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
      volumes = rows.map(row => ({
        path: path.resolve(String(row.root || "")),
        label: String(row.label || "").trim(),
        driveType: Number(row.driveType),
        type: Number(row.driveType) === 5 ? "CD / DVD" : Number(row.driveType) === 2 ? "Unidade removível" : "Disco local"
      })).filter(row => /^[A-Za-z]:\\?$/.test(row.path));
    } catch (error) {
      console.warn("Não foi possível enumerar volumes pelo PowerShell:", error.message);
    }
    // Fallback seguro: somente o volume que contém o perfil do usuário.
    if (!volumes.length) {
      const homeRoot = path.parse(app.getPath("home")).root;
      if (homeRoot && fs.existsSync(homeRoot)) volumes = [{ path: homeRoot, label: "Disco do sistema", driveType: 3, type: "Disco local" }];
    }
  } else if (process.platform === "linux") {
    const roots = ["/", "/media", "/run/media"];
    volumes = roots.filter(root => {
      try { return fs.statSync(root).isDirectory(); } catch { return false; }
    }).map(root => ({ path: root, label: root === "/" ? "Disco local" : root, driveType: root === "/" ? 3 : 2, type: root === "/" ? "Disco local" : "Mídia removível" }));
  }

  const deduped = new Map();
  for (const volume of volumes) {
    try {
      const resolved = path.resolve(volume.path);
      const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
      if (!deduped.has(key)) deduped.set(key, { ...volume, path: resolved });
    } catch {}
  }
  volumeCache = { expiresAt: Date.now() + 5000, volumes: [...deduped.values()] };
  return volumeCache.volumes;
}

function pathIsWithin(parent, candidate) {
  const relative = path.relative(parent, candidate);
  if (relative === "") return true;
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function resolveExistingPathOnVolume(targetPath, volumes, mustBeFile = false) {
  if (typeof targetPath !== "string" || !targetPath.trim()) return null;
  let resolved;
  try { resolved = path.resolve(targetPath); } catch { return null; }
  const pathSegments = resolved.split(path.sep).filter(Boolean);
  if (pathSegments.some(segment => BLOCKED_FOLDER_NAMES.has(segment.toLowerCase()))) return null;

  const volume = volumes.find(item => {
    const root = path.resolve(item.path);
    return process.platform === "win32"
      ? pathIsWithin(root.toLowerCase(), resolved.toLowerCase())
      : pathIsWithin(root, resolved);
  });
  if (!volume) return null;

  try {
    const real = fs.realpathSync(resolved);
    const volumeReal = fs.realpathSync(volume.path);
    const realCandidate = process.platform === "win32" ? real.toLowerCase() : real;
    const realRoot = process.platform === "win32" ? volumeReal.toLowerCase() : volumeReal;
    if (!pathIsWithin(realRoot, realCandidate)) return null;
    const stat = fs.statSync(real);
    if (mustBeFile ? !stat.isFile() : !stat.isDirectory()) return null;
    return { path: real, volume, stat };
  } catch {
    return null;
  }
}

async function getFileRoots(forceScan = true) {
  const volumes = await getAllowedVolumes(forceScan);
  const placeSpecs = [
    ["Área de trabalho", app.getPath("desktop"), "desktop"],
    ["Documentos", app.getPath("documents"), "documents"],
    ["Downloads", app.getPath("downloads"), "downloads"],
    ["Imagens", app.getPath("pictures"), "pictures"],
    ["Músicas", app.getPath("music"), "music"],
    ["Vídeos", app.getPath("videos"), "videos"],
    ["Jogos BlockDrive", getManagedGamesDirectory(), "games"]
  ];
  const places = [];
  const seen = new Set();
  for (const [name, candidate, kind] of placeSpecs) {
    const accessible = resolveExistingPathOnVolume(candidate, volumes, false);
    if (!accessible) continue;
    const key = process.platform === "win32" ? accessible.path.toLowerCase() : accessible.path;
    if (seen.has(key)) continue;
    seen.add(key);
    places.push({ name, path: accessible.path, kind, type: "directory" });
  }
  return {
    drives: volumes.map(volume => ({
      name: volume.label ? `${volume.path}  ·  ${volume.label}` : `${volume.path}  ·  ${volume.type}`,
      path: volume.path,
      kind: volume.type,
      type: "drive",
      driveType: volume.driveType
    })),
    places
  };
}

async function listFileDirectory(targetPath, mode = "browse") {
  const volumes = await getAllowedVolumes();
  const allowedExtensions = mode === "select-html"
    ? new Set([".html", ".htm"])
    : mode === "select-image"
      ? new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"])
      : null;

  if (!targetPath) {
    const roots = await getFileRoots(false);
    const quickPlaces = roots.places.map(place => ({
      name: place.name,
      path: place.path,
      type: "directory",
      kind: "Acesso rápido",
      size: null
    }));
    const driveEntries = roots.drives.map(drive => ({
      name: drive.name,
      path: drive.path,
      type: "directory",
      kind: drive.type,
      size: null
    }));
    return { success: true, currentPath: null, parentPath: null, entries: [...quickPlaces, ...driveEntries] };
  }

  const current = resolveExistingPathOnVolume(targetPath, volumes, false);
  if (!current) return { success: false, error: "Esta pasta não está em uma unidade local, removível ou óptica permitida, ou não está acessível." };

  let dirents;
  try {
    dirents = fs.readdirSync(current.path, { withFileTypes: true });
  } catch (error) {
    return { success: false, error: `Não foi possível ler esta unidade/pasta. ${error.message}` };
  }

  const entries = [];
  for (const dirent of dirents) {
    const name = dirent.name;
    if (!name || name.startsWith(".") || name.startsWith("$")) continue;
    if (BLOCKED_FOLDER_NAMES.has(name.toLowerCase()) || BLOCKED_FILE_NAMES.has(name.toLowerCase())) continue;
    if (dirent.isSymbolicLink()) continue;

    const fullPath = path.join(current.path, name);
    try {
      const stat = fs.lstatSync(fullPath);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        entries.push({ name, path: fullPath, type: "directory", size: null, modified: stat.mtimeMs });
      } else if (stat.isFile()) {
        const ext = path.extname(name).toLowerCase();
        if (allowedExtensions && !allowedExtensions.has(ext)) continue;
        entries.push({ name, path: fullPath, type: "file", extension: ext, size: stat.size, modified: stat.mtimeMs });
      }
    } catch {}
  }

  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" });
  });

  const parent = path.dirname(current.path);
  const volumeRoot = path.resolve(current.volume.path);
  const parentPath = path.resolve(parent) === volumeRoot ? null : parent;
  return { success: true, currentPath: current.path, parentPath, entries: entries.slice(0, 1500) };
}

async function validatePickerFile(filePath, extensions) {
  const volumes = await getAllowedVolumes();
  const resolved = resolveExistingPathOnVolume(filePath, volumes, true);
  if (!resolved) return null;
  const ext = path.extname(resolved.path).toLowerCase();
  return extensions.includes(ext) ? resolved.path : null;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function findImage(folder, requestedName, candidates) {
  const names = [];
  if (requestedName) names.push(requestedName);
  names.push(...candidates);

  for (const name of names) {
    const candidate = path.isAbsolute(name) ? name : path.join(folder, name);
    if (fs.existsSync(candidate)) {
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {}
    }
  }
  return null;
}

function findGames(directory) {
  const games = [];
  try {
    if (!fs.statSync(directory).isDirectory()) return games;
  } catch {
    return games;
  }

  function resolveEntry(folder, relativeEntry) {
    if (typeof relativeEntry !== "string" || !relativeEntry.trim()) return null;
    const resolvedFolder = path.resolve(folder);
    const resolvedEntry = path.resolve(resolvedFolder, relativeEntry);
    const relative = path.relative(resolvedFolder, resolvedEntry);
    // Não permite que entry escape da pasta do jogo.
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
    try {
      if (fs.statSync(resolvedEntry).isFile() && /\.html?$/i.test(resolvedEntry)) return resolvedEntry;
    } catch {}
    return null;
  }

  function scan(folder, depth) {
    if (depth > MAX_SCAN_DEPTH) return;

    let entries;
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }

    const metadataFile = path.join(folder, "game.json");
    const metadata = fs.existsSync(metadataFile) ? readJson(metadataFile) : null;
    const meta = metadata && typeof metadata === "object" ? metadata : {};

    const preferredEntry = resolveEntry(folder, meta.entry);
    const htmlFiles = preferredEntry
      ? [preferredEntry]
      : entries
          .filter(entry => entry.isFile() && /\.html?$/i.test(entry.name))
          .map(entry => path.join(folder, entry.name));

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (["node_modules", ".git", "$RECYCLE.BIN", "System Volume Information"].includes(entry.name)) continue;
      scan(path.join(folder, entry.name), depth + 1);
    }

    for (const gamePath of htmlFiles) {
      const fallbackTitle = path.parse(gamePath).name;
      const title = typeof meta.title === "string" && meta.title.trim() ? meta.title.trim() : fallbackTitle;
      const coverPath = findImage(folder, meta.cover, [
        "cover.png", "cover.jpg", "cover.jpeg", "cover.webp", "cover.gif",
        "box.png", "box.jpg", "box.jpeg", "box.webp",
        "thumbnail.png", "thumbnail.jpg", "thumbnail.jpeg", "thumbnail.webp"
      ]);
      const iconPath = findImage(folder, meta.icon, [
        "icon.png", "icon.jpg", "icon.jpeg", "icon.webp",
        "logo.png", "logo.jpg", "logo.jpeg", "logo.webp"
      ]);

      games.push({
        id: gamePath,
        name: title,
        path: gamePath,
        folder,
        source: directory,
        author: meta.author || "",
        description: meta.description || "",
        version: meta.version || "",
        cover: coverPath || null,
        icon: iconPath || null,
        favorite: Boolean(meta.favorite)
      });
    }
  }

  scan(directory, 0);
  return games;
}

function scanAllGames() {
  const seen = new Set();
  const games = [];
  const directories = getGameDirectories();

  for (const dir of directories) {
    for (const game of findGames(dir)) {
      const key = process.platform === "win32" ? path.resolve(game.path).toLowerCase() : path.resolve(game.path);
      if (!seen.has(key)) {
        seen.add(key);
        games.push(game);
      }
    }
  }

  games.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  console.info(`[BlockDrive] Biblioteca: ${games.length} jogo(s) em ${directories.length} pasta(s) encontrada(s).`);
  return games;
}

function createGameWindow(gamePath) {
  if (!fs.existsSync(gamePath)) {
    throw new Error("Jogo não encontrado.");
  }

  if (gameWindow && !gameWindow.isDestroyed()) {
    gameWindow.focus();
    return;
  }

  mainWindow.hide();

  gameWindow = new BrowserWindow({
    show: false,
    backgroundColor: "#000000",
    fullscreen: true,
    kiosk: true,
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "game-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: true
    }
  });

  gameWindow.setFullScreen(true);

  // Limita a taxa de composição da janela do jogo para reduzir carga de CPU/GPU.
  // O valor é configurável pelo usuário (30/45/60 FPS).
  try {
    const fps = Number(global.gameFps) || DEFAULT_GAME_FPS;
    gameWindow.webContents.setFrameRate(Math.max(30, Math.min(60, fps)));
  } catch (err) {
    console.warn("Não foi possível aplicar limite de FPS:", err);
  }

  // Esc fecha o jogo e devolve ao launcher.
  // Também bloqueia atalhos do navegador/DevTools dentro do jogo.
  // Isso NÃO substitui o quiosque do SO para atalhos do kernel.
  gameWindow.webContents.on("before-input-event", (event, input) => {
    const key = String(input.key || "").toLowerCase();
    const mods = new Set(input.modifiers || []);
    const blockedDevtools = key === "f12" || (mods.has("control") && mods.has("shift") && key === "i");
    const blockedTerminal = mods.has("control") && mods.has("alt") && key === "t";
    const blockedWindowClose = mods.has("alt") && key === "f4";
    if (input.type === "keyDown" && (key === "escape" || blockedDevtools || blockedTerminal || blockedWindowClose)) {
      event.preventDefault();
      if (key === "escape" && gameWindow && !gameWindow.isDestroyed()) gameWindow.close();
    }
  });

  gameWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  gameWindow.webContents.on("will-navigate", (event) => { event.preventDefault(); });
  gameWindow.webContents.on("context-menu", (event) => event.preventDefault());

  gameWindow.webContents.once("did-finish-load", () => {
    const hotkey = global.exitHotkey || DEFAULT_EXIT_HOTKEY;
    gameWindow.webContents.send("game-exit-hotkey", hotkey);
  });

  gameWindow.once("ready-to-show", () => {
    gameWindow.show();
    gameWindow.focus();
  });

  gameWindow.on("closed", () => {
    gameWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.setFullScreen(true);
      mainWindow.focus();
      mainWindow.webContents.send("game-closed");
      mainWindow.webContents.send("gamepad-resume");
    }
  });

  gameWindow.loadFile(gamePath).catch((err) => {
    console.error("Erro ao abrir jogo:", err);
    if (gameWindow && !gameWindow.isDestroyed()) gameWindow.close();
  });
}

function sanitizeGameName(name) {
  return String(name || "Jogo")
    .replace(/[\\/:*?"<>|\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 120) || "Jogo";
}

function getManagedGamesDirectory() {
  const dir = path.join(app.getPath("home"), "BlockDrive", "games");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function isPathInside(parentPath, childPath) {
  const relative = path.relative(parentPath, childPath);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function getManagedGames() {
  const root = getManagedGamesDirectory();
  return findGames(root).map(game => ({
    name: game.name,
    path: game.path,
    folder: game.folder,
    version: game.version || ""
  }));
}

async function removeManagedGame(gamePath) {
  const rootPath = getManagedGamesDirectory();
  let rootReal;
  let gameReal;
  let folderReal;

  try {
    rootReal = fs.realpathSync(rootPath);
    gameReal = fs.realpathSync(path.resolve(String(gamePath || "")));
    if (!/\.html?$/i.test(gameReal) || !isPathInside(rootReal, gameReal)) {
      return { success: false, reason: "outside-library" };
    }
    if (!fs.statSync(gameReal).isFile()) return { success: false, reason: "not-a-game-file" };
    folderReal = fs.realpathSync(path.dirname(gameReal));
    if (folderReal !== rootReal && !isPathInside(rootReal, folderReal)) {
      return { success: false, reason: "outside-library" };
    }
  } catch {
    return { success: false, reason: "not-found" };
  }

  const targetPath = folderReal === rootReal ? gameReal : folderReal;
  const displayName = targetPath === gameReal
    ? path.parse(gameReal).name
    : (path.basename(folderReal) || path.parse(gameReal).name);

  try {
    const currentRoot = fs.realpathSync(rootPath);
    const currentTarget = fs.realpathSync(targetPath);
    if (currentRoot !== rootReal || !isPathInside(currentRoot, currentTarget) || currentTarget === currentRoot) {
      return { success: false, reason: "path-changed" };
    }
    const stat = fs.statSync(currentTarget);
    if (stat.isDirectory()) fs.rmSync(currentTarget, { recursive: true, force: false });
    else fs.unlinkSync(currentTarget);
    return { success: true, name: displayName, deletedPath: currentTarget };
  } catch (err) {
    console.error("Falha ao remover jogo gerenciado:", err);
    return { success: false, reason: "delete-failed", error: err.message || "Erro desconhecido." };
  }
}

async function prepareGameFromHtml(options = {}) {
  const sourceHtml = await validatePickerFile(options.sourceHtml, [".html", ".htm"]);
  if (!sourceHtml) return { success: false, error: "Selecione um arquivo HTML válido em uma unidade permitida." };

  const originalName = path.basename(sourceHtml, path.extname(sourceHtml));
  const gameName = sanitizeGameName(originalName);
  const gamesRoot = getManagedGamesDirectory();
  const targetDir = path.join(gamesRoot, gameName);
  const exists = fs.existsSync(targetDir);

  if (options.checkOnly) return { success: true, needsOverwrite: exists, name: gameName };
  if (exists && !options.overwrite) return { success: false, needsOverwrite: true, name: gameName };

  const sourceImage = options.coverPath
    ? await validatePickerFile(options.coverPath, [".png", ".jpg", ".jpeg", ".webp", ".gif"])
    : null;
  if (options.coverPath && !sourceImage) {
    return { success: false, error: "A imagem selecionada não é válida ou está fora das unidades permitidas." };
  }

  const metadata = {
    title: originalName,
    version: "1.0",
    entry: "game.html"
  };

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    const targetHtml = path.join(targetDir, "game.html");
    fs.copyFileSync(sourceHtml, targetHtml);

    if (sourceImage) {
      const ext = path.extname(sourceImage).toLowerCase();
      const targetImage = path.join(targetDir, `cover${ext}`);
      fs.copyFileSync(sourceImage, targetImage);
      metadata.cover = `cover${ext}`;
    } else if (exists) {
      const oldMetadata = readJson(path.join(targetDir, "game.json"));
      if (oldMetadata && typeof oldMetadata.cover === "string") {
        const previousCover = path.join(targetDir, path.basename(oldMetadata.cover));
        try {
          if (fs.statSync(previousCover).isFile()) metadata.cover = path.basename(previousCover);
        } catch {}
      }
    }

    fs.writeFileSync(path.join(targetDir, "game.json"), JSON.stringify(metadata, null, 2) + "\n", "utf8");
    return { success: true, name: gameName, folder: targetDir };
  } catch (err) {
    console.error("Falha ao preparar jogo:", err);
    return { success: false, error: err.message || "Não foi possível preparar o jogo." };
  }
}

ipcMain.handle("get-games", () => scanAllGames());
ipcMain.handle("get-managed-games", () => getManagedGames());
ipcMain.handle("remove-managed-game", (_event, gamePath) => removeManagedGame(gamePath));
ipcMain.handle("prepare-game", (_event, options) => prepareGameFromHtml(options));
ipcMain.handle("files-get-roots", () => getFileRoots());
ipcMain.handle("files-list-directory", (_event, targetPath, mode) => listFileDirectory(targetPath, mode));

ipcMain.handle("launch-game", (_event, gamePath) => {
  createGameWindow(gamePath);
  return true;
});

ipcMain.handle("refresh-games", () => scanAllGames());

ipcMain.handle("toggle-launcher-fullscreen", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});

ipcMain.handle("get-launcher-fullscreen", () => {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen());
});

ipcMain.handle("quit-app", () => performSystemAction("quit"));
ipcMain.handle("restart-system", () => performSystemAction("reboot"));
ipcMain.handle("shutdown-system", () => performSystemAction("shutdown"));

ipcMain.handle("get-autostart", () => {
  if (!app.isPackaged) return false;
  if (process.platform === "win32") {
    try { return Boolean(app.getLoginItemSettings().openAtLogin); } catch { return false; }
  }
  if (process.platform !== "linux") return false;
  const preference = readAutostartPreference();
  const exists = fs.existsSync(autostartDesktopPath());
  return preference === null ? exists : (preference && exists);
});

ipcMain.handle("set-autostart", (_event, enabled) => setAutostart(Boolean(enabled)));

ipcMain.handle("get-exit-hotkey", () => global.exitHotkey || DEFAULT_EXIT_HOTKEY);

ipcMain.handle("get-game-fps", () => global.gameFps || DEFAULT_GAME_FPS);
ipcMain.handle("get-thermal-control", () => global.thermalControl !== false);
ipcMain.handle("set-thermal-control", (_event, enabled) => { global.thermalControl = Boolean(enabled); thermalHotCount = 0; applyThermalControl(); return global.thermalControl; });
ipcMain.handle("get-thermal-status", () => lastThermal);

ipcMain.handle("set-game-fps", (_event, fps) => {
  const value = [30, 45, 60].includes(Number(fps)) ? Number(fps) : DEFAULT_GAME_FPS;
  global.gameFps = value;
  if (gameWindow && !gameWindow.isDestroyed()) {
    try { gameWindow.webContents.setFrameRate(value); } catch {}
  }
  applyThermalControl();
  return value;
});

ipcMain.handle("set-exit-hotkey", (_event, hotkey) => {
  const value = String(hotkey || DEFAULT_EXIT_HOTKEY).slice(0, 30);
  global.exitHotkey = value;
  if (gameWindow && !gameWindow.isDestroyed()) {
    gameWindow.webContents.send("game-exit-hotkey", value);
  }
  return value;
});

ipcMain.on("game-exit-request", (_event, reason) => {
  if (gameWindow && !gameWindow.isDestroyed()) {
    console.log(`Saída do jogo solicitada por ${reason}`);
    gameWindow.close();
  }
});

app.whenReady().then(() => {
  if (process.platform === "win32") app.setAppUserModelId("com.blockdrive.launcher");
  global.exitHotkey = DEFAULT_EXIT_HOTKEY;
  global.gameFps = DEFAULT_GAME_FPS;
  global.thermalControl = DEFAULT_THERMAL_CONTROL;
  // Em instalação nova, habilita o autostart uma única vez. Depois disso, a escolha
  // do usuário é respeitada e não é recriada ao abrir o programa.
  if (app.isPackaged && ["linux", "win32"].includes(process.platform) && readAutostartPreference() === null) {
    setAutostart(true);
  }
  registerAppShortcuts();
  createMainWindow();
  startThermalMonitor();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on("will-quit", () => {
  unregisterAppShortcuts();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
