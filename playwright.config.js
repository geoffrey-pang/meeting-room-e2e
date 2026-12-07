import { defineConfig } from "@playwright/test";

// Chromium builds its process singleton socket under TMPDIR; the Linux sun_path
// limit is 107 chars, so a long session TMPDIR breaks headed/full Chromium.
process.env.TMPDIR = "/tmp";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.BASE_URL ?? "http://127.0.0.1:8080",
    trace: "retain-on-failure",
    screenshot: "only-on-failure"
  },
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium" }
    }
  ]
});
