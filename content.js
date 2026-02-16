let frame = null;
let wrapper = null;
let dragging = false;
let hiddenElements = [];
let overlayContainer = null;

const LANGS = [
  { code: "auto", name: "Otomatik" },
  { code: "en", name: "İngilizce" },
  { code: "tr", name: "Türkçe" },
  { code: "de", name: "Almanca" },
  { code: "fr", name: "Fransızca" },
  { code: "es", name: "İspanyolca" },
  { code: "ar", name: "Arapça" },
  { code: "ru", name: "Rusça" },
  { code: "zh", name: "Çince" },
  { code: "ja", name: "Japonca" },
];
let resizing = false;
let scrollHandler = null;

function restoreHiddenElements() {
  try {
    hiddenElements.forEach((el) => {
      if (el && el.isConnected && el.style) el.style.visibility = "";
    });
  } catch (_) {}
  hiddenElements = [];
}

function getTextBlocksInFrame(rect) {
  if (!frame || !wrapper) return [];
  wrapper.style.visibility = "hidden";
  wrapper.style.pointerEvents = "none";

  const frameLeft = rect.left;
  const frameTop = rect.top;
  const frameRight = rect.left + rect.width;
  const frameBottom = rect.top + rect.height;

  const blocks = [];
  const seen = new Set();
  const MAX_NODES = 5000;
  const MAX_BLOCKS = 50;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);

  let nodeCount = 0;
  let node;
  while ((node = walker.nextNode()) && nodeCount < MAX_NODES && blocks.length < MAX_BLOCKS) {
    nodeCount++;
    const text = node.textContent?.trim();
    if (!text || text.length < 1) continue;

    const parent = node.parentElement;
    if (!parent || seen.has(parent)) continue;
    if (parent.closest?.("#floating-frame") || parent.closest?.("#floating-frame-wrapper")) continue;
    if (["script", "style", "noscript", "body", "html"].includes((parent.tagName || "").toLowerCase())) continue;

    const elRect = parent.getBoundingClientRect();
    const overlapLeft = Math.max(frameLeft, elRect.left);
    const overlapTop = Math.max(frameTop, elRect.top);
    const overlapRight = Math.min(frameRight, elRect.right);
    const overlapBottom = Math.min(frameBottom, elRect.bottom);
    if (overlapRight <= overlapLeft || overlapBottom <= overlapTop) continue;
    const overlapW = overlapRight - overlapLeft;
    const overlapH = overlapBottom - overlapTop;
    const overlapArea = overlapW * overlapH;
    const elArea = elRect.width * elRect.height;
    if (elArea > 0 && overlapArea < elArea * 0.5) continue;
    const centerX = elRect.left + elRect.width / 2;
    const centerY = elRect.top + elRect.height / 2;
    if (centerX < frameLeft || centerX > frameRight || centerY < frameTop || centerY > frameBottom) continue;

    seen.add(parent);
    const cs = window.getComputedStyle(parent);
    const clipRect = {
      left: overlapLeft,
      top: overlapTop,
      right: overlapRight,
      bottom: overlapBottom,
      width: overlapW,
      height: overlapH,
    };
    blocks.push({
      el: parent,
      text: (parent.innerText || parent.textContent || "").trim(),
      rect: { ...elRect },
      clipRect,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      fontStyle: cs.fontStyle,
      textAlign: cs.textAlign || "left",
      lineHeight: cs.lineHeight,
      letterSpacing: cs.letterSpacing,
      wordSpacing: cs.wordSpacing,
      fontFamily: cs.fontFamily,
      whiteSpace: cs.whiteSpace,
      color: cs.color,
      padding: cs.padding,
      paddingTop: cs.paddingTop,
      paddingLeft: cs.paddingLeft,
      textTransform: cs.textTransform,
      direction: cs.direction,
    });
  }

  wrapper.style.visibility = "";
  wrapper.style.pointerEvents = "";
  return blocks.sort((a, b) => a.rect.top - b.rect.top);
}

