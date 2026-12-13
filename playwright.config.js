import { defineConfig } from "@playwright/test";

const frontend = "http://127.0.0.1:5273";
const api = "http://127.0.0.1:8300";

export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results/ui",
  use: { baseURL: frontend, browserName: "chromium" },
  webServer: [
    {
      command: "python3 -m http.server 5274 --bind 127.0.0.1 --directory landing/dist",
      url: "http://127.0.0.1:5274/",
    },
    {
      command: "python3 tests/serve-api.py",
      env: { AFTERBELL_HOST: "127.0.0.1", AFTERBELL_PORT: "8300", AFTERBELL_FRONTEND_ORIGINS: frontend },
      url: api + "/api/health",
      gracefulShutdown: { signal: "SIGTERM", timeout: 1500 },
    },
    {
      command: "python3 -m http.server 5273 --bind 127.0.0.1 --directory frontend",
      url: frontend,
    },
  ],
});
