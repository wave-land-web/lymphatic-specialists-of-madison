import { defineConfig } from '@playwright/test'

const STAND_IN_PORT = 47331
const SITE_PORT = 47330

export default defineConfig({
  testDir: 'tests',
  // The tests share one stand-in, so they take turns
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  timeout: 20_000,
  use: {
    baseURL: `http://localhost:${SITE_PORT}`,
    // Chrome is already on Macs here and on GitHub's machines
    channel: 'chrome',
    contextOptions: { reducedMotion: 'reduce' },
  },
  webServer: [
    {
      command: 'node tests/stand-ins/server.mjs',
      port: STAND_IN_PORT,
      env: { STAND_IN_PORT: String(STAND_IN_PORT) },
    },
    {
      command: `npx astro dev --port ${SITE_PORT} --ignore-lock`,
      url: `http://localhost:${SITE_PORT}/contact/`,
      timeout: 90_000,
      // Never borrow a dev server that's already running: it would have the real keys
      reuseExistingServer: false,
      env: {
        NODE_OPTIONS: '--import ./tests/stand-ins/reroute.mjs',
        STAND_IN_PORT: String(STAND_IN_PORT),
        ASTRO_TELEMETRY_DISABLED: '1',
        // Stay in the foreground when an AI agent runs the tests
        ASTRO_DEV_BACKGROUND: '1',
        // These win over the real values in .env
        PUBLIC_SANITY_STUDIO_PROJECT_ID: 'stand-in',
        PUBLIC_SANITY_STUDIO_DATASET: 'stand-in',
        SANITY_STUDIO_SECRET_TOKEN: 'stand-in',
        RESEND_API_KEY: 'stand-in',
        RESEND_AUDIENCE_ID: 'stand-in',
        ALTCHA_API_KEY: 'stand-in',
      },
    },
  ],
})
