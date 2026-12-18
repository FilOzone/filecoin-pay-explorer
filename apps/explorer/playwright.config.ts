import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Default: fake Privy (e2e/fake-privy.tsx) and no network (e2e/fixtures.ts). E2E_MODE=real logs in to the staging
// Privy app, where test accounts are enabled, and uses the live network. Its IDs and test creds, and optionally
// E2E_MODE, come from .env.e2e.local (see .env.e2e.example); a shell export wins over the file.
const E2E_ENV = path.join(__dirname, ".env.e2e.local");
if (existsSync(E2E_ENV)) process.loadEnvFile(E2E_ENV);
process.env.E2E_MODE = process.env.E2E_MODE === "real" ? "real" : "mock";

// Any free port, except against real Privy: the staging app only allows http://localhost:3000 as an origin.
const DEV_PORT = process.env.E2E_MODE === "real" ? 3000 : 0;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  // Real mode signs in as one Privy test account whose single wallet sends real transactions.
  workers: process.env.E2E_MODE === "real" ? 1 : undefined,
  use: {
    // Set in workers from the port `next dev` reports; see webServer.wait.
    baseURL: `http://localhost:${process.env.E2E_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec next dev --port ${DEV_PORT}`,
    // Specs answer the order routes themselves, so no Coinbase key is needed.
    env: { NEXT_PUBLIC_COINBASE_APPLE_PAY: "sandbox" },
    wait: { stdout: /Local:\s+http:\/\/localhost:(?<e2e_port>\d+)/ },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
