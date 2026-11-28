/**
 * Supabase returns timestamptz values with a `+00:00` offset, while JavaScript's
 * toISOString() uses `Z`. Compare parsed instants, never the raw strings.
 */
export function remoteIsNewer(
  remote: string | null | undefined,
  local: string | null | undefined,
): boolean {
  if (!remote) return false;
  const remoteTime = Date.parse(remote);
  if (Number.isNaN(remoteTime)) return false;
  if (!local) return true;
  const localTime = Date.parse(local);
  if (Number.isNaN(localTime)) return true;
  return remoteTime > localTime;
}

/**
 * Poll only the row's updated_at. The full document is fetched when that timestamp
 * changes, so an open device stays in sync without shipping the whole budget every tick.
 */
export const REMOTE_POLL_MS = 4_000;

/** What the database answers to a conflict-safe save. */
export type SaveOutcome =
  | { status: 'saved'; updatedAt: string | null }
  | { status: 'conflict'; updatedAt: string; data: unknown }
  | { status: 'unauthorized' }
  | { status: 'unusable' };

/**
 * Reads the JSON the walnut_save function returns. Unknown shapes are reported, never
 * guessed at, so a stale function on the server cannot be mistaken for a successful save.
 */
export function readSaveOutcome(payload: unknown): SaveOutcome {
  if (!payload || typeof payload !== 'object') return { status: 'unusable' };
  const result = payload as { status?: unknown; updatedAt?: unknown; data?: unknown };

  if (result.status === 'saved') {
    return { status: 'saved', updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : null };
  }
  if (result.status === 'unauthorized') return { status: 'unauthorized' };
  if (result.status === 'conflict') {
    if (typeof result.updatedAt !== 'string' || !result.data || typeof result.data !== 'object') {
      return { status: 'unusable' };
    }
    return { status: 'conflict', updatedAt: result.updatedAt, data: result.data };
  }
  return { status: 'unusable' };
}
