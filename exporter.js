"use strict";

const IMAGE_EXTENSIONS = new Set([
  "avif",
  "bmp",
  "gif",
  "heic",
  "heif",
  "jpeg",
  "jpg",
  "png",
  "tif",
  "tiff",
  "webp"
]);

const VIDEO_EXTENSIONS = new Set([
  "3g2",
  "3gp",
  "avi",
  "m4v",
  "mkv",
  "mov",
  "mp4",
  "mpeg",
  "mpg",
  "webm"
]);

const dom = {
  chooseSource: document.querySelector("#chooseSource"),
  chooseDestination: document.querySelector("#chooseDestination"),
  startExport: document.querySelector("#startExport"),
  sourcePath: document.querySelector("#sourcePath"),
  destinationPath: document.querySelector("#destinationPath"),
  includeImages: document.querySelector("#includeImages"),
  includeVideos: document.querySelector("#includeVideos"),
  preserveFolders: document.querySelector("#preserveFolders"),
  writeReport: document.querySelector("#writeReport"),
  statusText: document.querySelector("#statusText"),
  countBadge: document.querySelector("#countBadge"),
  progressBar: document.querySelector("#progressBar"),
  foundCount: document.querySelector("#foundCount"),
  copiedCount: document.querySelector("#copiedCount"),
  skippedCount: document.querySelector("#skippedCount"),
  errorCount: document.querySelector("#errorCount"),
  activityLog: document.querySelector("#activityLog")
};

const state = {
  sourceHandle: null,
  destinationHandle: null,
  sourceName: "",
  destinationName: "",
  isExporting: false,
  totals: {
    found: 0,
    copied: 0,
    skipped: 0,
    errors: 0
  }
};

init();

function init() {
  if (!supportsDirectoryPicker()) {
    dom.statusText.textContent = "Chrome's folder picker is required for local exports.";
    dom.chooseSource.disabled = true;
    dom.chooseDestination.disabled = true;
    dom.startExport.disabled = true;
    addLog("Folder picker unavailable in this browser.");
    return;
  }

  restorePreferences();
  dom.chooseSource.addEventListener("click", () => chooseFolder("source"));
  dom.chooseDestination.addEventListener("click", () => chooseFolder("destination"));
  dom.startExport.addEventListener("click", startExport);

  [
    dom.includeImages,
    dom.includeVideos,
    dom.preserveFolders,
    dom.writeReport
  ].forEach((input) => {
    input.addEventListener("change", () => {
      savePreferences();
      updateReadyState();
    });
  });
}

function supportsDirectoryPicker() {
  return typeof window.showDirectoryPicker === "function";
}

async function restorePreferences() {
  const defaults = {
    includeImages: true,
    includeVideos: true,
    preserveFolders: true,
    writeReport: true
  };

  const stored = await getStoredPreferences(defaults);
  dom.includeImages.checked = Boolean(stored.includeImages);
  dom.includeVideos.checked = Boolean(stored.includeVideos);
  dom.preserveFolders.checked = Boolean(stored.preserveFolders);
  dom.writeReport.checked = Boolean(stored.writeReport);
  updateReadyState();
}

function savePreferences() {
  chrome.storage.local.set({
    includeImages: dom.includeImages.checked,
    includeVideos: dom.includeVideos.checked,
    preserveFolders: dom.preserveFolders.checked,
    writeReport: dom.writeReport.checked
  });
}

function getStoredPreferences(defaults) {
  return new Promise((resolve) => {
    chrome.storage.local.get(defaults, (stored) => resolve(stored));
  });
}

async function chooseFolder(kind) {
  try {
    const mode = kind === "destination" ? "readwrite" : "read";
    const handle = await window.showDirectoryPicker({ mode });

    if (kind === "source") {
      state.sourceHandle = handle;
      state.sourceName = handle.name;
      dom.sourcePath.value = handle.name;
      addLog(`Source selected: ${handle.name}`);
    } else {
      state.destinationHandle = handle;
      state.destinationName = handle.name;
      dom.destinationPath.value = handle.name;
      addLog(`Destination selected: ${handle.name}`);
    }

    updateReadyState();
  } catch (error) {
    if (error.name !== "AbortError") {
      addLog(`Folder selection failed: ${error.message}`);
    }
  }
}

function updateReadyState() {
  const hasMediaType = dom.includeImages.checked || dom.includeVideos.checked;
  const ready = Boolean(state.sourceHandle && state.destinationHandle && hasMediaType && !state.isExporting);
  dom.startExport.disabled = !ready;

  if (!hasMediaType) {
    dom.statusText.textContent = "Select at least one media type.";
  } else if (!state.sourceHandle || !state.destinationHandle) {
    dom.statusText.textContent = "Select a source and destination folder.";
  } else if (!state.isExporting) {
    dom.statusText.textContent = "Ready to export.";
  }
}

