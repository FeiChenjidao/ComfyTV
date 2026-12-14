import { defineConfig } from '@playwright/test'

const diagnosticUrl = process.env.COMFYTV_DIAGNOSTIC_BROWSER_URL
const diagnosticChannel = diagnosticUrl ? process.env.COMFYTV_DIAGNOSTIC_BROWSER_CHANNEL : undefined

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL: diagnosticUrl || 'http://localhost:4173',
    channel: diagnosticChannel || undefined,
    headless: true,
    launchOptions: {
      args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader'],
    },
  },
  webServer: diagnosticUrl ? undefined : {
    command: 'npx vite preview --config vite.harness.config.mts --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
