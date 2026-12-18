import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

import { stylexPluginForVitest } from '../../plugins/vite/stylex';

const packageDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(packageDir, '../..');

export default defineConfig({
  plugins: [stylexPluginForVitest()],
  // The Inspector imports `@/styles` from the app; resolve the root `paths`
  // map so its module graph loads here.
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'happy-dom',
    server: { deps: { inline: [/@lobehub\//] } },
  },
});
