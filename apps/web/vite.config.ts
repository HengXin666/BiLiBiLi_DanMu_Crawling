import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { themeScript } from "@hx/ui/theme";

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
  server: { port: 5173, proxy: { "/api": { target: "http://127.0.0.1:28299", changeOrigin: true } } },
  build: { chunkSizeWarningLimit: 1500 },
}));
