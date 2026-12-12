import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  initializeFirestore,
  getFirestore,
  doc,
  getDocFromServer,
  setDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  where,
  limit,
  setLogLevel,
  type Firestore
} from 'firebase/firestore';

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyCur7i-xG-8HpER-7O_Oh7r_ix4kBzicTk',
  authDomain: 'rwa-d1778.firebaseapp.com',
  projectId: 'rwa-d1778',
  storageBucket: 'rwa-d1778.firebasestorage.app',
  messagingSenderId: '475272819469',
  appId: '1:475272819469:web:529a8ddca56d1091bcb644',
  measurementId: 'G-EZE299NS2Y'
};

export const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const FIRESTORE_OP_TIMEOUT_MS = 3200;
const FIRESTORE_RETRY_COOLDOWN_MS = 60_000;
const FIRESTORE_OK_CACHE_MS = 60_000;

export interface FirestoreUserRecord {
  accountDocId: string;
  accountKey: string;
  userId: string;
  mobile: string;
  email: string;
  firstName: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  deviceId: string;
  authMethod: 'otp' | 'password' | 'pin';
  username?: string;
  usernameLower?: string;
  pin?: string;
  unlockedBatchIds: string[];
  enrolledIds: string[];
  syncedBatches: Array<Record<string, unknown>>;
  fullCacheCompletedAt?: string;
  cachedCourseIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FirestorePinRecord {
  username: string;
  usernameLower: string;
  pin: string;
  accountDocId: string;
  accountKey: string;
  userId: string;
  mobile: string;
  email: string;
  firstName: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  deviceId: string;
  unlockedBatchIds: string[];
  syncedBatches: Array<Record<string, unknown>>;
  createdAt: string;
  updatedAt: string;
}

export interface FirestoreSessionRecord {
  sessionId: string;
  accountDocId: string;
  accountKey: string;
  userId: string;
  mobile: string;
  email: string;
  firstName: string;
  username?: string;
  token: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  deviceId: string;
  createdAt: string;
  expiresAt: string;
  expiresAtMs: number;
  updatedAt: string;
}

export interface FirestoreCourseCacheRecord {
  courseId: string;
  batch?: Record<string, unknown>;
  parentCourseId?: string;
  isCombo?: boolean;
  childCourseIds?: string[];
  extras?: {
    live: unknown[];
    recent: unknown[];
    tests: unknown[];
  };
  cachedAt: string;
  updatedAt: string;
}

export interface FirestoreFolderCacheRecord {
  docId: string;
  courseId: string;
  parentId: string;
  unlocked: boolean;
  items: unknown[];
  updatedAt: string;
}

export interface FirestoreStreamCacheRecord {
  docId: string;
  courseId: string;
  videoId: string;
  title: string;
  decoded_video_link: string;
  file_link?: string;
  qualities?: Array<{ quality: string; url: string }>;
  decoded_pdf_link: string | null;
  class_pdfs?: Array<{ id: string; title: string; pdf_link: string }>;
  thumbnail?: string;
  isLiveClass?: boolean;
  updatedAt: string;
}

let firebaseAppInstance: FirebaseApp | null = null;
let firestoreInstance: Firestore | null = null;
let lastDeniedAt = 0;
let lastVerifiedOkAt = 0;
let lastFirestoreError: string | null = null;
let probeInFlight: Promise<{ ok: boolean; error?: string }> | null = null;

function getFirestoreDb(): Firestore {
  if (firestoreInstance) return firestoreInstance;
  setLogLevel('silent');
  if (getApps().length > 0) {
    firebaseAppInstance = getApps()[0]!;
    firestoreInstance = getFirestore(firebaseAppInstance);
  } else {
    firebaseAppInstance = initializeApp(FIREBASE_CONFIG);
    firestoreInstance = initializeFirestore(firebaseAppInstance, {
      experimentalAutoDetectLongPolling: true
    });
  }
  return firestoreInstance;
}

export function toSafeFirestoreDocId(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 'empty';
  return Buffer.from(trimmed, 'utf8').toString('base64url');
}

function stripUndefined<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

function isPermissionOrUnavailableError(err: unknown): boolean {
  const msg = String((err as Error)?.message || err || '').toLowerCase();
  return (
    msg.includes('permission_denied') ||
    msg.includes('permission-denied') ||
    msg.includes('permission denied') ||
    msg.includes('access_denied') ||
    msg.includes('offline') ||
    msg.includes('timeout') ||
    msg.includes('http 403')
  );
}

function shouldSkipFirestoreAttempt(): boolean {
  if (!lastDeniedAt) return false;
  return Date.now() - lastDeniedAt < FIRESTORE_RETRY_COOLDOWN_MS;
}

function markFirestoreSuccess() {
  lastDeniedAt = 0;
  lastVerifiedOkAt = Date.now();
  lastFirestoreError = null;
}

function markFirestoreFailure(err: unknown) {
  const msg = String((err as Error)?.message || err || 'Firestore error');
  lastFirestoreError = msg;
  lastVerifiedOkAt = 0;
  if (isPermissionOrUnavailableError(err)) {
    lastDeniedAt = Date.now();
  }
}

async function withTimeout<T>(promise: Promise<T>, label: string, timeoutMs = FIRESTORE_OP_TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Firestore ${label} timeout (${timeoutMs}ms)`)), timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function getFirestoreStatus(): { available: boolean; lastError: string | null } {
  return {
    available: !shouldSkipFirestoreAttempt() && !lastFirestoreError,
    lastError: lastFirestoreError
  };
}

export async function probeFirestoreConnection(force = false): Promise<{ ok: boolean; error?: string }> {
  if (!force) {
    if (shouldSkipFirestoreAttempt()) {
      return { ok: false, error: lastFirestoreError || 'Firestore cooldown active' };
    }
    if (lastVerifiedOkAt && Date.now() - lastVerifiedOkAt < FIRESTORE_OK_CACHE_MS) {
      return { ok: true };
    }
  }
  if (probeInFlight) return probeInFlight;

  probeInFlight = (async () => {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        FIREBASE_CONFIG.projectId
      )}/databases/(default)/documents/rwa_meta/health?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`;
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(url, { signal: controller.signal }).finally(() => clearTimeout(t));
      if (res.ok || res.status === 404) {
        markFirestoreSuccess();
        return { ok: true };
      }
      const bodyText = await res.text().catch(() => '');
      const errMsg = `Firestore HTTP ${res.status}: ${bodyText.slice(0, 220)}`;
      markFirestoreFailure(new Error(errMsg));
      return { ok: false, error: errMsg };
    } catch (err) {
      markFirestoreFailure(err);
      return { ok: false, error: (err as Error).message };
    } finally {
      probeInFlight = null;
    }
  })();

  return probeInFlight;
}

