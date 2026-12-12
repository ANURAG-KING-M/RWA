import { studyKeys } from '../data/studyKeys.ts';

export const KEY_VERIFY_URL = 'https://arolinks.com/NdxId';
export const KEY_UNLOCK_DURATION_MS = 24 * 60 * 60 * 1000;
const STUDY_KEY_STORAGE_KEY = 'rwa_study_key_unlock';

function normalizeStudyKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const VALID_KEY_MAP = new Map<string, string>(
  studyKeys.map((k) => [normalizeStudyKey(k), k])
);

export interface StoredStudyKeyUnlock {
  key: string;
  unlockedAt: number;
  expiresAt: number;
}

export function getStoredStudyKeyUnlock(): StoredStudyKeyUnlock | null {
  try {
    const raw = localStorage.getItem(STUDY_KEY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredStudyKeyUnlock>;
    if (
      !parsed ||
      typeof parsed.key !== 'string' ||
      typeof parsed.expiresAt !== 'number' ||
      !VALID_KEY_MAP.has(normalizeStudyKey(parsed.key))
    ) {
      localStorage.removeItem(STUDY_KEY_STORAGE_KEY);
      return null;
    }
    if (Date.now() >= parsed.expiresAt) {
      localStorage.removeItem(STUDY_KEY_STORAGE_KEY);
      return null;
    }
    return {
      key: parsed.key,
      unlockedAt: typeof parsed.unlockedAt === 'number' ? parsed.unlockedAt : Date.now(),
      expiresAt: parsed.expiresAt
    };
  } catch {
    return null;
  }
}

export function isStudyKeyUnlocked(): boolean {
  return getStoredStudyKeyUnlock() !== null;
}

export function verifyAndUnlockStudyKey(input: string): {
  ok: boolean;
  error?: string;
  unlock?: StoredStudyKeyUnlock;
} {
  const normalized = normalizeStudyKey(input);
  if (!normalized) {
    return { ok: false, error: 'Please enter your Study Key first.' };
  }

  const canonicalKey = VALID_KEY_MAP.get(normalized);
  if (!canonicalKey) {
    return {
      ok: false,
      error: 'Invalid key. Please verify via the link above to get a valid Study Key.'
    };
  }

  const now = Date.now();
  const unlock: StoredStudyKeyUnlock = {
    key: canonicalKey,
    unlockedAt: now,
    expiresAt: now + KEY_UNLOCK_DURATION_MS
  };

  try {
    localStorage.setItem(STUDY_KEY_STORAGE_KEY, JSON.stringify(unlock));
  } catch {}

  return { ok: true, unlock };
}