async function startExport() {
  if (!state.sourceHandle || !state.destinationHandle || state.isExporting) {
    return;
  }

  state.isExporting = true;
  resetTotals();
  updateReadyState();
  setProgress(0);
  dom.activityLog.replaceChildren();
  addLog("Scanning source folder.");

  try {
    await verifyPermissions();

    const mediaItems = [];
    const skipped = [];

    for await (const item of walkDirectory(state.sourceHandle)) {
      const mediaType = await getMediaType(item.file);

      if (shouldExportType(mediaType)) {
        mediaItems.push({ ...item, mediaType });
      } else if (mediaType) {
        skipped.push({ path: item.relativePath.join("/"), reason: "Media type disabled" });
      }
    }

    state.totals.found = mediaItems.length;
    state.totals.skipped = skipped.length;
    renderTotals();
    dom.countBadge.textContent = `${mediaItems.length} ${mediaItems.length === 1 ? "file" : "files"}`;

    if (mediaItems.length === 0) {
      dom.statusText.textContent = "No matching media files found.";
      addLog("No matching media files found.");
      return;
    }

    const exportFolder = await createExportFolder(state.destinationHandle);
    const copied = [];
    const errors = [];

    for (let index = 0; index < mediaItems.length; index += 1) {
      const item = mediaItems[index];
      const result = await copyMediaItem(exportFolder, item);

      if (result.ok) {
        state.totals.copied += 1;
        copied.push(result.entry);
        addLog(`Copied ${result.entry.outputPath}`);
      } else {
        state.totals.errors += 1;
        errors.push(result.entry);
        addLog(`Failed ${item.relativePath.join("/")}: ${result.entry.error}`);
      }

      renderTotals();
      setProgress((index + 1) / mediaItems.length);
    }

    if (dom.writeReport.checked) {
      await writeReport(exportFolder, {
        sourceFolder: state.sourceName,
        destinationFolder: state.destinationName,
        createdAt: new Date().toISOString(),
        options: {
          includeImages: dom.includeImages.checked,
          includeVideos: dom.includeVideos.checked,
          preserveFolders: dom.preserveFolders.checked
        },
        totals: { ...state.totals },
        copied,
        skipped,
        errors
      });
      addLog("Created export-report.json.");
    }

    dom.statusText.textContent = `Export complete: ${state.totals.copied} copied.`;
  } catch (error) {
    state.totals.errors += 1;
    renderTotals();
    dom.statusText.textContent = "Export stopped.";
    addLog(`Export stopped: ${error.message}`);
  } finally {
    state.isExporting = false;
    updateReadyState();
  }
}

async function verifyPermissions() {
  const sourcePermission = await state.sourceHandle.requestPermission({ mode: "read" });
  if (sourcePermission !== "granted") {
    throw new Error("Source folder permission was not granted.");
  }

  const destinationPermission = await state.destinationHandle.requestPermission({ mode: "readwrite" });
  if (destinationPermission !== "granted") {
    throw new Error("Destination folder permission was not granted.");
  }
}

async function* walkDirectory(directoryHandle, relativePath = []) {
  for await (const [name, handle] of directoryHandle.entries()) {
    const nextPath = [...relativePath, name];

    if (handle.kind === "directory") {
      yield* walkDirectory(handle, nextPath);
    } else if (handle.kind === "file") {
      const file = await handle.getFile();
      yield {
        file,
        handle,
        relativePath: nextPath
      };
    }
  }
}

async function getMediaType(file) {
  const extension = getExtension(file.name);
  const mimeType = file.type || "";

  if (IMAGE_EXTENSIONS.has(extension) || mimeType.startsWith("image/")) {
    return "image";
  }

  if (VIDEO_EXTENSIONS.has(extension) || mimeType.startsWith("video/")) {
    return "video";
  }

  return sniffMediaType(file);
}

async function sniffMediaType(file) {
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());

  if (bytes.length >= 4) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image";
    }

    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return "image";
    }

    if (String.fromCharCode(...bytes.slice(0, 4)) === "GIF8") {
      return "image";
    }

    if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
      return "image";
    }
  }

  if (bytes.length >= 12) {
    const riff = String.fromCharCode(...bytes.slice(0, 4));
    const webp = String.fromCharCode(...bytes.slice(8, 12));

    if (riff === "RIFF" && webp === "WEBP") {
      return "image";
    }

    const boxType = String.fromCharCode(...bytes.slice(4, 8));
    const brand = String.fromCharCode(...bytes.slice(8, 12)).trim();

    if (boxType === "ftyp") {
      if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) {
        return "image";
      }

      return "video";
    }
  }

  return "";
}

