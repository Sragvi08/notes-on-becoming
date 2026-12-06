import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { hashPassword, verifyPassword } from '@better-auth/utils/password';
import { sealData, unsealData } from 'iron-session';

const DAY = 86400;
const WINDOW = 900;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const USERNAME = /^[a-z0-9_]{3,32}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const passwordOK = value => typeof value === 'string' && value.length >= 15 &&
  value.length <= 128 && !value.includes('\0');
const newCode = () => randomBytes(32).toString('hex').match(/.{8}/g).join('-');
const codeHash = value => digest(value.replace(/-/g, '').toLowerCase());
const signInError = { error: 'Invalid username or password.' };
const recoveryError = { error: 'Invalid username or recovery code.' };
let dummyHash;

export function archivePath(accountId) {
  return UUID.test(accountId ?? '') ? 'password-accounts/' + accountId + '/archive.json' : null;
}

export function requestOrigin(req) {
  if (process.env.JOURNAL_ORIGIN) return process.env.JOURNAL_ORIGIN;
  return process.env.VERCEL === '1' && req.headers.host ? 'https://' + req.headers.host : '';
}

function secureCookie(req) {
  const development = process.env.NODE_ENV !== 'production' &&
    (!process.env.VERCEL_ENV || process.env.VERCEL_ENV === 'development');
  const loopback = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(requestOrigin(req)) &&
    requestOrigin(req) === 'http://' + req.headers.host;
  return !development || !loopback;
}

function cookieName(req) {
  return secureCookie(req) ? '__Host-journal-session' : 'journal-session-local';
}

function setCookie(req, res, value, age) {
  res.setHeader('Set-Cookie', cookieName(req) + '=' + value +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age + (secureCookie(req) ? '; Secure' : ''));
}

async function sessionId(req, secret) {
  const name = cookieName(req);
  const raw = req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(name + '='))?.slice(name.length + 1);
  if (!raw || raw.length > 2048) return null;
  const session = await unsealData(raw, { password: secret, ttl: DAY });
  return UUID.test(session.sid ?? '') ? session.sid : null;
}

export async function accountIdFor(req, db, secret) {
  const sid = await sessionId(req, secret);
  if (!sid) return null;
  const { rows } = await db.query(
    `SELECT s.account_id FROM journal_sessions s JOIN journal_accounts a ON a.id = s.account_id
     WHERE s.id = $1 AND s.expires_at > now() AND s.session_version = a.session_version`, [sid]);
  return rows[0]?.account_id ?? null;
}

async function increment(db, key, limit) {
  const { rows } = await db.query(
    `INSERT INTO journal_rate_limits (key, attempts, expires_at)
     VALUES ($1, 1, now() + $2 * interval '1 second')
     ON CONFLICT (key) DO UPDATE SET
       attempts = CASE WHEN journal_rate_limits.expires_at <= now() THEN 1
                       ELSE journal_rate_limits.attempts + 1 END,
       expires_at = CASE WHEN journal_rate_limits.expires_at <= now() THEN excluded.expires_at
                         ELSE journal_rate_limits.expires_at END
     WHERE journal_rate_limits.expires_at <= now() OR journal_rate_limits.attempts < $3
     RETURNING attempts`, [key, WINDOW, limit]);
  return rows.length > 0;
}

async function allowed(req, db, secret, action, username) {
  const forwarded = req.headers['x-vercel-forwarded-for'];
  const ip = process.env.VERCEL === '1' && typeof forwarded === 'string' && isIP(forwarded)
    ? forwarded : req.socket?.remoteAddress || 'unknown';
  const key = (scope, value) => createHmac('sha256', secret)
    .update(action + ':' + scope + ':' + value).digest('hex');
  await db.query(`DELETE FROM journal_rate_limits WHERE key IN (
    SELECT key FROM journal_rate_limits WHERE expires_at <= now() LIMIT 50
  ) AND expires_at <= now()`);
  if (!await increment(db, key('ip', ip), { signup: 5, login: 30, recover: 15 }[action])) return false;
  return action === 'signup' || !USERNAME.test(username) ||
    increment(db, key('username', username), action === 'login' ? 10 : 5);
}

