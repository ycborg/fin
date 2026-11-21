import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Versão do build: vai no código (__APP_VERSION__) e no dist/version.json. O app instalado compara
// as duas para saber que saiu uma versão nova e recarregar (src/lib/appUpdate.ts).
const APP_VERSION = new Date().toISOString();

const versionFile: Plugin = {
  name: 'fin-version-json',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: APP_VERSION }) });
  },
};

export default defineConfig(({ mode }) => {
  // FIN_API_AUTH (usuario:senha) fica só no .env.local, para o dev server acessar a API de verdade.
  const env = loadEnv(mode, '.', 'FIN_');
  return {
    // Publicado em https://fin.exemplo.com.br/fin/ (Caddy na VM)
    base: '/fin/',
    plugins: [react(), versionFile],
    define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
    server: {
      // Porta preferida; se estiver ocupada (ex.: fin-assistente na 5173), o Vite usa a próxima livre
      port: 5174,
      proxy: {
        '/webhook/fin-api': {
          // FIN_API_TARGET=http://localhost:5679 usa um túnel SSH direto até o n8n (sem passar pelo Caddy)
          target: env.FIN_API_TARGET || 'https://fin.exemplo.com.br',
          changeOrigin: true,
          auth: env.FIN_API_AUTH || undefined,
          // O Caddy recusa POST com origem diferente do domínio do app (proteção contra outro site)
          headers: { Origin: 'https://fin.exemplo.com.br' },
        },
      },
    },
  };
});