function getExtension(fileName) {
  const parts = fileName.toLowerCase().split(".");
  return parts.length > 1 ? parts.pop() : "";
}

function shouldExportType(mediaType) {
  if (mediaType === "image") {
    return dom.includeImages.checked;
  }

  if (mediaType === "video") {
    return dom.includeVideos.checked;
  }

  return false;
}

async function createExportFolder(destinationHandle) {
  const folderName = `Snapchat Export ${formatFolderTimestamp(new Date())}`;
  return destinationHandle.getDirectoryHandle(folderName, { create: true });
}

async function copyMediaItem(exportFolder, item) {
  try {
    const outputPathParts = buildOutputPath(item);
    const fileName = outputPathParts.pop();
    const outputDirectory = await ensureDirectory(exportFolder, outputPathParts);
    const safeFileName = await getAvailableFileName(outputDirectory, fileName);
    const outputFileHandle = await outputDirectory.getFileHandle(safeFileName, { create: true });
    const writable = await outputFileHandle.createWritable();

    await writable.write(item.file);
    await writable.close();

    return {
      ok: true,
      entry: {
        inputPath: item.relativePath.join("/"),
        outputPath: [...outputPathParts, safeFileName].join("/"),
        mediaType: item.mediaType,
        size: item.file.size,
        lastModified: new Date(item.file.lastModified).toISOString()
      }
    };
  } catch (error) {
    return {
      ok: false,
      entry: {
        inputPath: item.relativePath.join("/"),
        mediaType: item.mediaType,
        error: error.message
      }
    };
  }
}

function buildOutputPath(item) {
  if (dom.preserveFolders.checked && item.relativePath.length > 1) {
    return item.relativePath.map(sanitizePathSegment);
  }

  const typeFolder = item.mediaType === "video" ? "Videos" : "Images";
  return [typeFolder, sanitizePathSegment(item.file.name)];
}

async function ensureDirectory(rootHandle, pathParts) {
  let currentHandle = rootHandle;

  for (const part of pathParts) {
    currentHandle = await currentHandle.getDirectoryHandle(part, { create: true });
  }

  return currentHandle;
}

async function getAvailableFileName(directoryHandle, preferredName) {
  const cleanName = sanitizePathSegment(preferredName);

  try {
    await directoryHandle.getFileHandle(cleanName);
  } catch (error) {
    if (error.name === "NotFoundError") {
      return cleanName;
    }

    throw error;
  }

  const extensionIndex = cleanName.lastIndexOf(".");
  const baseName = extensionIndex > 0 ? cleanName.slice(0, extensionIndex) : cleanName;
  const extension = extensionIndex > 0 ? cleanName.slice(extensionIndex) : "";

  for (let counter = 2; counter < 10000; counter += 1) {
    const candidate = `${baseName}-${counter}${extension}`;

    try {
      await directoryHandle.getFileHandle(candidate);
    } catch (error) {
      if (error.name === "NotFoundError") {
        return candidate;
      }

      throw error;
    }
  }

  throw new Error(`Could not create a unique name for ${cleanName}.`);
}

function sanitizePathSegment(value) {
  const cleaned = value
    .replace(/[<>:"\\|?*\u0000-\u001F]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);

  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "untitled";
  }

  return cleaned;
}

async function writeReport(exportFolder, report) {
  const reportHandle = await exportFolder.getFileHandle("export-report.json", { create: true });
  const writable = await reportHandle.createWritable();

  await writable.write(JSON.stringify(report, null, 2));
  await writable.close();
}

function formatFolderTimestamp(date) {
  const pad = (value) => String(value).padStart(2, "0");

  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate())
  ].join("-") + " " + [
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join("-");
}

function resetTotals() {
  state.totals = {
    found: 0,
    copied: 0,
    skipped: 0,
    errors: 0
  };
  renderTotals();
}

function renderTotals() {
  dom.foundCount.textContent = String(state.totals.found);
  dom.copiedCount.textContent = String(state.totals.copied);
  dom.skippedCount.textContent = String(state.totals.skipped);
  dom.errorCount.textContent = String(state.totals.errors);
}

function setProgress(value) {
  const percent = Math.max(0, Math.min(100, Math.round(value * 100)));
  dom.progressBar.style.width = `${percent}%`;
}

function addLog(message) {
  const item = document.createElement("li");
  const time = document.createElement("time");
  const text = document.createElement("span");

  time.dateTime = new Date().toISOString();
  time.textContent = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
  text.textContent = message;

  item.append(time, text);
  dom.activityLog.prepend(item);

  while (dom.activityLog.children.length > 80) {
    dom.activityLog.lastElementChild.remove();
  }
}
