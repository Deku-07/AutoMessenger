// Standalone local HTTP ingestion server on 127.0.0.1:3088 (`npm run api`)
// Exposes POST /api/v1/jobs/schedule, GET /api/v1/jobs/status, POST /api/v1/webhooks/reply
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const memoryStore = new Map();
if (typeof globalThis.localStorage === 'undefined') {
  globalThis.localStorage = {
    getItem: (k) => memoryStore.get(k) ?? null,
    setItem: (k, v) => void memoryStore.set(k, v),
    removeItem: (k) => void memoryStore.delete(k),
    clear: () => memoryStore.clear(),
  };
}

const { handleLocalApiRequest } = await import('../src/core/api/LocalApiHandler.ts');
const { scheduler } = await import('../src/core/scheduler/SchedulerEngine.ts');
const { VaultStorage } = await import('../src/core/security/VaultStorage.ts');

export function createLocalApiHttpServer(tokenOverride) {
  return createServer(async (req, res) => {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-API-Token',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Content-Type': 'application/json; charset=utf-8',
    };

    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let parsedBody = {};
    if (rawBody.trim()) {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        res.writeHead(400, cors);
        res.end(JSON.stringify({ ok: false, error: 'Invalid JSON payload' }));
        return;
      }
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1:3088');
    const expectedToken =
      tokenOverride ?? process.env.AUTOMSG_API_TOKEN ?? VaultStorage.getAssistantSettings().localApiToken;

    if (url.pathname === '/api/v1/proxy/forward') {
      const auth = String(req.headers.authorization ?? '');
      if (auth !== `Bearer ${expectedToken}`) {
        res.writeHead(401, cors);
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized proxy relay' }));
        return;
      }
      const targetUrl = String(req.headers['x-target-url'] ?? '');
      if (!targetUrl.startsWith('http')) {
        res.writeHead(400, cors);
        res.end(JSON.stringify({ ok: false, error: 'Missing X-Target-URL header' }));
        return;
      }
      try {
        const forwardHeaders = { 'Content-Type': 'application/json' };
        if (req.headers['x-client-key']) forwardHeaders['X-Client-Key'] = String(req.headers['x-client-key']);
        const upstream = await fetch(targetUrl, {
          method: req.method ?? 'POST',
          headers: forwardHeaders,
          body: req.method === 'GET' ? undefined : rawBody || undefined,
        });
        const text = await upstream.text();
        res.writeHead(upstream.status, cors);
        res.end(text || '{}');
      } catch (err) {
        res.writeHead(502, cors);
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    const result = handleLocalApiRequest(
      {
        method: req.method ?? 'GET',
        pathname: url.pathname,
        headers: req.headers,
        body: parsedBody,
      },
      {
        expectedToken,
        getJobs: scheduler.getJobs,
        scheduleJob: scheduler.add,
        ingestReply: scheduler.ingestInboundReply,
      },
    );

    res.writeHead(result.status, cors);
    res.end(JSON.stringify(result.body));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.AUTOMSG_API_PORT || 3088);
  scheduler.start();
  const server = createLocalApiHttpServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Auto Messenger Local REST API listening on http://127.0.0.1:${port}`);
  });
}
