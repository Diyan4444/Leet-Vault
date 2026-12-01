import { defineConfig, loadEnv } from 'vite';
import { resolve } from 'path';

export default defineConfig(({ command, mode }) => {
  if (command === 'build') {
    const env = loadEnv(mode, process.cwd(), 'VITE_');
    const clientId = (env.VITE_GITHUB_CLIENT_ID || '').trim();
    if (!/^[A-Za-z0-9._-]{8,64}$/.test(clientId)) {
      throw new Error(
        '\n\nVITE_GITHUB_CLIENT_ID is missing or invalid.\n' +
          'Create a GitHub OAuth app with "Enable Device Flow" ticked, then put its Client ID in a .env file:\n\n' +
          '    VITE_GITHUB_CLIENT_ID=Ov23li...\n\n' +
          'See README.md → "Installation".\n'
      );
    }
  }

  return {
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          popup: resolve(__dirname, 'src/popup/popup.html'),
          options: resolve(__dirname, 'src/options/options.html'),
          'service-worker': resolve(__dirname, 'src/background/service-worker.ts'),
        },
        output: {
          entryFileNames: (chunkInfo) => {
            if (chunkInfo.name === 'service-worker') {
              return 'background/service-worker.js';
            }
            return 'assets/[name]-[hash].js';
          },
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash].[ext]',
        },
      },
    },
    test: {
      globals: true,
      environment: 'node',
    },
  };
});
