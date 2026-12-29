import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import {defineConfig} from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {alias: {"@": path.resolve(import.meta.dirname, "./src")}},
  clearScreen: false,
  server: {port: 1420, strictPort: true, host: "127.0.0.1", watch: {ignored: ["**/src-tauri/**"]}},
  // 작은 글꼴을 data: 로 심으면 앱의 CSP 가 막는다.
  build: {target: "chrome120", assetsInlineLimit: 0},
  test: {environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"]},
});
