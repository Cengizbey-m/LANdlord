import { defineConfig } from "@playwright/test";

const PORT = "8090";

/** Runs against the built demo: npm run build:demo first. */
export default defineConfig({
  testDir: "e2e",
  forbidOnly: !!process.env.CI,
  reporter: "list",
  workers: 1, // everybody shares one floor
  use: { baseURL: `http://localhost:${PORT}`, channel: process.env.BROWSER_CHANNEL, contextOptions: { reducedMotion: "reduce" } },
  projects: [
    { name: "computer", use: { viewport: { width: 1440, height: 900 } } },
    { name: "phone", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: { command: "node server/demo.ts", url: `http://localhost:${PORT}/healthz`, env: { PORT } },
});
