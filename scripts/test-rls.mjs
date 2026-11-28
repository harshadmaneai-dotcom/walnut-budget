#!/usr/bin/env node
/**
 * Proves the row-level security policies with two real accounts.
 *
 * The app's privacy claim rests on one migration, and nothing tested it. This creates two
 * throwaway users through the service key, signs each in through the public key, and then
 * checks that one account cannot read, update or insert rows for the other — and that an
 * anonymous client reads nothing at all.
 *
 * Usage (local Supabase, after `npx supabase start`):
 *   SUPABASE_TEST_URL=http://127.0.0.1:54321 \
 *   SUPABASE_TEST_ANON_KEY=<anon key> \
 *   SUPABASE_TEST_SERVICE_KEY=<service_role key> \
 *   npm run test:rls
 *
 * It refuses to run against a hosted project unless ALLOW_REMOTE_RLS_TEST=1, because it
 * creates and deletes users.
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_TEST_URL;
const anonKey = process.env.SUPABASE_TEST_ANON_KEY;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_KEY;

if (!url || !anonKey || !serviceKey) {
  console.error(
    'Set SUPABASE_TEST_URL, SUPABASE_TEST_ANON_KEY and SUPABASE_TEST_SERVICE_KEY.\n' +
      'For a local stack, run `npx supabase status` and copy the API URL, anon and service_role keys.',
  );
  process.exit(2);
}

const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url);
if (!isLocal && process.env.ALLOW_REMOTE_RLS_TEST !== '1') {
  console.error(`Refusing to create test users against ${url}. Set ALLOW_REMOTE_RLS_TEST=1 to override.`);
  process.exit(2);
}

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function anonymous() {
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const stamp = Date.now();
const created = [];
let failures = 0;

function check(name, ok, detail) {
  if (ok) {
    console.log(`  ok    ${name}`);
    return;
  }
  failures += 1;
  console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function makeUser(label) {
  const email = `rls-${label}-${stamp}@walnut.test`;
  const password = `test-${stamp}-${label}`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  created.push(data.user.id);

  const client = anonymous();
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;
  return { id: data.user.id, client };
}

try {
  console.log(`Checking row-level security on ${url}`);
  const a = await makeUser('a');
  const b = await makeUser('b');
  const doc = { version: 7, marker: stamp };

  const { error: writeError } = await a.client
    .from('walnut_data')
    .upsert({ user_id: a.id, version: 7, data: doc });
  check('owner can write their own document', !writeError, writeError?.message);

  const { data: bRead, error: bReadError } = await b.client
    .from('walnut_data')
    .select('user_id')
    .eq('user_id', a.id);
  check('another user cannot read it', !bReadError && (bRead ?? []).length === 0, bReadError?.message);

  const { data: bUpdate, error: bUpdateError } = await b.client
    .from('walnut_data')
    .update({ data: { version: 7, hacked: true } })
    .eq('user_id', a.id)
    .select('user_id');
  check(
    'another user cannot update it',
    Boolean(bUpdateError) || (bUpdate ?? []).length === 0,
    bUpdateError?.message,
  );

  const { error: bInsertError } = await b.client
    .from('walnut_data')
    .insert({ user_id: a.id, version: 7, data: doc });
  check('another user cannot insert as the owner', Boolean(bInsertError));

  const { data: anonRead, error: anonError } = await anonymous()
    .from('walnut_data')
    .select('user_id');
  check(
    'an anonymous client reads nothing',
    Boolean(anonError) || (anonRead ?? []).length === 0,
    anonError?.message,
  );

  const { error: backupError } = await a.client
    .from('walnut_backups')
    .insert({ user_id: a.id, version: 7, bytes: JSON.stringify(doc).length, data: doc });
  check('owner can add a backup', !backupError, backupError?.message);

  const { data: bBackups, error: bBackupReadError } = await b.client
    .from('walnut_backups')
    .select('id')
    .eq('user_id', a.id);
  check(
    'another user cannot read backups',
    Boolean(bBackupReadError) || (bBackups ?? []).length === 0,
    bBackupReadError?.message,
  );

  const { error: bBackupInsert } = await b.client
    .from('walnut_backups')
    .insert({ user_id: a.id, version: 7, bytes: 1, data: doc });
  check('another user cannot add a backup for the owner', Boolean(bBackupInsert));
} catch (err) {
  failures += 1;
  console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  for (const id of created) {
    await admin.auth.admin.deleteUser(id).catch(() => {});
  }
}

if (failures > 0) {
  console.error(`\n${failures} RLS check(s) failed.`);
  process.exit(1);
}
console.log('\nAll RLS checks passed.');