function scaleFontToFit(overlay, text, maxW, maxH, baseFontSize) {
  if (maxW < 1 || maxH < 1) return;
  let fs = Math.min(72, parseFloat(baseFontSize) || 14);
  overlay.style.fontSize = fs + "px";
  overlay.textContent = text;
  overlay.style.overflow = "hidden";
  let iterations = 0;
  while (fs > 6 && iterations < 50 && (overlay.scrollHeight > maxH || overlay.scrollWidth > maxW)) {
    fs -= 1;
    overlay.style.fontSize = fs + "px";
    iterations++;
  }
}

async function translateText(text, from, to) {
  if (!text) return "";
  if (from !== "auto" && from === to) return text;
  const q = text.slice(0, 500);
  const src = from === "auto" ? "auto" : from;
  try {
    const r = await fetch("https://translate.argosopentech.com/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q, source: src, target: to }),
    });
    if (r.ok) {
      const j = await r.json();
      if (j?.translatedText) return j.translatedText;
    }
  } catch (_) {}
  try {
    const enc = encodeURIComponent(q);
    const r = await fetch(`https://api.mymemory.translated.net/get?q=${enc}&langpair=${src === "auto" ? "en" : src}|${to}`);
    const j = await r.json();
    return j.responseData?.translatedText || text;
  } catch (_) {}
  return text;
}

let lastDetected = "";
let translating = false;
let detecting = false;
let scrollThrottle = null;

function clearOverlays() {
  restoreHiddenElements();
  if (overlayContainer) {
    overlayContainer.remove();
    overlayContainer = null;
  }
}

function renderOverlays(blocks, frameRect) {
  clearOverlays();
  if (!blocks.length || !frame) return;

  overlayContainer = document.createElement("div");
  overlayContainer.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:10;overflow:hidden;";

  blocks.forEach((b) => {
    b.el.style.visibility = "hidden";
    hiddenElements.push(b.el);

    const cr = b.clipRect || b.rect;
    const relLeft = cr.left - frameRect.left;
    const relTop = cr.top - frameRect.top;
    const w = Math.max(1, cr.width || b.rect.width);
    const h = Math.max(1, cr.height || b.rect.height);

    const ov = document.createElement("div");
    ov.style.cssText = "position:absolute;box-sizing:border-box;overflow:hidden;white-space:pre-wrap;word-break:break-word;background:transparent;margin:0;border:none;";
    ov.style.left = relLeft + "px";
    ov.style.top = relTop + "px";
    ov.style.width = w + "px";
    ov.style.height = h + "px";
    ov.style.fontSize = b.fontSize;
    ov.style.fontWeight = b.fontWeight || "normal";
    ov.style.fontStyle = b.fontStyle || "normal";
    ov.style.fontFamily = b.fontFamily;
    ov.style.textAlign = b.textAlign;
    ov.style.lineHeight = b.lineHeight;
    ov.style.letterSpacing = b.letterSpacing || "normal";
    ov.style.wordSpacing = b.wordSpacing || "normal";
    ov.style.color = b.color || "#000";
    ov.style.whiteSpace = b.whiteSpace || "pre-wrap";
    ov.style.textTransform = b.textTransform || "none";
    ov.style.direction = b.direction || "ltr";
    if (b.padding) ov.style.padding = b.padding;
    ov.textContent = b.translated;
    scaleFontToFit(ov, b.translated, w, h, b.fontSize);
    overlayContainer.appendChild(ov);
  });

  frame.appendChild(overlayContainer);
}


async function runDetection() {
  if (!frame || dragging || resizing || detecting) return;
  detecting = true;
  try {
    const rect = frame.getBoundingClientRect();
    const blocks = getTextBlocksInFrame(rect);
    const withText = blocks.filter((b) => b.text.trim().length > 0);
    if (!withText.length) {
      clearOverlays();
      lastDetected = "";
      return;
    }

    const cacheKey = withText.slice(0, 20).map((b) => b.text.slice(0, 100)).join("\0") + "|" + (frame.dataset.srcLang || "auto") + "|" + (frame.dataset.tgtLang || "tr");
    if (cacheKey === lastDetected || translating) return;
    lastDetected = cacheKey;

    const src = frame.dataset.srcLang || "auto";
    const tgt = frame.dataset.tgtLang || "tr";
    translating = true;

    const toTranslate = withText.slice(0, 30);
    for (const b of toTranslate) {
      b.translated = await translateText(b.text, src, tgt) || b.text;
    }
    renderOverlays(toTranslate, rect);
  } catch (_) {
    clearOverlays();
  } finally {
    translating = false;
    detecting = false;
  }
}

