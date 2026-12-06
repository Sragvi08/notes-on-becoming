# Notes on Becoming

_Kindling Curiosity_

Notes on Becoming is a private journal built around a spiral notebook. The teal cover opens onto facing pages on desktop and one page at a time on mobile. Page turns respect reduced-motion preferences.

[Open Notes on Becoming](https://notes-on-becoming.vercel.app/)

## Start here

- **Flip through the demo** opens a read-only notebook with fictional entries. Turn pages, switch sections, and search without an account. The tea timer entry appears in Daily Log and Tech Log because it has the Technical tag.
- **Create my journal** starts a blank private notebook. Choose a unique username and a password of 15 to 128 characters. Usernames are case-insensitive and can contain 3 to 32 letters, numbers, or underscores. Signup asks for a username and password only.
- **Sign in** reopens your own notebook on any device. Use **Journal settings** to sign out or download an archive.

| Section | What you can do |
| --- | --- |
| **Daily Log** | Write dated notes, tag them, and find them by keyword, tag, or date. Long entries flow onto continuation pages. |
| **Tech Log** | Read and edit the same Daily Log entries that have a technical tag. |
| **Habit Log** | Set goals and record check-ins in weekly and monthly views. |
| **Reflections** | Write weekly or monthly reflections and link them to earlier notes. |

Settings also include handwriting and motion preferences, a full JSON export, and a Markdown export for notes. A blank notebook can import a version 1 JSON export before its first save.

## Account recovery

Signup shows a one-time recovery code. Save it somewhere safe, such as your password manager, before continuing. On the sign-in page, **Forgot password?** accepts your username, your saved recovery code, and a new password. A successful reset consumes the old code, signs out every existing session, and displays a replacement once. Save the replacement before signing in. Without the password or current recovery code, there is no way to recover the account through the app.

## How accounts and storage work

The app uses Better Auth’s scrypt password utilities and iron-session’s sealed cookies. The stock Better Auth username plugin still uses email for signup, so the application handles username-only registration and recovery. Postgres enforces username uniqueness and stores password hashes, recovery-code hashes, revocable session records, and rate limits shared across function instances. Sessions expire after 24 hours. Production cookies are Secure, HttpOnly, host-only, and SameSite=Lax. Recovery rotates the stored code hash and session version in one conditional database update. Sign-out revokes the current server-side session. [Better Auth username plugin](https://better-auth.com/docs/plugins/username) · [Better Auth password utilities](https://github.com/better-auth/better-auth/blob/main/packages/better-auth/src/crypto/password.ts) · [iron-session](https://github.com/vvo/iron-session)

Each archive lives in private Vercel Blob at `password-accounts/<internal-account-id>/archive.json`. The server gets the ID from the verified session on reads and writes. Imports save through the same archive endpoint. Exports fetch the currently signed-in archive. Revision and ETag checks prevent stale writes. The demo is bundled from `src/demo.mjs` and requires neither storage service. The former `archive.json` and `users/` paths are retained in Blob. [Vercel private Blob](https://vercel.com/docs/vercel-blob/private-storage)

Postgres is the only new external service. A standard Postgres instance works. Neon is available from the Vercel Marketplace with a free plan. Account authentication has no hosted auth subscription. [Neon for Vercel](https://vercel.com/marketplace/neon)

## Local setup

Use Node.js 24 and npm. On Windows PowerShell, use `npm.cmd` if the npm PowerShell shim is unavailable.

1. Run `npm ci`, `npm test`, and `npm run build`.
2. For account development, create a development Postgres database and connect a development private Blob store. Set the variables below in an ignored `.env.local` file.
3. Run `npm run db:migrate` to create the account, session, and rate limit tables in the database selected by `DATABASE_URL`.
4. Run `npx vercel dev --listen 3000` from the repo and open http://localhost:3000. Select the appropriate project if prompted. After template or client edits, rerun `npm run build` to regenerate the pages. The demo and cover work without database, session, or Blob credentials. [Vercel dev](https://vercel.com/docs/cli/dev)

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Server-only Postgres connection string. Use the provider’s pooled URL with TLS for Vercel. |
| `JOURNAL_SESSION_SECRET` | Server-only random value of at least 32 characters. Generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Use a separate value for each environment. |
| `BLOB_READ_WRITE_TOKEN` | Server-only token when the private Blob connection uses static credentials. |
| `BLOB_STORE_ID` | Set automatically for a Vercel private Blob connection that uses OIDC. Vercel supplies the short-lived token. |
| `JOURNAL_ORIGIN` | Exact origin with no trailing slash. Set http://localhost:3000 for local development. For a Vercel deployment, leaving it unset uses HTTPS and the request hostname supplied by Vercel. |

Run `npm run test:browser` with Chrome installed to exercise the visitor and member flows at desktop and mobile widths. Set `BROWSER_EXECUTABLE` to a Chromium executable if you use another supported browser such as Edge. The automated suites use embedded Postgres and an in-memory Blob substitute. They require no service credentials. Keep .env files, database credentials, recovery codes, and journal exports out of Git.

## Vercel deployment

1. Connect separate Postgres databases to Preview and Production. The Vercel project uses Neon for both. Set `DATABASE_URL` if the integration uses a different variable name. Preview has its own private Blob store connected through OIDC. Production uses the existing private Blob store and its `BLOB_READ_WRITE_TOKEN`.
2. Set `JOURNAL_SESSION_SECRET` in each environment and enable Vercel’s system environment variables so the app can recognize Vercel and use its client IP header. Leave `JOURNAL_ORIGIN` unset for changing Preview URLs, or set it to the exact HTTPS origin of a fixed deployment.
3. Apply the schema to each target database before testing or releasing. Run `npm run db:migrate` with that environment’s `DATABASE_URL`, or run `src/account-schema.sql` in the provider’s SQL console. No archive migration is required.
4. Deploy the feature branch as a Preview after review. Verify the public demo and exercise signup, save, sign-out, sign-in, and recovery on the preview with test accounts. Merge and deploy to Production after approval.
