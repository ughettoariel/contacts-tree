import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 40,
            },
            {
              name: 'vendor-firebase-auth',
              test: /node_modules[\\/](@firebase[\\/]auth|firebase[\\/]auth)/,
              priority: 30,
            },
            {
              name: 'vendor-firebase-firestore-regex',
              test: /node_modules[\\/]re2js[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-firebase-firestore',
              test: /node_modules[\\/](@firebase[\\/]firestore|@firebase[\\/]webchannel-wrapper|firebase[\\/]firestore)/,
              priority: 25,
            },
            {
              name: 'vendor-firebase-core',
              test: /node_modules[\\/](@firebase[\\/]|firebase[\\/]|idb[\\/])/,
              priority: 20,
            },
            {
              name: 'vendor-fflate',
              test: /node_modules[\\/]fflate[\\/]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
