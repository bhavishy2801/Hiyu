// Development server: Vite with hot reload, and the real API behind it.
import { createServer as createVite } from 'vite';
import { createServer } from '../server/index.js';

const api = createServer();
api.listen(0, '127.0.0.1', async () => {
  const target = `http://127.0.0.1:${api.address().port}`;
  const vite = await createVite({
    server: { host: '127.0.0.1', port: 5173, proxy: { '/api': { target, changeOrigin: true, headers: { origin: target } } } },
  });
  await vite.listen();
  vite.printUrls();
});
