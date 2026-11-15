import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticHandler } from '../server/static.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';
const serveStatic = createStaticHandler(ROOT);

const server = http.createServer(async (req, res) => {
  try {
    await serveStatic(req, res);
  } catch (error) {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' }).end(String(error));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Noor Prayer (static) → http://${HOST}:${PORT}`);
});
