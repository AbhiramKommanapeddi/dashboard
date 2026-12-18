import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApiRouter, sendJson } from './src/apiRouter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

function serveStatic(res, reqPath) {
  const safeRelative = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, safeRelative);

  if (!resolved.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        sendJson(res, 404, { error: 'Not found' });
      } else {
        sendJson(res, 500, { error: 'Failed to read static asset' });
      }
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(content);
  });
}

/**
 * Create the HTTP server backed by the cleaned telemetry dataset.
 * @param {{ dataPath?: string }} [options]
 */
export function createAppServer(options = {}) {
  const { dataset, handleApiRequest } = createApiRouter(options);

  const server = http.createServer((req, res) => {
    if (!req.url) {
      sendJson(res, 400, { error: 'Missing URL' });
      return;
    }

    if (handleApiRequest(req, res)) {
      return;
    }

    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    const url = new URL(req.url, 'http://localhost');
    serveStatic(res, url.pathname);
  });

  return { server, dataset };
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const port = Number(process.env.PORT) || 3000;
  const { server, dataset } = createAppServer();
  server.listen(port, () => {
    console.log(
      `Ops Briefing Dashboard listening on http://localhost:${port} (${dataset.rows.length} clean records loaded, ${dataset.anomalies.length} rough edges logged)`
    );
  });
}
