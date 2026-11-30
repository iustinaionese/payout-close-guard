// Web interface for the demo. Root is this folder; the static build goes to web/dist
// with relative URLs, so it can be served from any sub-path (GitHub Pages).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type ProxyOptions } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));

// Rule ids already in the rulebook at build time. The recorded demo uses them to
// show which id a correction would get, the same way the server picks it.
function rulebookRuleIds(): number[] {
  try {
    const text = readFileSync(fileURLToPath(new URL("../rulebook/close-rulebook.md", import.meta.url)), "utf8");
    return [...text.matchAll(/^R-(\d{3})\b/gm)].map((m) => Number(m[1]));
  } catch {
    return [];
  }
}

// The local API is optional. When it is not running, /api/health answers
// { ok: false } instead of a proxy error, so the page falls back to the recorded
// files without an error in the browser console. Other paths keep Vite's 502.
const api: Record<string, ProxyOptions> = {
  "/api": {
    target: "http://127.0.0.1:8787",
    changeOrigin: true,
    configure: (proxy) => {
      proxy.on("error", (_err, req, res) => {
        if (!req.url?.startsWith("/api/health") || !("writeHead" in res) || res.headersSent) return;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "The local API is not running." }));
      });
    },
  },
};

export default defineConfig({
  root,
  base: "./",
  plugins: [react(), tailwindcss()],
  define: { __RULEBOOK_RULE_IDS__: JSON.stringify(rulebookRuleIds()) },
  server: { proxy: api },
  preview: { proxy: api },
  build: { outDir: "dist", emptyOutDir: true },
});
