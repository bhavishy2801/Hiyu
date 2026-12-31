// The API, written against the standard Request/Response pair so that the web server and the
// desktop app's private protocol share it unchanged.
import { runBlame } from '../engine/blame.js';
import { runHunt, runRank } from '../engine/lab.js';
import { runReach, runShapes } from '../engine/probe.js';
import { Failure, runSingle, runTest } from '../engine/session.js';
import { getToolchains, readConfig, saveConfig, systemInfo } from '../engine/toolchains.js';

const MAX_BODY = 64 * 1024 * 1024;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

const failureEvent = (e) => ({ type: 'failure', kind: e.kind, message: e.message, detail: e.detail });

export function createApi({ log = console.error } = {}) {
  // Two tests at once would compete for the processor and spoil each other's numbers.
  let active = null;

  async function exclusive(id, work) {
    if (active) return json({ error: 'Another test is still running. Wait for it to finish, or stop it first.' }, 409);
    const job = { id, controller: new AbortController() };
    active = job;
    const release = () => {
      if (active === job) active = null;
    };
    try {
      return await work(job.controller, release);
    } catch (e) {
      release();
      throw e;
    }
  }

  const streamed = (work) => (body) => {
    return exclusive(body.id, (controller, release) => {
      const encoder = new TextEncoder();
      let closed = false;
      const stream = new ReadableStream({
        start(out) {
          const emit = (event) => {
            if (!closed) out.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          };
          work(body, emit, controller.signal)
            .then(
              (result) => emit({ type: 'result', result }),
              (e) => {
                if (controller.signal.aborted) emit({ type: 'cancelled' });
                else if (e instanceof Failure) emit(failureEvent(e));
                else {
                  log(e);
                  emit({ type: 'failure', kind: 'internal', message: e.message, detail: {} });
                }
              },
            )
            .finally(() => {
              release();
              if (!closed) {
                closed = true;
                out.close();
              }
            });
        },
        cancel() {
          closed = true;
          controller.abort();
        },
      });
      return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
    });
  };

  function single(body) {
    return exclusive(body.id, async (controller, release) => {
      try {
        return json({ type: 'output', ...(await runSingle(body, controller.signal)) });
      } catch (e) {
        if (controller.signal.aborted) return json({ type: 'cancelled' });
        if (e instanceof Failure) return json(failureEvent(e));
        throw e;
      } finally {
        release();
      }
    });
  }

  const environment = async (refresh) => ({ languages: await getToolchains(refresh), system: systemInfo(), config: await readConfig() });

  const routes = {
    'GET /api/environment': () => environment(false).then(json),
    'POST /api/rescan': () => environment(true).then(json),
    'POST /api/config': async (body) => {
      try {
        await saveConfig(body);
      } catch (e) {
        return json({ error: e.message }, 400);
      }
      return json(await environment(true));
    },
    'POST /api/test': streamed(runTest),
    'POST /api/hunt': streamed(runHunt),
    'POST /api/rank': streamed(runRank),
    'POST /api/blame': streamed(runBlame),
    'POST /api/shapes': streamed(runShapes),
    'POST /api/reach': streamed(runReach),
    'POST /api/run': single,
    'POST /api/cancel': (body) => {
      const hit = active && active.id === body.id;
      if (hit) active.controller.abort();
      return json({ cancelled: Boolean(hit) });
    },
  };

  return async function handle(request) {
    const route = routes[`${request.method} ${new URL(request.url).pathname}`];
    if (!route) return json({ error: 'Not found.' }, 404);
    try {
      let body;
      if (request.method === 'POST') {
        const text = await request.text();
        if (text.length > MAX_BODY) return json({ error: 'The request is larger than 64 MB.' }, 413);
        try {
          body = JSON.parse(text || '{}');
        } catch {
          return json({ error: 'The request is not valid JSON.' }, 400);
        }
        if (!body || typeof body !== 'object') return json({ error: 'The request is not a JSON object.' }, 400);
      }
      return await route(body);
    } catch (e) {
      log(e);
      return json({ error: e.message }, 500);
    }
  };
}
