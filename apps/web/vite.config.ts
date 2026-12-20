import { defineConfig, searchForWorkspaceRoot } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { themeScript } from "@hx/ui/theme";
import { resolve } from "node:path";
import { realpathSync } from "node:fs";

// dev server 只允许 workspace 内的文件; vp link 的 dan-any 包在仓库外, 需要单独放行
// (wasm 资产通过 import.meta.url 从包目录读取).
function linkedPackageDirs(): string[] {
  for (const root of [process.cwd(), resolve(process.cwd(), "apps/web")]) {
    try {
      return [realpathSync(resolve(root, "node_modules/@ani-uni/dan-any"))];
    } catch {
      // 也可能从仓库内启动, 继续试下一个根目录
    }
  }
  return [];
}

// mode=workflow: 部署到 GitHub Pages 的纯前端版, 只显示 "工作流" 方案
export default defineConfig(({ mode }) => ({
  base: mode === "workflow" ? (process.env.BDC_PAGES_BASE ?? "/BiLiBiLi_DanMu_Crawling/") : "/",
  plugins: [
    react(),
    tailwindcss(),
    { name: "theme-script", transformIndexHtml: (html) => html.replace("<!--theme-->", `<script>${themeScript}</script>`) },
  ],
  define: {
    __BDC_MODE__: JSON.stringify(mode === "workflow" ? "workflow" : "local"),
    __BDC_REPO__: JSON.stringify(process.env.BDC_REPO ?? "HengXin666/BiLiBiLi_DanMu_Crawling"),
  },
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:28299", changeOrigin: true } },
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), ...linkedPackageDirs()] },
  },
  // dan-any 的 .wasm 按 import.meta.url 解析; dev 预打包会改写该 URL 导致 fetch 到 index.html.
  optimizeDeps: { exclude: ["@ani-uni/dan-any"] },
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 1500 },
}));
