const fileInput = document.getElementById("file");
const drop = document.getElementById("drop");
const runBtn = document.getElementById("run");
const clearBtn = document.getElementById("clear");
const copyBtn = document.getElementById("copy");
const dlBtn = document.getElementById("download");

const statusEl = document.getElementById("status");
const fillEl = document.getElementById("fill");

const outEl = document.getElementById("out");
const rawTextEl = document.getElementById("rawText");
const countEl = document.getElementById("count");

const dedupeEl = document.getElementById("dedupe");
const lowerEl = document.getElementById("lowercase");
const strictEl = document.getElementById("strict");
const langEl = document.getElementById("lang");

let mode = "raw"; // raw | at | link
let lastUsernames = [];

// ---------- helpers ----------
function setStatus(msg) { statusEl.textContent = msg; }
function setProgress(pct) { fillEl.style.width = `${Math.max(0, Math.min(100, pct))}%`; }

function normalizeHandle(h, toLower=true) {
  // Clean common OCR noise around dots/underscores
  let s = h.trim();
  s = s.replace(/^@+/, "");           // remove leading @
  s = s.replace(/[“”"']/g, "");       // quotes
  s = s.replace(/\s+/g, "");          // spaces
  s = s.replace(/,+$/g, "");          // trailing commas
  if (toLower) s = s.toLowerCase();
  return s;
}

function render(usernames) {
  lastUsernames = usernames;

  let lines = usernames.map(u => {
    if (mode === "at") return `@${u}`;
    if (mode === "link") return `https://instagram.com/${u}`;
    return u;
  });

  outEl.value = lines.join("\n");
  countEl.textContent = `${usernames.length} usernames`;
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function uniq(arr) {
  const seen = new Set();
  const out = [];
  for (const x of arr) {
    if (!seen.has(x)) { seen.add(x); out.push(x); }
  }
  return out;
}

// ---------- username extraction ----------
function extractUsernamesFromText(text, strictness = "strict") {
  // IG handles: letters, numbers, underscores, dots; 1..30 chars.
  // We'll match sequences that look like handles and then clean them.

  const raw = text
    .replace(/\u200b/g, "") // zero-width
    .replace(/\r/g, "\n");

  // Strict: must start with letter/number, only [a-z0-9._], length 1-30
  const strictRe = /\b[a-zA-Z0-9][a-zA-Z0-9._]{0,29}\b/g;

  // Relaxed: allow OCR to insert weird separators, we’ll clean them later
  // This captures more and you’ll get a few extra false positives.
  const relaxedRe = /\b[@]?[a-zA-Z0-9][a-zA-Z0-9._\-\s]{1,40}\b/g;

  const re = (strictness === "relaxed") ? relaxedRe : strictRe;
  const matches = raw.match(re) || [];

  let handles = matches.map(m => {
    let s = m;

    if (strictness === "relaxed") {
      s = s.replace(/\s+/g, "");   // remove spaces inserted by OCR
      s = s.replace(/-/g, ".");    // common OCR confusion
    }

    s = normalizeHandle(s, lowerEl.checked);

    // Remove leading/trailing dots/underscores (often OCR artifacts)
    s = s.replace(/^[._]+/, "").replace(/[._]+$/, "");

    return s;
  });

  // Validate as Instagram handle format (final filter)
  handles = handles.filter(h => /^[a-z0-9][a-z0-9._]{0,29}$/.test(h));

  // Optional dedupe
  if (dedupeEl.checked) handles = uniq(handles);

  return handles;
}

// ---------- image preprocessing (important for OCR accuracy) ----------
async function preprocessImageToDataURL(file) {
  const img = await createImageBitmap(file);

  // Scale up for better OCR
  const scale = 2; // increase to 3 if text is small (slower)
  const w = img.width * scale;
  const h = img.height * scale;

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  // Draw scaled
  ctx.drawImage(img, 0, 0, w, h);

  // Convert to grayscale + increase contrast
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Simple contrast stretch
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i+1], b = data[i+2];
    // luminance
    let y = 0.299*r + 0.587*g + 0.114*b;

    // contrast (tweak if needed)
    y = (y - 128) * 1.25 + 128;

    // clamp
    y = Math.max(0, Math.min(255, y));

    data[i] = data[i+1] = data[i+2] = y;
    // alpha unchanged
  }

  ctx.putImageData(imgData, 0, 0);

  // Return as PNG
  return canvas.toDataURL("image/png");
}

// ---------- OCR pipeline ----------
async function ocrMany(files) {
  if (!files.length) return { text: "", usernames: [] };

  setProgress(0);
  setStatus(`Preparing ${files.length} images...`);

  // Create worker once (much faster than per-image)
  const worker = await Tesseract.createWorker(langEl.value);

  try {
    // Whitelist characters -> improves precision for IG handles
    await worker.setParameters({
      tessedit_char_whitelist: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._@",
      preserve_interword_spaces: "1",
    });

    let allText = "";
    for (let i = 0; i < files.length; i++) {
      const pct = Math.round((i / files.length) * 100);
      setProgress(pct);
      setStatus(`OCR ${i+1}/${files.length}...`);

      const dataURL = await preprocessImageToDataURL(files[i]);
      const { data } = await worker.recognize(dataURL);
      allText += "\n" + (data.text || "");
    }

    setProgress(100);
    setStatus("Extracting usernames...");

    const usernames = extractUsernamesFromText(allText, strictEl.value);
    return { text: allText.trim(), usernames };
  } finally {
    await worker.terminate();
  }
}

// ---------- UI events ----------
drop.addEventListener("click", () => fileInput.click());

drop.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.style.borderColor = "#4b63c9";
});
drop.addEventListener("dragleave", () => {
  drop.style.borderColor = "#2e3a66";
});
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.style.borderColor = "#2e3a66";
  const files = Array.from(e.dataTransfer.files || []).filter(f => f.type.startsWith("image/"));
  fileInput.files = fileListFromArray(files);
  setStatus(`${files.length} images selected.`);
});

