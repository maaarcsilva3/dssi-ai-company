#!/usr/bin/env node
/**
 * Enable paste/drop images in the bundled Agent SDK playground.
 *
 * The stock SPA + HTTP channel do not forward vision `images`. This patch:
 * 1. Accepts `images` on POST /v1/session (create + follow-up)
 * 2. Queues them on the session so the harness send({ images }) path runs
 * 3. Injects a small playground helper for paste/drop + fetch injection
 * 4. Allows send with images-only (placeholder text)
 *
 * Idempotent. Run from postinstall / manually after upgrading @grok/agent-sdk.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const MARK = "agent-sdk-playground-images";

function sdkRoot() {
  return dirname(require.resolve("@grok/agent-sdk/package.json"));
}

function patchFile(path, transform) {
  if (!existsSync(path)) {
    console.warn(`[${MARK}] skip missing ${path}`);
    return false;
  }
  const before = readFileSync(path, "utf8");
  if (before.includes(MARK)) {
    console.log(`[${MARK}] already patched ${path}`);
    return false;
  }
  const after = transform(before);
  if (after === before) {
    console.warn(`[${MARK}] no match in ${path} — SDK shape may have changed`);
    return false;
  }
  writeFileSync(path, after);
  console.log(`[${MARK}] patched ${path}`);
  return true;
}

function readImagesHelper() {
  return `
/** ${MARK}: parse vision images from a JSON body field. */
function readImages(value) {
    if (!Array.isArray(value) || value.length === 0) {
        return undefined;
    }
    const images = [];
    for (const item of value) {
        if (!isRecord(item))
            continue;
        if (typeof item.data !== "string" || item.data.length === 0)
            continue;
        if (typeof item.mimeType !== "string" || !item.mimeType.startsWith("image/"))
            continue;
        let data = item.data;
        const marker = ";base64,";
        const at = data.indexOf(marker);
        if (data.startsWith("data:") && at !== -1) {
            data = data.slice(at + marker.length);
        }
        images.push({ data, mimeType: item.mimeType });
        if (images.length >= 5)
            break;
    }
    return images.length > 0 ? images : undefined;
}
`;
}

function patchHttpChannel(root) {
  const path = join(root, "dist/internal/http-channel.js");
  return patchFile(path, (src) => {
    let next = src;
    const createNeedle =
      "const workspaceFiles = readWorkspaceFiles(body.workspaceFiles);\n            // Per-session cloud attach (create only).";
    if (!next.includes(createNeedle)) {
      return src;
    }
    next = next.replace(
      createNeedle,
      `const workspaceFiles = readWorkspaceFiles(body.workspaceFiles);\n            const images = readImages(body.images); // ${MARK}\n            // Per-session cloud attach (create only).`,
    );
    next = next.replace(
      "...(workspaceFiles === undefined ? {} : { workspaceFiles }),\n                ...(cloud === undefined ? {} : { cloud }),",
      `...(workspaceFiles === undefined ? {} : { workspaceFiles }),\n                ...(images === undefined ? {} : { images }), // ${MARK}\n                ...(cloud === undefined ? {} : { cloud }),`,
    );

    const followNeedle =
      "const message = await transformMessage(body.message, ctx.auth);\n            let rotated;\n            try {\n                rotated = await engine.followUpHttp(sessionId, presented, message, body.modelConfig);";
    if (!next.includes(followNeedle)) {
      return src;
    }
    next = next.replace(
      followNeedle,
      `const message = await transformMessage(body.message, ctx.auth);\n            const images = readImages(body.images); // ${MARK}\n            let rotated;\n            try {\n                rotated = await engine.followUpHttp(sessionId, presented, message, body.modelConfig, images);`,
    );

    if (!next.includes(`function readImages(value)`)) {
      next = next.replace(
        "function readWorkspaceFiles(value) {",
        `${readImagesHelper()}\nfunction readWorkspaceFiles(value) {`,
      );
    }
    return next;
  });
}

