// The website. It compiles and runs whatever it is sent, with your permissions, so it only ever
// listens on this computer and only answers its own page.
import http from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { getToolchains } from '../engine/toolchains.js';
import { createApi } from './api.js';
import { serveStatic } from './static.js';

const HOST = '127.0.0.1';

/** Blocks other websites from reaching this server through the visitor's browser. */
function trusted(req, port) {
  const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
  if (!hosts.includes(req.headers.host)) return false; // DNS rebinding
  const { origin } = req.headers;
  if (origin && !hosts.some((h) => origin === `http://${h}`)) return false; // cross-site request
  // A JSON body forces a CORS preflight, which this server never approves.
  return req.method === 'GET' || req.headers['content-type']?.startsWith('application/json') === true;
}

export function createServer() {
  const api = createApi();
  const server = http.createServer(async (req, res) => {
    try {
      const { port } = server.address();
      if (!trusted(req, port)) {
        res.writeHead(403, { 'content-type': 'text/plain' }).end('Forbidden');
        return;
      }
      const url = `http://${req.headers.host}${req.url}`;
      const isApi = req.url.startsWith('/api/');
      if (!isApi && req.method !== 'GET') {
        res.writeHead(405).end();
        return;
      }
      const request = new Request(url, req.method === 'GET' ? {} : { method: req.method, headers: { 'content-type': 'application/json' }, body: Readable.toWeb(req), duplex: 'half' });
      const response = await (isApi ? api(request) : serveStatic(request));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (!response.body) return void res.end();
      res.flushHeaders();
      // If the page goes away mid-test, pipeline cancels the body, which stops the test.
      await pipeline(Readable.fromWeb(response.body), res);
    } catch (e) {
      if (e.code === 'ERR_STREAM_PREMATURE_CLOSE' || e.name === 'AbortError') return;
      console.error(e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 4747;
  const server = createServer();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is taken. Set PORT to another number.` : e);
    process.exit(1);
  });
  server.listen(port, HOST, () => {
    console.log(`Hiyu is running at http://localhost:${port}`);
    getToolchains(); // scan ahead of the first visit
  });
}
