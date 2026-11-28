import type { AppData } from './types';
import { readSaveOutcome } from './sync';
import { supabase } from './supabase';

/** One row per account. RLS on the table restricts every operation to auth.uid(). */
export const DATA_TABLE = 'walnut_data';

export const remoteEnabled = Boolean(supabase);

export interface RemoteDocument {
  data: AppData;
  updatedAt: string;
}

interface RemoteError {
  message?: string;
  code?: string;
  details?: string;
}

function isMissingTable(err: RemoteError): boolean {
  const text = `${err.code ?? ''} ${err.message ?? ''} ${err.details ?? ''}`.toLowerCase();
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    text.includes('does not exist') ||
    text.includes('could not find the table')
  );
}

function toMessage(err: unknown): Error {
  if (err && typeof err === 'object') {
    const remote = err as RemoteError;
    if (isMissingTable(remote)) {
      return new Error('The Walnut database is not set up yet. Run the SQL migration in Supabase.');
    }
    if (remote.message) return new Error(remote.message);
  }
  return new Error(String(err));
}

export async function fetchRemote(userId: string): Promise<RemoteDocument | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from(DATA_TABLE)
    .select('data, updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw toMessage(error);
  if (!data || data.data == null) return null;
  return {
    data: data.data as AppData,
    updatedAt: typeof data.updated_at === 'string' ? data.updated_at : '',
  };
}

/**
 * A tiny read used by the live-sync poll. It never transfers the budget document, only the
 * server timestamp that changes when another device writes it.
 */
export async function fetchRemoteTimestamp(userId: string): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from(DATA_TABLE)
    .select('updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw toMessage(error);
  return typeof data?.updated_at === 'string' ? data.updated_at : null;
}

/** Cloud snapshots, written nightly by the database job and on demand from Settings. */
export interface CloudBackupInfo {
  id: number;
  takenAt: string;
  version: number;
  bytes: number;
}

const BACKUP_TABLE = 'walnut_backups';

export async function listBackups(userId: string, limit = 10): Promise<CloudBackupInfo[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from(BACKUP_TABLE)
    .select('id, taken_at, version, bytes')
    .eq('user_id', userId)
    .order('taken_at', { ascending: false })
    .limit(limit);
  if (error) throw toMessage(error);
  return (data ?? []).map((row) => ({
    id: Number(row.id),
    takenAt: typeof row.taken_at === 'string' ? row.taken_at : '',
    version: Number(row.version ?? 0),
    bytes: Number(row.bytes ?? 0),
  }));
}

/** A manual snapshot, so a risky edit has a server-side copy even between nightly runs. */
export async function createBackup(userId: string, doc: AppData): Promise<void> {
  if (!supabase) return;
  const bytes = new TextEncoder().encode(JSON.stringify(doc)).length;
  const { error } = await supabase.from(BACKUP_TABLE).insert({
    user_id: userId,
    version: doc.version,
    bytes,
    data: doc,
  });
  if (error) throw toMessage(error);
}

export async function fetchBackup(userId: string, id: number): Promise<AppData | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from(BACKUP_TABLE)
    .select('data')
    .eq('user_id', userId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw toMessage(error);
  return (data?.data as AppData | undefined) ?? null;
}

function isMissingFunction(err: RemoteError): boolean {
  const text = `${err.code ?? ''} ${err.message ?? ''}`.toLowerCase();
  return (
    err.code === 'PGRST202' ||
    err.code === '42883' ||
    text.includes('could not find the function') ||
    text.includes('function public.walnut_save')
  );
}

/** A save either landed (with the row's new timestamp) or lost a race to another device. */
export type SaveResult =
  | { status: 'saved'; updatedAt: string | null }
  | { status: 'conflict'; updatedAt: string; data: AppData };

/**
 * Saves the document. `expectedUpdatedAt` is the timestamp this device last saw for the row;
 * the database replaces it only if it still holds that timestamp, so a device that was offline
 * cannot quietly discard a newer edit made elsewhere. A refused write returns the server copy
 * for the app to offer instead of overwriting it.
 */
export async function saveRemote(
  userId: string,
  doc: AppData,
  expectedUpdatedAt: string | null = null,
): Promise<SaveResult> {
  if (!supabase) return { status: 'saved', updatedAt: null };

  const { data, error } = await supabase.rpc('walnut_save', {
    p_version: doc.version,
    p_data: doc,
    p_expected: expectedUpdatedAt,
  });

  if (!error) {
    const outcome = readSaveOutcome(data);
    if (outcome.status === 'conflict') {
      return { status: 'conflict', updatedAt: outcome.updatedAt, data: outcome.data as AppData };
    }
    if (outcome.status === 'saved') return outcome;
    if (outcome.status === 'unauthorized') {
      throw new Error('Your session has expired. Sign in again to keep syncing.');
    }
    throw new Error('The server did not confirm the save. Try again in a moment.');
  }

  // A database that has not run the latest migration has no walnut_save function. Keep
  // saving with the old upsert until it does, so the app is never blocked on a migration.
  if (!isMissingFunction(error)) throw toMessage(error);

  const { data: legacy, error: legacyError } = await supabase
    .from(DATA_TABLE)
    .upsert({
      user_id: userId,
      version: doc.version,
      data: doc,
      updated_at: new Date().toISOString(),
    })
    .select('updated_at')
    .single();
  if (legacyError) throw toMessage(legacyError);
  return {
    status: 'saved',
    updatedAt: typeof legacy?.updated_at === 'string' ? legacy.updated_at : null,
  };
}
