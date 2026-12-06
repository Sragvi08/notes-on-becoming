import { get, put, BlobPreconditionFailedError } from '@vercel/blob';
import { accountAction, accountIdFor, archivePath, requestOrigin } from '../src/accounts.mjs';
import { database } from '../src/database.mjs';
import { defaults, valid } from '../src/model.mjs';
import { readFileSync } from 'node:fs';

const publicPages = new Map([
  ['home', 'index'], ['demo', 'demo'], ['login', 'login'], ['signup', 'signup'], ['recover', 'recover'],
]);
const actions = new Set(['login', 'signup', 'recover', 'logout']);
const conflict = { error: 'Your journal changed in another tab. Copy your draft and reload.' };
const unavailable = { error: 'The journal service could not complete the request. Please try again.' };

function page(res, name) {
  const html = readFileSync(new URL('../src/generated/' + name + '.html', import.meta.url), 'utf8');
  return res.setHeader('Content-Type', 'text/html; charset=utf-8').send(html);
}

function methodNotAllowed(res, allow) {
  return res.setHeader('Allow', allow).status(405).end();
}

export function createHandler(getDatabase = database) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: 'self'; font-src data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");

    const route = req.query?.route;
    const method = req.method;
    if (method === 'GET' && publicPages.has(route)) return page(res, publicPages.get(route));
    if (!actions.has(route) && route !== 'journal' && route !== 'archive') {
      return publicPages.has(route) ? methodNotAllowed(res, 'GET') : res.status(404).end();
    }
    if (actions.has(route) && method !== 'POST') {
      return methodNotAllowed(res, route === 'logout' ? 'POST' : 'GET, POST');
    }
    if (route === 'journal' && method !== 'GET') return methodNotAllowed(res, 'GET');
    if (route === 'archive' && method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, 'GET, PUT');

    if (method === 'POST' || method === 'PUT') {
      const origin = requestOrigin(req);
      if (!origin || req.headers.origin !== origin) {
        return res.status(403).json({ error: 'Open Notes on Becoming on its own site and try again.' });
      }
      if (route !== 'logout' && req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        return res.status(415).json({ error: 'Send an application/json request.' });
      }
    }

    const secret = process.env.JOURNAL_SESSION_SECRET;
    if (!secret || secret.length < 32) return res.status(503).json(unavailable);

    try {
      const db = getDatabase();
      if (actions.has(route)) return await accountAction(req, res, db, secret, route);

      const accountId = await accountIdFor(req, db, secret);
      const path = archivePath(accountId);
      if (!path) {
        if (route === 'journal') return res.redirect(303, '/login');
        return res.status(401).json({ error: 'Sign in to open your journal.' });
      }
      if (route === 'journal') return page(res, 'journal');
      if (method === 'PUT' && req.headers['x-journal-account'] !== accountId) {
        return res.status(409).json({ error: 'The signed-in account changed. Copy your draft and reload.' });
      }
      return await archive(req, res, path, accountId);
    } catch {
      return res.status(503).json(unavailable);
    }
  };
}

async function archive(req, res, path, accountId) {
  const saved = await get(path, { access: 'private', useCache: false });
  const current = saved ? await new Response(saved.stream).json() : { revision: 0, data: defaults() };
  if (req.method === 'GET') return res.json({ ...current, accountId });

  let payload = req.body;
  try {
    if (typeof payload === 'string') payload = JSON.parse(payload);
    if (!Number.isSafeInteger(payload?.revision) || !valid(payload.data)) throw new Error();
  } catch {
    return res.status(400).json({ error: 'Invalid journal archive.' });
  }
  if (current.revision !== payload.revision) return res.status(409).json(conflict);

  const next = { revision: current.revision + 1, data: payload.data };
  const bytes = JSON.stringify(next);
  if (Buffer.byteLength(bytes) > 1800000) return res.status(413).json({ error: 'Archive size limit reached.' });

  try {
    await put(path, bytes, {
      access: 'private', addRandomSuffix: false, allowOverwrite: Boolean(saved),
      ...(saved ? { ifMatch: saved.blob.etag } : {}), contentType: 'application/json',
    });
  } catch (error) {
    if (error instanceof BlobPreconditionFailedError ||
        (!saved && await get(path, { access: 'private', useCache: false }))) {
      return res.status(409).json(conflict);
    }
    throw error;
  }
  return res.json({ revision: next.revision });
}

export default createHandler();
