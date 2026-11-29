import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// WebXR exige contexto seguro (HTTPS) salvo en localhost.
// - `npm run dev`      -> HTTPS con certificado autofirmado, accesible desde la LAN (Quest).
// - `npm run dev:http` -> HTTP plano en localhost, para pruebas rápidas en escritorio.
const sinHttps = !!process.env.NO_HTTPS;

export default defineConfig({
  // Rutas relativas: el juego funciona igual en la raíz de un dominio que en
  // una subcarpeta (GitHub Pages lo sirve en /<nombre-del-repo>/).
  base: './',
  plugins: sinHttps ? [] : [basicSsl()],
  // Caché propia para el servidor HTTP: así puede convivir con `npm run dev`.
  cacheDir: sinHttps ? 'node_modules/.vite-http' : 'node_modules/.vite',
  server: {
    host: true, // escucha en 0.0.0.0 para que el visor pueda conectarse por IP
    port: 5173,
  },
  build: {
    target: 'es2022',
  },
});
