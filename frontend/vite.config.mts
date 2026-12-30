import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';
const projectRequire = createRequire(import.meta.url);
const { preparePetAssets, sourceDir } = projectRequire('../scripts/prepare-pets.cjs');

export default defineConfig(async () => {
  await preparePetAssets();
  return {
    root: 'frontend',
    plugins: [react(), {
      name: 'pet-artwork',
      configureServer(server) {
        server.watcher.add(sourceDir);
        let pending: ReturnType<typeof setTimeout>;
        let preparing = Promise.resolve();
        const onChange = (filename: string) => {
          if (!path.resolve(filename).startsWith(sourceDir + path.sep) || !(filename.endsWith('.png') || filename.endsWith('rigs.cjs') || filename.endsWith('animations.json'))) return;
          clearTimeout(pending);
          pending = setTimeout(() => {
            preparing = preparing.then(async () => {
              await preparePetAssets();
              server.ws.send({ type: 'full-reload' });
            }).catch(error => server.config.logger.error(String(error)));
          }, 300);
        };
        server.watcher.on('add', onChange).on('change', onChange).on('unlink', onChange);
        server.httpServer?.once('close', () => {
          clearTimeout(pending);
          server.watcher.off('add', onChange).off('change', onChange).off('unlink', onChange);
        });
      }
    }, {
      name: 'independent-admin-page',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          const url = new URL(req.url || '/', 'http://localhost');
          if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) req.url = '/admin.html' + url.search;
          next();
        });
      }
    }],
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': 'http://127.0.0.1:8080',
        '/health': 'http://127.0.0.1:8080',
        '/ws': { target: 'ws://127.0.0.1:8080', ws: true }
      }
    },
    build: {
      rolldownOptions: {
        input: {
          game: fileURLToPath(new URL('./index.html', import.meta.url)),
          admin: fileURLToPath(new URL('./admin.html', import.meta.url))
        }
      },
      outDir: '../dist',
      emptyOutDir: true,
      sourcemap: false
    }
  };
});
