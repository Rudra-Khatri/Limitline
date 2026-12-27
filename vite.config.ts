import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const physics = join(__dirname, 'src', 'physics');
const version = createHash('sha256');
for (const file of readdirSync(physics).filter(name => name.endsWith('.ts')).sort()) {
  version.update(file).update(readFileSync(join(physics, file)));
}

export default defineConfig({
  define: {
    'import.meta.env.LIMITLINE_BUILD': JSON.stringify(process.env.LIMITLINE_BUILD || new Date().toISOString()),
    'import.meta.env.LIMITLINE_PHYSICS': JSON.stringify(version.digest('hex').slice(0, 12)),
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          meshoptimizer: ['meshoptimizer'],
        },
      },
    },
  },
  server: {
    port: 5173,
    open: false,
  },
});