function patchSessionEngine(root) {
  const path = join(root, "dist/internal/session-engine.js");
  return patchFile(path, (src) => {
    const needle =
      "async followUpHttp(sessionId, token, message, modelConfig) {";
    if (!src.includes(needle)) return src;
    let next = src.replace(
      needle,
      `async followUpHttp(sessionId, token, message, modelConfig, images) { // ${MARK}`,
    );
    next = next.replace(
      "previous = record.httpContinuationKey;\n                return { ...record, httpContinuationKey: next };",
      `previous = record.httpContinuationKey;\n                return {\n                    ...record,\n                    httpContinuationKey: next,\n                    ...(images !== undefined && images.length > 0\n                        ? { pendingImages: mergePendingImages(record.pendingImages, images) } // ${MARK}\n                        : {}),\n                };`,
    );
    return next;
  });
}

function pasteHelperSource() {
  return `/* ${MARK} */
(() => {
  const MAX = 5;
  const MAX_BYTES = 4 * 1024 * 1024;
  const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
  const queue = (globalThis.__agentSdkPendingImages = globalThis.__agentSdkPendingImages || []);

  const bar = document.createElement("div");
  bar.id = "agent-sdk-image-paste-bar";
  bar.setAttribute("aria-live", "polite");
  Object.assign(bar.style, {
    position: "fixed",
    left: "12px",
    bottom: "72px",
    zIndex: "99999",
    display: "none",
    gap: "8px",
    alignItems: "center",
    flexWrap: "wrap",
    maxWidth: "min(520px, calc(100vw - 24px))",
    padding: "8px 10px",
    borderRadius: "8px",
    background: "rgba(20,24,28,0.92)",
    color: "#e8eef2",
    font: "12px/1.3 ui-sans-serif, system-ui, sans-serif",
    boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
  });
  document.documentElement.appendChild(bar);

  function render() {
    bar.style.display = queue.length ? "flex" : "none";
    bar.replaceChildren();
    for (const [i, img] of queue.entries()) {
      const chip = document.createElement("div");
      Object.assign(chip.style, {
        display: "flex",
        alignItems: "center",
        gap: "6px",
        padding: "2px 6px 2px 2px",
        borderRadius: "6px",
        background: "rgba(255,255,255,0.08)",
      });
      const thumb = document.createElement("img");
      thumb.src = img.previewUrl;
      thumb.alt = "";
      Object.assign(thumb.style, {
        width: "36px",
        height: "36px",
        objectFit: "cover",
        borderRadius: "4px",
      });
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "×";
      Object.assign(btn.style, {
        border: "0",
        background: "transparent",
        color: "#fff",
        cursor: "pointer",
        fontSize: "16px",
        lineHeight: "1",
      });
      btn.addEventListener("click", () => {
        URL.revokeObjectURL(img.previewUrl);
        queue.splice(i, 1);
        render();
      });
      chip.append(thumb, btn);
      bar.appendChild(chip);
    }
    if (queue.length) {
      const hint = document.createElement("span");
      hint.textContent = "Attached — send with a message (or send alone)";
      hint.style.opacity = "0.75";
      bar.appendChild(hint);
    }
  }

  function takeImagesForRequest() {
    if (!queue.length) return undefined;
    const images = queue.map(({ data, mimeType }) => ({ data, mimeType }));
    for (const img of queue) URL.revokeObjectURL(img.previewUrl);
    queue.length = 0;
    render();
    return images;
  }

  async function fileToPending(file) {
    if (!ACCEPTED.has(file.type)) return null;
    if (file.size > MAX_BYTES) return null;
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("read failed"));
      reader.onload = () => resolve(String(reader.result || ""));
      reader.readAsDataURL(file);
    });
    const marker = ";base64,";
    const at = dataUrl.indexOf(marker);
    const data = at === -1 ? dataUrl : dataUrl.slice(at + marker.length);
    return {
      data,
      mimeType: file.type,
      previewUrl: URL.createObjectURL(file),
    };
  }

  async function addFiles(fileList) {
    const room = MAX - queue.length;
    if (room <= 0) return;
    const files = Array.from(fileList).slice(0, room);
    for (const file of files) {
      try {
        const pending = await fileToPending(file);
        if (pending) queue.push(pending);
      } catch {
        /* ignore */
      }
    }
    render();
  }

  document.addEventListener(
    "paste",
    (event) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      const files = [];
      for (const item of items) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      void addFiles(files);
    },
    true,
  );

  document.addEventListener(
    "dragover",
    (event) => {
      if (event.dataTransfer?.types?.includes("Files")) {
        event.preventDefault();
      }
    },
    true,
  );

  document.addEventListener(
    "drop",
    (event) => {
      const files = event.dataTransfer?.files;
      if (!files?.length) return;
      const images = Array.from(files).filter((f) => f.type.startsWith("image/"));
      if (!images.length) return;
      event.preventDefault();
      event.stopPropagation();
      void addFiles(images);
    },
    true,
  );

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    try {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const method = (init.method || (typeof input !== "string" && !(input instanceof URL) && input.method) || "GET").toUpperCase();
      if (
        method === "POST" &&
        typeof url === "string" &&
        /\\/v1\\/session(?:\\/|$|\\?)/.test(url) &&
        !url.includes("/stop") &&
        !url.includes("/approvals") &&
        !url.includes("/auths") &&
        typeof init.body === "string" &&
        queue.length > 0
      ) {
        const body = JSON.parse(init.body);
        if (body && typeof body === "object" && typeof body.message === "string") {
          const images = takeImagesForRequest();
          if (images) {
            body.images = images;
            if (!String(body.message).trim()) {
              body.message = "See attached image.";
            }
            init = { ...init, body: JSON.stringify(body) };
          }
        }
      }
    } catch {
      /* fall through */
    }
    return originalFetch(input, init);
  };
})();
`;
}

