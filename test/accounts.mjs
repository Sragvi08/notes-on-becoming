import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fixture } from './fixture.mjs';

const host = 'notebook.example';
const origin = 'https://' + host;
const password = 'A long example password';
const nextPassword = 'A different example password';

test('username accounts, archive isolation, recovery, and shared rate limits', async t => {
  process.env.JOURNAL_ORIGIN = origin;
  process.env.JOURNAL_SESSION_SECRET = randomBytes(32).toString('hex');
  const { handler, db, records, databaseCalls } = await fixture(t);
  function browser(ip) {
    let cookie = '';
    return async (route, options = {}) => {
      const { body, method = body ? 'POST' : 'GET', query, headers } = options;
      const h = {};
      const r = {
        code: 200,
        setHeader(k, v) { h[k] = v; return this },
        status(v) { this.code = v; return this },
        json(value) { this.value = value; return this },
        send(value) { return this.json(value) },
        redirect(code, path) { return this.status(code).json(path) },
        end() { return this },
      };
      await handler({
        method, body, query: { route, ...query }, socket: { remoteAddress: ip },
        headers: { host, origin, cookie, 'content-type': 'application/json', ...headers },
      }, r);
      if (h['Set-Cookie']) cookie = h['Set-Cookie'].split(';')[0];
      return { status: r.code, data: r.value, headers: h };
    };
  }

  const alice = browser('192.0.2.1');
  const bob = browser('192.0.2.2');
  const guest = browser('192.0.2.3');
  const create = (call, username) => call('signup', { body: { username, password } });
  const login = (call, username, entered = password) => call('login', { body: { username, password: entered } });
  const recover = (call, code) => call('recover', {
    body: { username: 'alice', password: nextPassword, recoveryCode: code },
  });
  const write = (call, snapshot, account = snapshot.accountId) => call('archive', {
    method: 'PUT', body: snapshot, headers: { 'x-journal-account': account },
  });

  assert.match((await guest('home')).data, /Flip through the demo/);
  assert.match((await guest('demo')).data, /demo-timer/);
  assert.equal(databaseCalls(), 0);
  assert.equal((await guest('archive')).status, 401);
  assert.equal((await guest('journal')).data, '/login');
  assert.equal((await guest('owner')).status, 404);
  assert.equal((await guest('options')).status, 404);
  assert.equal((await guest('signup', { body: {}, headers: { origin: 'https://elsewhere.example' } })).status, 403);

  const signup = await create(alice, 'Alice');
  assert.equal(signup.status, 201);
  assert.match(signup.headers['Set-Cookie'], /^__Host-journal-session=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=86400; Secure$/);
  const code = signup.data.recoveryCode;
  assert.equal((await create(bob, 'bob')).status, 201);
  assert.equal((await create(guest, ' ALICE ')).status, 409);
  const duplicate = await Promise.all([create(guest, 'same_name'), create(guest, 'SAME_NAME')]);
  assert.deepEqual(duplicate.map(result => result.status).sort(), [201, 409]);
  const wrong = await login(guest, 'alice', 'wrong example password');
  const missing = await login(guest, 'unknown');
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.data, missing.data);

  const initial = (await alice('archive')).data;
  assert.equal(initial.revision, 0);
  assert.deepEqual(initial.data.notes, []);
  initial.data.notes.push({ id: 'shared', date: '2026-11-24', body: 'Alice private note', tags: ['tag2'] });
  const firstWrites = await Promise.all([write(alice, initial), write(alice, initial)]);
  assert.deepEqual(firstWrites.map(result => result.status).sort(), [200, 409]);
  assert.equal((await write(alice, initial)).status, 409);
  const saved = (await alice('archive')).data;
  const updates = await Promise.all([write(alice, saved), write(alice, saved)]);
  assert.deepEqual(updates.map(result => result.status).sort(), [200, 409]);

  const bobRead = (await bob('archive', { query: { accountId: initial.accountId } })).data;
  assert.notEqual(bobRead.accountId, initial.accountId);
  assert.deepEqual(bobRead.data.notes, []);
  assert.equal((await write(bob, initial)).status, 409);
  const invalid = structuredClone(bobRead);
  invalid.data.tags[0].color = '#ffffff" data-invalid="true';
  assert.equal((await write(bob, invalid)).status, 400);
  assert.equal((await write(bob, { ...bobRead, accountId: initial.accountId }, bobRead.accountId)).status, 200);
  assert.equal((await alice('archive')).data.data.notes[0].id, 'shared');
  assert.equal(records.get('archive.json').body, 'legacy archive');

  const returning = browser('192.0.2.4');
  assert.equal((await login(returning, 'ALICE')).status, 200);
  assert.equal((await returning('archive')).data.data.notes[0].body, 'Alice private note');
  assert.equal((await recover(guest, '0'.repeat(64))).status, 401);
  const resets = await Promise.all([recover(guest, code), recover(bob, code)]);
  assert.deepEqual(resets.map(result => result.status).sort(), [200, 401]);
  const freshCode = resets.find(result => result.status === 200).data.recoveryCode;
  assert.notEqual(freshCode, code);
  assert.equal((await recover(guest, code)).status, 401);
  assert.equal((await alice('archive')).status, 401);
  assert.equal((await returning('archive')).status, 401);
  assert.equal((await login(returning, 'alice')).status, 401);
  assert.equal((await login(returning, 'alice', nextPassword)).status, 200);
  assert.equal((await returning('archive')).data.accountId, initial.accountId);
  const { rows: [account] } = await db.query("SELECT * FROM journal_accounts WHERE username = 'alice'");
  assert.notEqual(account.password_hash, nextPassword);
  assert.match(account.recovery_hash, /^[a-f0-9]{64}$/);
  assert.notEqual(account.recovery_hash, freshCode.replaceAll('-', ''));

  const signedIn = await login(returning, 'alice', nextPassword);
  assert.equal((await returning('logout')).status, 405);
  assert.equal((await returning('logout', { method: 'POST' })).status, 303);
  assert.equal((await returning('archive', { headers: { cookie: signedIn.headers['Set-Cookie'].split(';')[0] } })).status, 401);
  await login(returning, 'alice', nextPassword);
  await db.query('UPDATE journal_sessions SET expires_at = now()');
  assert.equal((await returning('archive')).status, 401);
  assert.equal((await recover(guest, freshCode)).status, 200);
  assert.equal((await recover(guest, freshCode)).status, 429);

  const limited = browser('192.0.2.5');
  for (let i = 0; i < 5; i++) assert.equal((await create(limited, '')).status, 400);
  assert.equal((await create(limited, 'new_reader')).status, 429);
  for (let i = 0; i < 10; i++) assert.equal((await login(limited, 'another', '')).status, 401);
  assert.equal((await login(browser('192.0.2.6'), 'another')).status, 429);
});
