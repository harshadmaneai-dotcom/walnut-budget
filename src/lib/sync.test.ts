import { describe, expect, it } from 'vitest';
import { readSaveOutcome, remoteIsNewer } from './sync';

describe('remoteIsNewer', () => {
  it('accepts a newer timestamp across Supabase and JavaScript formats', () => {
    expect(remoteIsNewer('2026-11-12T16:40:28+00:00', '2026-11-12T16:40:27Z')).toBe(true);
  });

  it('rejects an older timestamp', () => {
    expect(remoteIsNewer('2026-11-12T16:40:27+00:00', '2026-11-12T16:40:28Z')).toBe(false);
  });

  it('treats equal instants as not newer, even with different offsets', () => {
    expect(remoteIsNewer('2026-11-12T16:40:28.184+00:00', '2026-11-12T16:40:28.184Z')).toBe(false);
  });

  it('uses the first remote timestamp when there is no local baseline', () => {
    expect(remoteIsNewer('2026-11-12T16:40:28Z', null)).toBe(true);
    expect(remoteIsNewer(null, null)).toBe(false);
  });

  it('ignores unusable remote timestamps', () => {
    expect(remoteIsNewer('', '2026-11-12T16:40:28Z')).toBe(false);
    expect(remoteIsNewer('not-a-date', '2026-11-12T16:40:28Z')).toBe(false);
    expect(remoteIsNewer(undefined, '2026-11-12T16:40:28Z')).toBe(false);
  });
});

describe('readSaveOutcome', () => {
  it('reads a successful save', () => {
    expect(readSaveOutcome({ status: 'saved', updatedAt: '2026-11-12T16:40:28+00:00' })).toEqual({
      status: 'saved',
      updatedAt: '2026-11-12T16:40:28+00:00',
    });
  });

  it('keeps the server copy when the write was refused', () => {
    const doc = { version: 2, transactions: [] };
    expect(readSaveOutcome({ status: 'conflict', updatedAt: '2026-11-12T16:40:28Z', data: doc })).toEqual({
      status: 'conflict',
      updatedAt: '2026-11-12T16:40:28Z',
      data: doc,
    });
  });

  it('reports a missing session', () => {
    expect(readSaveOutcome({ status: 'unauthorized' })).toEqual({ status: 'unauthorized' });
  });

  it('refuses shapes it does not understand instead of treating them as saved', () => {
    expect(readSaveOutcome(null)).toEqual({ status: 'unusable' });
    expect(readSaveOutcome('ok')).toEqual({ status: 'unusable' });
    expect(readSaveOutcome({})).toEqual({ status: 'unusable' });
    expect(readSaveOutcome({ status: 'saved', updatedAt: 5 })).toEqual({
      status: 'saved',
      updatedAt: null,
    });
    expect(readSaveOutcome({ status: 'conflict', updatedAt: '2026-11-12T16:40:28Z' })).toEqual({
      status: 'unusable',
    });
    expect(readSaveOutcome({ status: 'conflict', data: { version: 2 } })).toEqual({
      status: 'unusable',
    });
  });
});
