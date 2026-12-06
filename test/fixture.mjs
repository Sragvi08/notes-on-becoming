import { mock } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';

export async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile(new URL('../src/account-schema.sql', import.meta.url), 'utf8'));

  const records = new Map([['archive.json', { body: 'legacy archive', etag: 'legacy' }]]);
  class Conflict extends Error {}
  mock.module('@vercel/blob', { exports: {
    BlobPreconditionFailedError: Conflict,
    async get(path, options) {
      if (options.access !== 'private' || options.useCache !== false) throw new Error('Unexpected read mode');
      const record = records.get(path);
      return record ? { stream: record.body, blob: { etag: record.etag } } : null;
    },
    async put(path, body, options) {
      if (options.access !== 'private' || options.addRandomSuffix) throw new Error('Unexpected write mode');
      const record = records.get(path);
      if (record && !options.allowOverwrite) throw new Error('Already exists');
      if (record && record.etag !== options.ifMatch) throw new Conflict();
      records.set(path, { body, etag: randomBytes(8).toString('hex') });
    },
  } });
  const { createHandler } = await import('../api/journal.js');
  let databaseCalls = 0;
  const handler = createHandler(() => {
    databaseCalls++;
    return db;
  });
  return { db, records, handler, databaseCalls: () => databaseCalls };
}

export async function serve(t, handler) {
  const { rewrites } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const routes = new Map(rewrites.map(({ source, destination }) => [
    source, new URL(destination, 'http://localhost').searchParams.get('route'),
  ]));
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    req.query = Object.fromEntries(url.searchParams);
    req.query.route = routes.get(url.pathname);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.headers['content-type'] === 'application/json') req.body = JSON.parse(Buffer.concat(chunks).toString());
    res.status = code => { res.statusCode = code; return res };
    res.send = html => res.end(html);
    res.json = value => res.setHeader('Content-Type', 'application/json').end(JSON.stringify(value));
    res.redirect = (code, path) => res.status(code).setHeader('Location', path).end();
    await handler(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}