async function ensureFirestoreReady(): Promise<boolean> {
  if (shouldSkipFirestoreAttempt()) return false;
  if (lastVerifiedOkAt && Date.now() - lastVerifiedOkAt < FIRESTORE_OK_CACHE_MS) return true;
  const probe = await probeFirestoreConnection(false);
  return probe.ok;
}

async function safeGetDoc<T>(collectionName: string, docId: string): Promise<T | null> {
  if (!(await ensureFirestoreReady())) return null;
  try {
    const db = getFirestoreDb();
    const ref = doc(db, collectionName, docId);
    const snap = await withTimeout(getDocFromServer(ref), `get ${collectionName}/${docId}`);
    markFirestoreSuccess();
    return snap.exists() ? (snap.data() as T) : null;
  } catch (err) {
    markFirestoreFailure(err);
    return null;
  }
}

async function safeSetDoc(collectionName: string, docId: string, data: Record<string, unknown>, merge = true): Promise<boolean> {
  if (!(await ensureFirestoreReady())) return false;
  try {
    const db = getFirestoreDb();
    const ref = doc(db, collectionName, docId);
    const clean = stripUndefined(data);
    await withTimeout(setDoc(ref, clean, { merge }), `set ${collectionName}/${docId}`);
    markFirestoreSuccess();
    return true;
  } catch (err) {
    markFirestoreFailure(err);
    return false;
  }
}

async function safeDeleteDoc(collectionName: string, docId: string): Promise<boolean> {
  if (!(await ensureFirestoreReady())) return false;
  try {
    const db = getFirestoreDb();
    const ref = doc(db, collectionName, docId);
    await withTimeout(deleteDoc(ref), `delete ${collectionName}/${docId}`);
    markFirestoreSuccess();
    return true;
  } catch (err) {
    markFirestoreFailure(err);
    return false;
  }
}

// ---------- User & Token Persistence (Plain Data in Firestore) ----------

export async function saveUserToFirestore(user: Partial<FirestoreUserRecord> & { accountKey: string }): Promise<boolean> {
  const accountDocId = toSafeFirestoreDocId(user.accountKey);
  const nowIso = new Date().toISOString();
  return safeSetDoc('rwa_users', accountDocId, {
    ...user,
    accountDocId,
    updatedAt: user.updatedAt || nowIso,
    createdAt: user.createdAt || nowIso
  });
}

export async function getUserFromFirestore(accountKey: string): Promise<FirestoreUserRecord | null> {
  if (!accountKey) return null;
  const accountDocId = toSafeFirestoreDocId(accountKey);
  return safeGetDoc<FirestoreUserRecord>('rwa_users', accountDocId);
}

// ---------- Username + PIN Login Mapping ----------

