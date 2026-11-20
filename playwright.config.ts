import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const tmp = resolve('data/browser-tmp');
mkdirSync(tmp, { recursive: true });
process.env.TMPDIR = tmp;
const localChromium = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const executablePath = process.env.NOVA_CHROMIUM || (existsSync(localChromium) ? localChromium : undefined);
export default defineConfig({
  testDir: 'apps/web/tests', timeout: 105000, workers: 1,
  use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:4338', trace: 'retain-on-failure', actionTimeout: 9000,
    launchOptions: { executablePath, args: ['--autoplay-policy=no-user-gesture-required', '--disable-breakpad'] } },
  webServer: { command: 'node scripts/e2e-server.mjs', url: 'http://127.0.0.1:4338/api/setup', timeout: 30000, reuseExistingServer: false }
});
