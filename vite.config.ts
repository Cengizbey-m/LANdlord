import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: "web",
  plugins: [react()],
  build: { outDir: "../dist", emptyOutDir: true },
  server: { proxy: { "/api": "http://localhost:8080", "/live": { target: "ws://localhost:8080", ws: true } } },
  test: {
    root: ".",
    projects: [
      { extends: false, test: { name: "server", include: ["{server,shared}/**/*.test.ts"], environment: "node" } },
      { extends: false, plugins: [react()], test: { name: "web", include: ["web/test/*.test.tsx"], environment: "jsdom" } },
    ],
  },
});