export async function savePinMappingToFirestore(record: FirestorePinRecord): Promise<boolean> {
  const usernameLower = record.usernameLower || record.username.trim().toLowerCase();
  if (!usernameLower) return false;
  const okPin = await safeSetDoc('rwa_pin_logins', toSafeFirestoreDocId(usernameLower), {
    ...record,
    usernameLower
  });
  const okUser = await saveUserToFirestore({
    accountKey: record.accountKey,
    userId: record.userId,
    mobile: record.mobile,
    email: record.email,
    firstName: record.firstName,
    accessToken: record.accessToken,
    refreshToken: record.refreshToken,
    accessTokenExpiresAt: record.accessTokenExpiresAt,
    deviceId: record.deviceId,
    username: record.username,
    usernameLower,
    pin: record.pin,
    unlockedBatchIds: record.unlockedBatchIds,
    syncedBatches: record.syncedBatches,
    updatedAt: record.updatedAt
  });
  return okPin || okUser;
}

export async function getPinMappingFromFirestore(username: string): Promise<FirestorePinRecord | null> {
  const usernameLower = String(username || '').trim().toLowerCase();
  if (!usernameLower) return null;
  const direct = await safeGetDoc<FirestorePinRecord>('rwa_pin_logins', toSafeFirestoreDocId(usernameLower));
  if (direct) return direct;

  if (!(await ensureFirestoreReady())) return null;
  try {
    const db = getFirestoreDb();
    const q = query(collection(db, 'rwa_users'), where('usernameLower', '==', usernameLower), limit(1));
    const snap = await withTimeout(getDocs(q), 'query rwa_users by username');
    markFirestoreSuccess();
    if (snap.empty) return null;
    const u = snap.docs[0]!.data() as FirestoreUserRecord;
    if (!u.pin) return null;
    return {
      username: u.username || username,
      usernameLower,
      pin: u.pin,
      accountDocId: u.accountDocId || toSafeFirestoreDocId(u.accountKey),
      accountKey: u.accountKey,
      userId: u.userId,
      mobile: u.mobile,
      email: u.email,
      firstName: u.firstName,
      accessToken: u.accessToken,
      refreshToken: u.refreshToken,
      accessTokenExpiresAt: u.accessTokenExpiresAt,
      deviceId: u.deviceId,
      unlockedBatchIds: u.unlockedBatchIds || [],
      syncedBatches: u.syncedBatches || [],
      createdAt: u.createdAt,
      updatedAt: u.updatedAt
    };
  } catch (err) {
    markFirestoreFailure(err);
    return null;
  }
}

// ---------- 1-Year Session Persistence ----------

export async function saveSessionToFirestore(session: FirestoreSessionRecord): Promise<boolean> {
  if (!session.sessionId) return false;
  return safeSetDoc('rwa_sessions', toSafeFirestoreDocId(session.sessionId), { ...session });
}

export async function getSessionFromFirestore(sessionId: string): Promise<FirestoreSessionRecord | null> {
  if (!sessionId) return null;
  const docData = await safeGetDoc<FirestoreSessionRecord>('rwa_sessions', toSafeFirestoreDocId(sessionId));
  if (!docData) return null;
  const expMs =
    typeof docData.expiresAtMs === 'number'
      ? docData.expiresAtMs
      : docData.expiresAt
      ? Date.parse(docData.expiresAt)
      : NaN;
  if (Number.isFinite(expMs) && Date.now() > expMs) {
    void deleteSessionFromFirestore(sessionId);
    return null;
  }
  return docData;
}

export async function deleteSessionFromFirestore(sessionId: string): Promise<boolean> {
  if (!sessionId) return false;
  return safeDeleteDoc('rwa_sessions', toSafeFirestoreDocId(sessionId));
}

// ---------- Full Course, Folder & Stream Cache Persistence ----------

export async function saveCourseCacheToFirestore(record: FirestoreCourseCacheRecord): Promise<boolean> {
  if (!record.courseId) return false;
  return safeSetDoc('rwa_course_caches', toSafeFirestoreDocId(record.courseId), { ...record });
}

export async function getCourseCacheFromFirestore(courseId: string): Promise<FirestoreCourseCacheRecord | null> {
  if (!courseId) return null;
  return safeGetDoc<FirestoreCourseCacheRecord>('rwa_course_caches', toSafeFirestoreDocId(courseId));
}

export async function saveFolderCacheToFirestore(
  courseId: string,
  parentId: string,
  unlocked: boolean,
  items: unknown[]
): Promise<boolean> {
  if (!courseId || !parentId) return false;
  const rawKey = `${courseId}::${parentId}`;
  const docId = toSafeFirestoreDocId(rawKey);
  const payload: FirestoreFolderCacheRecord = {
    docId,
    courseId,
    parentId,
    unlocked,
    items: Array.isArray(items) ? items : [],
    updatedAt: new Date().toISOString()
  };
  return safeSetDoc('rwa_folder_caches', docId, { ...payload });
}