async function openSession(req, res, db, secret, account, registration) {
  const sid = randomUUID();
  const sealed = await sealData({ sid }, { password: secret, ttl: DAY });
  await db.query(`DELETE FROM journal_sessions WHERE id IN (
    SELECT id FROM journal_sessions WHERE expires_at <= now() LIMIT 50
  )`);
  const result = registration
    ? await db.query(
      `WITH new_account AS (
         INSERT INTO journal_accounts (id, username, password_hash, recovery_hash)
         VALUES ($1, $2, $3, $4) ON CONFLICT (username) DO NOTHING RETURNING id, session_version
       )
       INSERT INTO journal_sessions (id, account_id, session_version, expires_at)
       SELECT $5, id, session_version, now() + $6 * interval '1 second' FROM new_account RETURNING id`,
      [account.id, registration.username, registration.passwordHash, registration.recoveryHash, sid, DAY])
    : await db.query(
      `INSERT INTO journal_sessions (id, account_id, session_version, expires_at)
       SELECT $1, id, session_version, now() + $2 * interval '1 second' FROM journal_accounts
       WHERE id = $3 AND session_version = $4 RETURNING id`,
      [sid, DAY, account.id, account.session_version]);
  if (result.rows.length === 0) return false;
  setCookie(req, res, sealed, DAY);
  return true;
}

export async function accountAction(req, res, db, secret, action) {
  if (action === 'logout') {
    const sid = await sessionId(req, secret);
    if (sid) await db.query('DELETE FROM journal_sessions WHERE id = $1', [sid]);
    setCookie(req, res, '', 0);
    return res.redirect(303, '/');
  }

  const { username: entered, password, recoveryCode } = req.body ?? {};
  const username = typeof entered === 'string' && entered.length <= 64 ? entered.trim().toLowerCase() : '';
  if (!await allowed(req, db, secret, action, username)) {
    res.setHeader('Retry-After', String(WINDOW));
    return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  }

  if (action === 'signup') {
    if (!USERNAME.test(username)) {
      return res.status(400).json({ error: 'Use 3 to 32 letters, numbers, or underscores for your username.' });
    }
    if (!passwordOK(password)) return passwordError(res);
    const code = newCode();
    const created = await openSession(req, res, db, secret, { id: randomUUID() }, {
      username, passwordHash: await hashPassword(password), recoveryHash: codeHash(code),
    });
    if (!created) return res.status(409).json({ error: 'That username is already taken.' });
    return res.status(201).json({ recoveryCode: code });
  }

  const { rows: [account] } = await db.query(
    'SELECT id, password_hash, recovery_hash, session_version FROM journal_accounts WHERE username = $1',
    [USERNAME.test(username) ? username : '']);

  if (action === 'login') {
    if (!passwordOK(password)) return res.status(401).json(signInError);
    const hash = account?.password_hash ?? await (dummyHash ??= hashPassword(randomBytes(32).toString('hex')));
    const matches = await verifyPassword(hash, password);
    if (!account || !matches || !await openSession(req, res, db, secret, account)) {
      return res.status(401).json(signInError);
    }
    return res.json({ ok: true });
  }

  if (!passwordOK(password)) return passwordError(res);
  const value = typeof recoveryCode === 'string' && recoveryCode.length <= 72 ? recoveryCode.trim() : '';
  const wellFormed = /^(?:[a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{8}){7})$/i.test(value);
  const submitted = codeHash(value);
  const matches = timingSafeEqual(Buffer.from(submitted, 'hex'),
    Buffer.from(account?.recovery_hash ?? '0'.repeat(64), 'hex'));
  if (!account || !wellFormed || !matches) return res.status(401).json(recoveryError);

  const code = newCode();
  // The conditional update both consumes the code and revokes every earlier session.
  const result = await db.query(
    `UPDATE journal_accounts SET password_hash = $1, recovery_hash = $2,
       session_version = session_version + 1
     WHERE id = $3 AND recovery_hash = $4 RETURNING id`,
    [await hashPassword(password), codeHash(code), account.id, submitted]);
  if (result.rows.length === 0) return res.status(401).json(recoveryError);
  setCookie(req, res, '', 0);
  return res.json({ recoveryCode: code });
}

function passwordError(res) {
  return res.status(400).json({ error: 'Use a password between 15 and 128 characters.' });
}