let detectTimer = null;
function scheduleDetection(delay = 250) {
  clearTimeout(detectTimer);
  detectTimer = setTimeout(runDetection, delay);
}

function createFrame() {
  if (wrapper) {
    clearTimeout(detectTimer);
    detectTimer = null;
    clearOverlays();
    lastDetected = "";
    if (scrollHandler) {
      window.removeEventListener("scroll", scrollHandler);
    }
    wrapper.remove();
    wrapper = null;
    frame = null;
    overlayContainer = null;
    return;
  }

  wrapper = document.createElement("div");
  wrapper.id = "floating-frame-wrapper";
  wrapper.style.cssText = "position:fixed;left:100px;top:100px;z-index:2147483647;";

  const langRow = document.createElement("div");
  langRow.style.cssText = "position:absolute;left:8px;top:8px;display:flex;align-items:center;gap:6px;z-index:20;background:rgba(255,255,255,0.9);padding:4px 6px;border-radius:4px;";
  const srcSelect = document.createElement("select");
  const tgtSelect = document.createElement("select");
  [srcSelect, tgtSelect].forEach((s, i) => {
    s.style.cssText = "padding:4px 8px;font-size:12px;border:1px solid #1a73e8;border-radius:4px;background:rgba(255,255,255,0.95);color:#1a73e8;cursor:pointer;";
    LANGS.forEach((l) => {
      const o = document.createElement("option");
      o.value = l.code;
      o.textContent = l.name;
      s.appendChild(o);
    });
    if (i === 0) srcSelect.value = "auto";
    else tgtSelect.value = "tr";
    langRow.appendChild(s);
    if (i === 0) {
      const arrow = document.createElement("span");
      arrow.textContent = "→";
      arrow.style.cssText = "color:#1a73e8;font-size:14px;";
      langRow.appendChild(arrow);
    }
  });

  frame = document.createElement("div");
  frame.id = "floating-frame";
  Object.assign(frame.style, {
    position: "relative",
    width: "300px",
    height: "200px",
    border: "2px solid #1a73e8",
    borderRadius: "4px",
    background: "transparent",
    boxSizing: "border-box",
    zIndex: "2147483647",
    cursor: "move",
    userSelect: "none",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  });

  const header = document.createElement("div");
  header.style.cssText = "height:20px;background:transparent;cursor:move;display:flex;align-items:center;justify-content:flex-end;padding:0 6px;flex-shrink:0;";
  const close = document.createElement("button");
  close.textContent = "×";
  close.style.cssText = "background:none;border:none;font-size:18px;cursor:pointer;color:#1a73e8;line-height:1;padding:0 2px;";
  scrollHandler = () => {
    clearOverlays();
    if (scrollThrottle) return;
    scrollThrottle = true;
    scheduleDetection(400);
    setTimeout(() => { scrollThrottle = false; }, 600);
  };
  close.onclick = () => {
    clearOverlays();
    lastDetected = "";
    if (scrollHandler) window.removeEventListener("scroll", scrollHandler);
    wrapper?.remove();
    wrapper = null;
    frame = null;
    overlayContainer = null;
  };
  header.appendChild(close);
  frame.appendChild(header);

  frame.dataset.srcLang = "auto";
  frame.dataset.tgtLang = "tr";
  srcSelect.onchange = () => {
    frame.dataset.srcLang = srcSelect.value;
    lastDetected = "";
    scheduleDetection(100);
  };
  tgtSelect.onchange = () => {
    frame.dataset.tgtLang = tgtSelect.value;
    lastDetected = "";
    scheduleDetection(100);
  };

  let startX, startY, startLeft, startTop, startW, startH;
  let resizeEdge = "";

  header.addEventListener("mousedown", (e) => {
    if (e.target === close) return;
    dragging = true;
    lastDetected = "";
    clearOverlays();
    startX = e.clientX;
    startY = e.clientY;
    startLeft = parseFloat(wrapper.style.left);
    startTop = parseFloat(wrapper.style.top);
  });

  langRow.addEventListener("mousedown", (e) => {
    if (e.target.tagName === "SELECT") return;
    dragging = true;
    lastDetected = "";
    clearOverlays();
    startX = e.clientX;
    startY = e.clientY;
    startLeft = parseFloat(wrapper.style.left);
    startTop = parseFloat(wrapper.style.top);
  });

  frame.addEventListener("mousedown", (e) => {
    if (e.target !== frame && e.target !== header) return;
    if (resizeEdge) return;
    dragging = true;
    lastDetected = "";
    clearOverlays();
    startX = e.clientX;
    startY = e.clientY;
    startLeft = parseFloat(wrapper.style.left);
    startTop = parseFloat(wrapper.style.top);
  });

  const handles = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
  const cursors = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", nw: "nwse-resize", se: "nwse-resize", sw: "nesw-resize" };
  handles.forEach((edge) => {
    const h = document.createElement("div");
    const sz = "10px";
    const pos = {
      n: { top: 0, left: sz, right: sz, width: "calc(100% - 20px)", height: sz },
      s: { bottom: 0, left: sz, right: sz, width: "calc(100% - 20px)", height: sz },
      e: { top: sz, right: 0, bottom: sz, width: sz, height: "calc(100% - 20px)" },
      w: { top: sz, left: 0, bottom: sz, width: sz, height: "calc(100% - 20px)" },
      ne: { top: 0, right: 0, width: sz, height: sz },
      nw: { top: 0, left: 0, width: sz, height: sz },
      se: { bottom: 0, right: 0, width: sz, height: sz },
      sw: { bottom: 0, left: 0, width: sz, height: sz },
    };
    Object.assign(h.style, { position: "absolute", cursor: cursors[edge], background: "transparent" });
    Object.assign(h.style, pos[edge]);
    h.addEventListener("mousedown", (e) => {
      e.stopPropagation();
      resizing = true;
      resizeEdge = edge;
      lastDetected = "";
      clearOverlays();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = parseFloat(wrapper.style.left);
      startTop = parseFloat(wrapper.style.top);
      startW = frame.offsetWidth;
      startH = frame.offsetHeight;
    });
    frame.appendChild(h);
  });

  document.addEventListener("mousemove", (e) => {
    if (resizing && frame) {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      let w = startW,
        h = startH,
        left = startLeft,
        top = startTop;
      if (resizeEdge.includes("e")) w = Math.max(80, startW + dx);
      if (resizeEdge.includes("w")) {
        w = Math.max(80, startW - dx);
        left = startLeft + (startW - w);
      }
      if (resizeEdge.includes("s")) h = Math.max(60, startH + dy);
      if (resizeEdge.includes("n")) {
        h = Math.max(60, startH - dy);
        top = startTop + (startH - h);
      }
      frame.style.width = w + "px";
      frame.style.height = h + "px";
      wrapper.style.left = left + "px";
      wrapper.style.top = top + "px";
    } else if (dragging && wrapper) {
      wrapper.style.left = startLeft + e.clientX - startX + "px";
      wrapper.style.top = startTop + e.clientY - startY + "px";
    }
  });

  document.addEventListener("mouseup", () => {
    dragging = false;
    resizing = false;
    resizeEdge = "";
    scheduleDetection(200);
  });

  window.addEventListener("scroll", scrollHandler, { passive: true });
  scheduleDetection(800);

  wrapper.appendChild(frame);
  wrapper.appendChild(langRow);
  document.body.appendChild(wrapper);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "TOGGLE") createFrame();
});