export async function getFolderCacheFromFirestore(
  courseId: string,
  parentId: string
): Promise<FirestoreFolderCacheRecord | null> {
  if (!courseId || !parentId) return null;
  const docId = toSafeFirestoreDocId(`${courseId}::${parentId}`);
  return safeGetDoc<FirestoreFolderCacheRecord>('rwa_folder_caches', docId);
}

export async function saveStreamCacheToFirestore(entry: {
  courseId: string;
  videoId: string;
  title: string;
  decoded_video_link: string;
  file_link?: string;
  qualities?: Array<{ quality: string; url: string }>;
  decoded_pdf_link: string | null;
  class_pdfs?: Array<{ id: string; title: string; pdf_link: string }>;
  thumbnail?: string;
  isLiveClass?: boolean;
  updatedAt?: string;
}): Promise<boolean> {
  if (!entry.courseId || !entry.videoId) return false;
  const docId = toSafeFirestoreDocId(`${entry.courseId}::${entry.videoId}`);
  const payload: FirestoreStreamCacheRecord = {
    docId,
    courseId: entry.courseId,
    videoId: entry.videoId,
    title: entry.title,
    decoded_video_link: entry.decoded_video_link,
    ...(entry.file_link ? { file_link: entry.file_link } : {}),
    ...(entry.qualities ? { qualities: entry.qualities } : {}),
    decoded_pdf_link: entry.decoded_pdf_link || null,
    ...(entry.class_pdfs ? { class_pdfs: entry.class_pdfs } : {}),
    ...(entry.thumbnail ? { thumbnail: entry.thumbnail } : {}),
    ...(entry.isLiveClass !== undefined ? { isLiveClass: entry.isLiveClass } : {}),
    updatedAt: entry.updatedAt || new Date().toISOString()
  };
  return safeSetDoc('rwa_stream_caches', docId, { ...payload });
}

export async function getStreamCacheFromFirestore(
  courseId: string,
  videoId: string
): Promise<FirestoreStreamCacheRecord | null> {
  if (!videoId) return null;
  if (courseId) {
    const exact = await safeGetDoc<FirestoreStreamCacheRecord>(
      'rwa_stream_caches',
      toSafeFirestoreDocId(`${courseId}::${videoId}`)
    );
    if (exact) return exact;
  }
  if (!(await ensureFirestoreReady())) return null;
  try {
    const db = getFirestoreDb();
    const q = query(collection(db, 'rwa_stream_caches'), where('videoId', '==', videoId), limit(1));
    const snap = await withTimeout(getDocs(q), `query rwa_stream_caches ${videoId}`);
    markFirestoreSuccess();
    return snap.empty ? null : (snap.docs[0]!.data() as FirestoreStreamCacheRecord);
  } catch (err) {
    markFirestoreFailure(err);
    return null;
  }
}

export async function loadCourseHierarchyFromFirestore(courseIds: string[]): Promise<{
  courses: FirestoreCourseCacheRecord[];
  folders: FirestoreFolderCacheRecord[];
  streams: FirestoreStreamCacheRecord[];
}> {
  const courses: FirestoreCourseCacheRecord[] = [];
  const folders: FirestoreFolderCacheRecord[] = [];
  const streams: FirestoreStreamCacheRecord[] = [];

  if (courseIds.length === 0 || !(await ensureFirestoreReady())) {
    return { courses, folders, streams };
  }

  const db = getFirestoreDb();
  const uniqueIds = Array.from(new Set(courseIds.map((c) => String(c).trim()).filter(Boolean)));

  for (const cid of uniqueIds.slice(0, 20)) {
    if (shouldSkipFirestoreAttempt()) break;
    try {
      const courseDoc = await getCourseCacheFromFirestore(cid);
      if (courseDoc) courses.push(courseDoc);

      const folderQ = query(collection(db, 'rwa_folder_caches'), where('courseId', '==', cid), limit(150));
      const folderSnap = await withTimeout(getDocs(folderQ), `hydrate folders ${cid}`);
      for (const d of folderSnap.docs) {
        folders.push(d.data() as FirestoreFolderCacheRecord);
      }

      const streamQ = query(collection(db, 'rwa_stream_caches'), where('courseId', '==', cid), limit(300));
      const streamSnap = await withTimeout(getDocs(streamQ), `hydrate streams ${cid}`);
      for (const d of streamSnap.docs) {
        streams.push(d.data() as FirestoreStreamCacheRecord);
      }
      markFirestoreSuccess();
    } catch (err) {
      markFirestoreFailure(err);
      if (shouldSkipFirestoreAttempt()) break;
    }
  }

  return { courses, folders, streams };
}