function patchPlayground(root) {
  const playgroundDir = join(root, "dist/playground");
  const assetsDir = join(playgroundDir, "assets");
  const indexPath = join(playgroundDir, "index.html");
  if (!existsSync(indexPath) || !existsSync(assetsDir)) {
    console.warn(`[${MARK}] playground bundle missing`);
    return false;
  }

  mkdirSync(assetsDir, { recursive: true });
  const helperPath = join(assetsDir, "image-paste.js");
  writeFileSync(helperPath, pasteHelperSource());
  console.log(`[${MARK}] wrote ${helperPath}`);

  if (readFileSync(indexPath, "utf8").includes("image-paste.js")) {
    console.log(`[${MARK}] already patched ${indexPath}`);
  } else {
    patchFile(indexPath, (html) =>
      html.replace(
        "</body>",
        `    <!-- ${MARK} -->\n    <script src="./assets/image-paste.js"></script>\n  </body>`,
      ),
    );
  }

  const jsName = readdirSync(assetsDir).find(
    (name) => name.startsWith("index-") && name.endsWith(".js"),
  );
  if (!jsName) {
    console.warn(`[${MARK}] no playground index-*.js`);
    return false;
  }
  const jsPath = join(assetsDir, jsName);
  return patchFile(jsPath, (src) => {
    const needle =
      "async sendMessage(e,t={}){let n=e.trim();if(!n||this.state.localTrace||this.historyOnly)return!1;";
    if (!src.includes(needle)) return src;
    return src.replace(
      needle,
      `async sendMessage(e,t={}){let n=e.trim()||(globalThis.__agentSdkPendingImages?.length>0?"See attached image.":"");if(!n||this.state.localTrace||this.historyOnly)return!1;/* ${MARK} */`,
    );
  });
}

function main() {
  let root;
  try {
    root = sdkRoot();
  } catch (error) {
    console.warn(`[${MARK}] @grok/agent-sdk not installed:`, error.message);
    process.exit(0);
  }
  console.log(`[${MARK}] patching ${root}`);
  patchHttpChannel(root);
  patchSessionEngine(root);
  patchPlayground(root);
}

main();