document.addEventListener("paste", (e) => {
  const items = Array.from(e.clipboardData?.items || []);
  const imgs = items
    .filter(it => it.type.startsWith("image/"))
    .map(it => it.getAsFile())
    .filter(Boolean);
  if (imgs.length) {
    fileInput.files = fileListFromArray(imgs);
    setStatus(`${imgs.length} pasted image(s) ready.`);
  }
});

function fileListFromArray(files) {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  return dt.files;
}

runBtn.addEventListener("click", async () => {
  const files = Array.from(fileInput.files || []);
  if (!files.length) {
    setStatus("Please select images first.");
    return;
  }

  runBtn.disabled = true;
  clearBtn.disabled = true;
  setStatus("Starting OCR...");
  outEl.value = "";
  rawTextEl.value = "";

  try {
    const { text, usernames } = await ocrMany(files);
    rawTextEl.value = text;
    render(usernames);

    if (!usernames.length) {
      setStatus("Done, but no usernames detected. Try Relaxed mode or clearer screenshots.");
    } else {
      setStatus(`Done! Found ${usernames.length} username(s).`);
    }
  } catch (err) {
    console.error(err);
    setStatus("Error during OCR. Check console for details.");
  } finally {
    runBtn.disabled = false;
    clearBtn.disabled = false;
  }
});

clearBtn.addEventListener("click", () => {
  fileInput.value = "";
  outEl.value = "";
  rawTextEl.value = "";
  lastUsernames = [];
  setProgress(0);
  setStatus("Cleared.");
  countEl.textContent = "0 usernames";
});

copyBtn.addEventListener("click", async () => {
  const text = outEl.value.trim();
  if (!text) return setStatus("Nothing to copy.");
  await navigator.clipboard.writeText(text);
  setStatus("Copied to clipboard.");
});

dlBtn.addEventListener("click", () => {
  const text = outEl.value.trim();
  if (!text) return setStatus("Nothing to download.");
  downloadText(`ig_usernames_${mode}.txt`, text + "\n");
  setStatus("Downloaded.");
});

// Mode switch
document.querySelectorAll(".seg-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".seg-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    mode = btn.dataset.mode;
    render(lastUsernames);
  });
});
