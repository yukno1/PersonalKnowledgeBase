import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // 按依赖域拆分编译边界，避免单个 chunk 超过 500 kB；所有 chunk 由入口预加载，运行时行为不变
        codeSplitting: {
          groups: [
            {
              name: "react-vendor",
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            {
              name: "markdown-vendor",
              test: /node_modules[\\/](react-markdown|remark-|rehype-|micromark|mdast-|hast-|unist-|unified|vfile|property-information|markdown-table|character-entities|decode-named-character-reference|space-separated-tokens|comma-separated-tokens|html-void-elements|longest-streak|ccount|zwitch|bail|trough|devlop|is-plain-obj|escape-string-regexp)[\\/]/,
            },
            {
              name: "radix-vendor",
              test: /node_modules[\\/](@radix-ui|radix-ui|@floating-ui)[\\/]/,
            },
            {
              name: "utils-vendor",
              test: /node_modules[\\/](tailwind-merge|clsx|class-variance-authority|lucide-react)[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      "/api": "http://localhost:3000",
    },
  },
});
