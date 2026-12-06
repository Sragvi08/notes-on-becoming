import { readFile } from 'node:fs/promises';
import { database } from './database.mjs';

const db = database();
try {
  await db.query(await readFile(new URL('./account-schema.sql', import.meta.url), 'utf8'));
  console.log('Journal account tables are ready.');
} finally {
  await db.end();
}
