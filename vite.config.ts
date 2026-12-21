import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig({
  // GitHub Pages serviert das Projekt unter /<repo>/.
  base: '/kartentisch/',
  // HTTPS wird gebraucht, weil WebXR einen Secure Context verlangt.
  // Der Quest-Browser akzeptiert das selbstsignierte Zertifikat nach
  // einmaliger Bestaetigung ("Advanced" -> "Proceed").
  plugins: [basicSsl()],
  server: {
    host: true, // im LAN erreichbar, damit die Quest sich verbinden kann
    port: 5173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
