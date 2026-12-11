import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import net from 'net';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '5mb' }));

// CORS headers for media and API routes
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (req.path.startsWith('/api/auth') || req.path.startsWith('/api/user')) {
    if (origin) {
      res.header('Access-Control-Allow-Origin', origin);
      res.header('Vary', 'Origin');
    }
  } else {
    res.header('Access-Control-Allow-Origin', '*');
  }
  res.header(
    'Access-Control-Allow-Headers',
    'Origin, X-Requested-With, Content-Type, Accept, Range, X-Session-Id, Authorization'
  );
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, OPTIONS');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

const RWA_SITE_BASE = 'https://rojgarwithankit.co.in';
const RWA_API_BASE = 'https://api-prod.rojgarwithankit.co.in/api/v1';

const RWA_DEFAULT_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Referer: `${RWA_SITE_BASE}/`,
  Origin: RWA_SITE_BASE,
  Accept: 'application/json, text/plain, */*'
};

function buildDeviceHeaders(deviceId?: string): Record<string, string> {
  const id = deviceId || crypto.randomUUID();
  return {
    ...RWA_DEFAULT_HEADERS,
    'Content-Type': 'application/json',
    'x-device-id': id,
    'x-device-hw-id': id,
    'x-platform': 'web',
    'x-os-version': 'Windows 10',
    'x-device-model': 'Chrome 124.0.0.0',
    'x-app-version': '0.1.0',
    'x-app-build': '1.1.1.3-vercel'
  };
}

const cache = new Map<string, { time: number; data: unknown }>();
const classMetaCache = new Map<
  string,
  {
    title: string;
    ytUrl: string;
    streamUrl: string;
    pdfs: Array<{ id: string; title: string; pdf_link: string }>;
    thumbnail?: string;
    isLiveClass?: boolean;
  }
>();
const pendingOtpMap = new Map<
  string,
  {
    otpRequestId: string;
    purpose: string;
    deviceId: string;
    maskedPhone?: string;
    createdAt: number;
  }
>();

const CACHE_TTL = 1000 * 60 * 15; // 15 mins
const VIDEO_CACHE_TTL = 1000 * 60 * 10; // 10 mins

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }
  const ipType = net.isIP(host);
  if (ipType === 4) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  } else if (ipType === 6) {
    if (host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

function isSafeRemoteUrl(rawUrl?: string): boolean {
  const u = String(rawUrl || '').trim();
  if (!u) return false;
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (isPrivateOrLoopbackHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

async function safeProxyFetch(
  rawUrl: string,
  headers: Record<string, string>,
  maxRedirects = 4
): Promise<globalThis.Response> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isSafeRemoteUrl(currentUrl)) {
      throw new Error('Blocked unsafe remote URL');
    }
    const res = await fetch(currentUrl, { headers, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects');
}

function wrapImgProxy(url?: string): string {
  const u = String(url || '').trim();
  if (!u || !/^https?:\/\//i.test(u)) return '';
  return `/api/img_proxy?url=${encodeURIComponent(u)}`;
}

function unwrapImgProxy(url?: string): string {
  const u = String(url || '').trim();
  if (!u) return '';
  if (u.startsWith('/api/img_proxy')) {
    try {
      const parsed = new URL(u, 'http://localhost');
      const target = parsed.searchParams.get('url');
      if (target) return target.trim();
    } catch {}
  }
  return u;
}

function formatThumbForClient(url?: string): string {
  const u = String(url || '').trim();
  if (!u) return '';
  if (u.startsWith('/api/img_proxy') || u.startsWith('/assets/') || u.startsWith('data:image/')) {
    return u;
  }
  return wrapImgProxy(u);
}

function extractYoutubeId(raw?: string): string {
  const u = String(raw || '').trim();
  if (!u) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(u)) return u;
  const shortMatch = u.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
  if (shortMatch) return shortMatch[1];
  const vMatch = u.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (vMatch) return vMatch[1];
  const pathMatch = u.match(/\/(?:embed|live|shorts)\/([a-zA-Z0-9_-]{11})/);
  if (pathMatch) return pathMatch[1];
  return '';
}

interface NormalizedBatch {
  id: string;
  oldId?: string;
  slug?: string;
  title: string;
  thumbnail: string;
  category?: string;
  tags?: string[];
  tag?: string;
  access?: string;
  priceLabel?: string;
  validityLabel?: string;
  summary?: string;
  hasDemo?: boolean;
  isFree?: boolean;
}

interface RwaCategory {
  id: string;
  title: string;
  tint?: string;
  courseCount?: number;
}

interface RwaPaidCourseRaw {
  id?: string | number;
  title?: string;
  course_name?: string;
  name?: string;
  slug?: string;
  course_slug?: string;
  thumbnailUrl?: string;
  course_thumbnail?: string;
  thumbnail?: string;
  image?: string;
  access?: string;
  price?: { amountMinor?: number; currency?: string } | number | string;
  validityLabel?: string;
  tags?: string[];
  summary?: string;
  hasDemo?: boolean;
  category?: string;
}

interface RwaFreeCourseRaw {
  id?: string | number;
  title?: string;
  categoryTitle?: string;
  lessonCount?: number;
  thumbnailUrl?: string;
}

const DATA_DIR = path.join(__dirname, '.data');
const USER_STORE_FILE = path.join(DATA_DIR, 'user_store.json');
const CATALOG_CACHE_FILE = path.join(DATA_DIR, 'catalog_cache.json');
const PUBLIC_BATCHES_FILE = path.join(__dirname, 'public', 'batches.json');
const DIST_BATCHES_FILE = path.join(__dirname, 'dist', 'batches.json');
const SEED_BATCHES_FILE = path.join(__dirname, 'src', 'data', 'batches.json');
const EDITED_BATCHES_FILE = path.join(DATA_DIR, 'edited_batches.json');
let lastPublicBatchesMtime = 0;

function loadEditedBatchIds(): Set<string> {
  try {
    if (fs.existsSync(EDITED_BATCHES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(EDITED_BATCHES_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        return new Set(parsed.map((x) => String(x).trim()).filter(Boolean));
      }
    }
  } catch {}
  return new Set<string>();
}

const locallyEditedBatchIds = loadEditedBatchIds();

function saveEditedBatchIds() {
  try {
    ensureDataDir();
    fs.writeFileSync(EDITED_BATCHES_FILE, JSON.stringify(Array.from(locallyEditedBatchIds), null, 2), 'utf8');
  } catch {}
}

interface UserAccountRecord {
  accountKey: string;
  userId: string;
  mobile: string;
  email?: string;
  firstName: string;
  token: string;
  refreshToken?: string;
  accessTokenExpiresAt?: string;
  deviceId?: string;
  enrolledIds: string[];
  syncedBatches: NormalizedBatch[];
  updatedAt: string;
}

interface SessionRecord {
  sessionId: string;
  accountKey: string;
  userId: string;
  mobile: string;
  email?: string;
  firstName: string;
  token: string;
  refreshToken?: string;
  accessTokenExpiresAt?: string;
  deviceId: string;
  createdAt: string;
}

interface PersistedUserStore {
  accounts: Record<string, UserAccountRecord>;
  sessions: Record<string, SessionRecord>;
}

function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (err) {
    console.warn('Could not create .data dir:', (err as Error).message);
  }
}

function loadUserStore(): PersistedUserStore {
  try {
    if (fs.existsSync(USER_STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(USER_STORE_FILE, 'utf8')) as Partial<PersistedUserStore>;
      return {
        accounts: parsed.accounts && typeof parsed.accounts === 'object' ? parsed.accounts : {},
        sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {}
      };
    }
  } catch (err) {
    console.warn('Could not read user store:', (err as Error).message);
  }
  return { accounts: {}, sessions: {} };
}

const userStore: PersistedUserStore = loadUserStore();

function saveUserStore() {
  try {
    ensureDataDir();
    fs.writeFileSync(USER_STORE_FILE, JSON.stringify(userStore, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not persist user store:', (err as Error).message);
  }
}

function saveCatalogCache(list: NormalizedBatch[], categories: RwaCategory[] = []) {
  try {
    ensureDataDir();
    fs.writeFileSync(
      CATALOG_CACHE_FILE,
      JSON.stringify(
        { new: list, old: [], categories, total: list.length, updatedAt: new Date().toISOString() },
        null,
        2
      ),
      'utf8'
    );
  } catch (err) {
    console.warn('Could not persist catalog cache:', (err as Error).message);
  }
}

function formatPriceLabel(price?: RwaPaidCourseRaw['price'], access?: string): string | undefined {
  if (access === 'free') return 'Free';
  if (price && typeof price === 'object' && typeof price.amountMinor === 'number') {
    const rupees = Math.round(price.amountMinor / 100);
    return rupees > 0 ? `₹${rupees}` : 'Free';
  }
  if (typeof price === 'number' && price > 0) return `₹${price}`;
  if (typeof price === 'string' && price.trim() && Number(price) > 0) return `₹${price.trim()}`;
  return undefined;
}

function normalizeRwaPaidCourse(raw: RwaPaidCourseRaw): NormalizedBatch | null {
  const id = String(raw?.id ?? '').trim();
  const title = String(raw?.title || raw?.course_name || raw?.name || '').trim();
  if (!id || !title) return null;

  const tags = Array.isArray(raw.tags) ? raw.tags.map((t) => String(t).trim()).filter(Boolean) : [];
  const primaryCategory =
    raw.category ||
    tags.find((t) => t.toLowerCase() !== 'all courses') ||
    tags[0] ||
    'Rojgar With Ankit';
  const rawThumb = String(raw.thumbnailUrl || raw.course_thumbnail || raw.thumbnail || raw.image || '').trim();
  const access = raw.access ? String(raw.access).trim() : undefined;
  const priceLabel = formatPriceLabel(raw.price, access);

  return {
    id,
    ...(raw.slug || raw.course_slug ? { slug: String(raw.slug || raw.course_slug).trim() } : {}),
    title,
    thumbnail: formatThumbForClient(rawThumb),
    category: primaryCategory,
    ...(tags.length > 0 ? { tags } : {}),
    ...(access === 'free' ? { tag: 'FREE', isFree: true } : priceLabel ? { tag: priceLabel } : {}),
    ...(access ? { access } : {}),
    ...(priceLabel ? { priceLabel } : {}),
    ...(raw.validityLabel ? { validityLabel: String(raw.validityLabel).trim() } : {}),
    ...(raw.summary ? { summary: String(raw.summary).trim() } : {}),
    ...(raw.hasDemo !== undefined ? { hasDemo: Boolean(raw.hasDemo) } : {})
  };
}

function normalizeRwaFreeCourse(raw: RwaFreeCourseRaw): NormalizedBatch | null {
  const rawId = String(raw?.id ?? '').trim();
  const title = String(raw?.title || '').trim();
  if (!rawId || !title) return null;

  return {
    id: rawId.startsWith('free_') ? rawId : `free_${rawId}`,
    oldId: rawId,
    title,
    thumbnail: formatThumbForClient(raw.thumbnailUrl || ''),
    category: 'Free Courses',
    tags: ['Free Courses', ...(raw.categoryTitle && raw.categoryTitle !== title ? [raw.categoryTitle] : [])],
    tag: 'FREE',
    access: 'free',
    priceLabel: 'Free',
    isFree: true
  };
}

function toStoredBatchRecord(batch: NormalizedBatch): Record<string, unknown> {
  const record: Record<string, unknown> = {
    id: String(batch.id),
    title: batch.title,
    thumbnail: unwrapImgProxy(batch.thumbnail)
  };
  if (batch.oldId) record.oldId = batch.oldId;
  if (batch.slug) record.slug = batch.slug;
  if (batch.category) record.category = batch.category;
  if (batch.tags && batch.tags.length > 0) record.tags = batch.tags;
  if (batch.tag) record.tag = batch.tag;
  if (batch.access) record.access = batch.access;
  if (batch.priceLabel) record.priceLabel = batch.priceLabel;
  if (batch.validityLabel) record.validityLabel = batch.validityLabel;
  if (batch.summary) record.summary = batch.summary;
  if (batch.hasDemo !== undefined) record.hasDemo = batch.hasDemo;
  if (batch.isFree !== undefined) record.isFree = batch.isFree;
  return record;
}

function formatBatchForClient(batch: NormalizedBatch): NormalizedBatch {
  return {
    id: String(batch.id),
    ...(batch.oldId ? { oldId: batch.oldId } : {}),
    ...(batch.slug ? { slug: batch.slug } : {}),
    title: batch.title,
    thumbnail: formatThumbForClient(batch.thumbnail),
    ...(batch.category ? { category: batch.category } : {}),
    ...(batch.tags && batch.tags.length > 0 ? { tags: batch.tags } : {}),
    ...(batch.tag ? { tag: batch.tag } : {}),
    ...(batch.access ? { access: batch.access } : {}),
    ...(batch.priceLabel ? { priceLabel: batch.priceLabel } : {}),
    ...(batch.validityLabel ? { validityLabel: batch.validityLabel } : {}),
    ...(batch.summary ? { summary: batch.summary } : {}),
    ...(batch.hasDemo !== undefined ? { hasDemo: batch.hasDemo } : {}),
    ...(batch.isFree !== undefined ? { isFree: batch.isFree } : {})
  };
}

function getPublicBatchesMtime(): number {
  try {
    if (fs.existsSync(PUBLIC_BATCHES_FILE)) {
      return fs.statSync(PUBLIC_BATCHES_FILE).mtimeMs;
    }
  } catch {}
  return 0;
}

function readPublicBatchesFile(): {
  newList: NormalizedBatch[];
  oldList: NormalizedBatch[];
  categories: RwaCategory[];
} {
  const candidates = [PUBLIC_BATCHES_FILE, DIST_BATCHES_FILE, SEED_BATCHES_FILE];
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
        new?: Array<Record<string, unknown>>;
        old?: Array<Record<string, unknown>>;
        categories?: RwaCategory[];
      };
      const normalizeList = (arr?: Array<Record<string, unknown>>): NormalizedBatch[] => {
        if (!Array.isArray(arr)) return [];
        const out: NormalizedBatch[] = [];
        for (const item of arr) {
          if (!item || typeof item !== 'object') continue;
          const id = String(item.id ?? '').trim();
          const title = String(item.title ?? '').trim();
          if (!id || !title) continue;
          out.push({
            id,
            oldId: item.oldId ? String(item.oldId).trim() : undefined,
            slug: item.slug ? String(item.slug).trim() : undefined,
            title,
            thumbnail: String(item.thumbnail ?? '').trim(),
            category: item.category ? String(item.category).trim() : undefined,
            tags: Array.isArray(item.tags) ? item.tags.map(String) : undefined,
            tag: item.tag ? String(item.tag).trim() : undefined,
            access: item.access ? String(item.access).trim() : undefined,
            priceLabel: item.priceLabel ? String(item.priceLabel).trim() : undefined,
            validityLabel: item.validityLabel ? String(item.validityLabel).trim() : undefined,
            summary: item.summary ? String(item.summary).trim() : undefined,
            hasDemo: item.hasDemo !== undefined ? Boolean(item.hasDemo) : undefined,
            isFree: item.isFree !== undefined ? Boolean(item.isFree) : undefined
          });
        }
        return out;
      };
      if (filePath === PUBLIC_BATCHES_FILE) {
        lastPublicBatchesMtime = getPublicBatchesMtime();
      }
      return {
        newList: normalizeList(parsed.new),
        oldList: normalizeList(parsed.old),
        categories: Array.isArray(parsed.categories) ? parsed.categories : []
      };
    } catch (err) {
      console.warn(`Could not read ${filePath}:`, (err as Error).message);
    }
  }
  return { newList: [], oldList: [], categories: [] };
}

function writePublicBatchesFile(
  list: NormalizedBatch[],
  oldList: NormalizedBatch[] = [],
  categories: RwaCategory[] = []
) {
  try {
    const publicDir = path.dirname(PUBLIC_BATCHES_FILE);
    if (!fs.existsSync(publicDir)) {
      fs.mkdirSync(publicDir, { recursive: true });
    }
    const payload: Record<string, unknown> = {
      new: list.map(toStoredBatchRecord)
    };
    if (oldList.length > 0) {
      payload.old = oldList.map(toStoredBatchRecord);
    }
    if (categories.length > 0) {
      payload.categories = categories;
    }
    const serialized = `${JSON.stringify(payload, null, 2)}\n`;
    const tmpFile = `${PUBLIC_BATCHES_FILE}.tmp`;
    fs.writeFileSync(tmpFile, serialized, 'utf8');
    fs.renameSync(tmpFile, PUBLIC_BATCHES_FILE);
    lastPublicBatchesMtime = getPublicBatchesMtime();

    if (fs.existsSync(path.dirname(DIST_BATCHES_FILE))) {
      try {
        fs.writeFileSync(DIST_BATCHES_FILE, serialized, 'utf8');
      } catch {}
    }

    const clientList = list.map(formatBatchForClient);
    saveCatalogCache(clientList, categories);
    cache.set('live_batches_public', {
      time: Date.now(),
      data: { new: clientList, old: [], categories, total: clientList.length }
    });
  } catch (err) {
    console.warn('Could not persist public/batches.json:', (err as Error).message);
  }
}

function upsertBatchesInPublicFile(
  incoming: NormalizedBatch[],
  options: {
    markCustomEdit?: boolean;
    prependNew?: boolean;
    replaceWithUpstream?: boolean;
    categories?: RwaCategory[];
  } = {}
): NormalizedBatch[] {
  const { markCustomEdit = false, prependNew = false, replaceWithUpstream = false, categories } = options;
  const { newList: existingList, oldList, categories: existingCategories } = readPublicBatchesFile();
  const effectiveCategories = categories && categories.length > 0 ? categories : existingCategories;

  if (!Array.isArray(incoming) || incoming.length === 0) {
    return existingList.map(formatBatchForClient);
  }

  // When refreshing from live RWA catalog, keep only custom-edited items + incoming RWA items
  const working: NormalizedBatch[] = replaceWithUpstream
    ? existingList
        .filter((b) => locallyEditedBatchIds.has(b.id))
        .map((b) => ({ ...b, thumbnail: unwrapImgProxy(b.thumbnail) }))
    : existingList.map((b) => ({ ...b, thumbnail: unwrapImgProxy(b.thumbnail) }));

  let changed = replaceWithUpstream;

  for (const rawItem of incoming) {
    if (!rawItem || !rawItem.id || !rawItem.title) continue;
    const itemId = String(rawItem.id).trim();
    const itemTitle = String(rawItem.title).trim();
    const itemThumb = unwrapImgProxy(rawItem.thumbnail);

    if (markCustomEdit) {
      locallyEditedBatchIds.add(itemId);
    }

    const idx = working.findIndex((b) => b.id === itemId);
    if (idx === -1) {
      const newEntry: NormalizedBatch = {
        ...rawItem,
        id: itemId,
        title: itemTitle,
        thumbnail: itemThumb
      };
      if (prependNew) {
        working.unshift(newEntry);
      } else {
        working.push(newEntry);
      }
      changed = true;
    } else {
      const current = working[idx];
      const isLocallyLocked = !markCustomEdit && locallyEditedBatchIds.has(current.id);
      if (isLocallyLocked) continue;

      const updated: NormalizedBatch = {
        ...current,
        ...rawItem,
        id: itemId,
        title: itemTitle || current.title,
        thumbnail: markCustomEdit ? itemThumb : itemThumb || current.thumbnail
      };
      working[idx] = updated;
      changed = true;
    }
  }

  if (markCustomEdit) {
    saveEditedBatchIds();
  }

  if (changed) {
    writePublicBatchesFile(working, oldList, effectiveCategories);
  }

  return working.map(formatBatchForClient);
}

function getAccountKey(userId?: string, mobile?: string, email?: string): string {
  const uid = String(userId || '').trim();
  if (uid) return `uid:${uid.includes('@') ? uid.toLowerCase() : uid}`;
  const em = String(email || '').trim().toLowerCase();
  if (em) return `uid:${em}`;
  const mob = String(mobile || '').replace(/\D+/g, '').trim();
  return mob ? `mob:${mob}` : '';
}

function findAccountRecord(params: {
  accountKey?: string;
  userId?: string;
  mobile?: string;
  email?: string;
}): UserAccountRecord | null {
  const { accountKey, userId, mobile, email } = params;
  if (accountKey && userStore.accounts[accountKey]) {
    return userStore.accounts[accountKey];
  }
  const cleanUid = String(userId || '').trim().toLowerCase();
  const cleanEmail = String(email || (cleanUid.includes('@') ? cleanUid : '')).trim().toLowerCase();
  const cleanMob = String(mobile || '').replace(/\D+/g, '').trim();

  for (const acc of Object.values(userStore.accounts)) {
    if (cleanUid && String(acc.userId || '').trim().toLowerCase() === cleanUid) return acc;
    if (cleanEmail && String(acc.email || '').trim().toLowerCase() === cleanEmail) return acc;
    if (cleanMob && String(acc.mobile || '').replace(/\D+/g, '').trim() === cleanMob) return acc;
  }
  return null;
}

function mergeUniqueIds(...groups: Array<Array<string | number> | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const grp of groups) {
    if (!Array.isArray(grp)) continue;
    for (const raw of grp) {
      const id = String(raw || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function mergeBatches(...lists: Array<NormalizedBatch[] | undefined>): NormalizedBatch[] {
  const map = new Map<string, NormalizedBatch>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || !item.id) continue;
      const id = String(item.id).trim();
      if (!id) continue;
      const existing = map.get(id);
      if (!existing) {
        map.set(id, { ...item, id });
      } else {
        map.set(id, {
          ...existing,
          ...item,
          id,
          title: item.title || existing.title,
          thumbnail: item.thumbnail || existing.thumbnail,
          category: item.category || existing.category,
          tags: item.tags?.length ? item.tags : existing.tags
        });
      }
    }
  }
  return Array.from(map.values());
}

function extractCourseArray(raw: unknown): Array<Record<string, unknown>> {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const key of ['items', 'courses', 'batches', 'data', 'list']) {
      if (Array.isArray(obj[key])) return obj[key] as Array<Record<string, unknown>>;
    }
  }
  return [];
}

function normalizeRawCourseItems(raw: unknown): NormalizedBatch[] {
  const arr = extractCourseArray(raw);
  const out: NormalizedBatch[] = [];
  for (const item of arr) {
    const normalized = normalizeRwaPaidCourse(item as RwaPaidCourseRaw);
    if (normalized) out.push(normalized);
  }
  return out;
}

function resolveSessionFromReq(req: Request): SessionRecord | null {
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerSession = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const sessionId = String(
    req.headers['x-session-id'] ||
      bearerSession ||
      req.query.session_id ||
      (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>).sessionId : '') ||
      ''
  ).trim();
  if (!sessionId) return null;
  return userStore.sessions[sessionId] || null;
}

function toClientSession(session: SessionRecord, syncedAt?: string) {
  return {
    sessionId: session.sessionId,
    userId: session.userId,
    mobile: session.mobile,
    email: session.email || '',
    firstName: session.firstName,
    syncedAt: syncedAt || session.createdAt
  };
}

async function rwaFetchJson<T = Record<string, unknown>>(
  endpoint: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    deviceId?: string;
  } = {}
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const url = endpoint.startsWith('http') ? endpoint : `${RWA_API_BASE}${endpoint}`;
  const headers: Record<string, string> = {
    ...buildDeviceHeaders(options.deviceId)
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
  });
  const text = await res.text();
  let parsed: T | null = null;
  try {
    parsed = text ? (JSON.parse(text) as T) : null;
  } catch {
    parsed = null;
  }
  return { ok: res.ok, status: res.status, data: parsed };
}

async function ensureFreshSessionToken(session: SessionRecord): Promise<SessionRecord> {
  if (!session.token) return session;
  const expMs = session.accessTokenExpiresAt ? Date.parse(session.accessTokenExpiresAt) : NaN;
  if (Number.isFinite(expMs) && expMs - Date.now() <= 60_000 && session.refreshToken) {
    try {
      const refreshRes = await rwaFetchJson<{
        accessToken?: string;
        refreshToken?: string;
        accessTokenExpiresAt?: string;
        session?: {
          accessToken?: string;
          refreshToken?: string;
          accessTokenExpiresAt?: string;
        };
      }>('/app/auth/token/refresh', {
        method: 'POST',
        body: { refreshToken: session.refreshToken },
        deviceId: session.deviceId
      });
      if (refreshRes.ok && refreshRes.data) {
        const nextAccess = refreshRes.data.accessToken || refreshRes.data.session?.accessToken;
        const nextRefresh = refreshRes.data.refreshToken || refreshRes.data.session?.refreshToken;
        const nextExp =
          refreshRes.data.accessTokenExpiresAt || refreshRes.data.session?.accessTokenExpiresAt;
        if (nextAccess) {
          session.token = nextAccess;
          if (nextRefresh) session.refreshToken = nextRefresh;
          if (nextExp) session.accessTokenExpiresAt = nextExp;
          const acc = userStore.accounts[session.accountKey];
          if (acc) {
            acc.token = session.token;
            acc.refreshToken = session.refreshToken;
            acc.accessTokenExpiresAt = session.accessTokenExpiresAt;
            acc.updatedAt = new Date().toISOString();
          }
          saveUserStore();
        }
      }
    } catch {}
  }
  return session;
}

async function fetchRwaCourseCatalog(): Promise<{
  batches: NormalizedBatch[];
  categories: RwaCategory[];
}> {
  const paidCourses: NormalizedBatch[] = [];
  const seenIds = new Set<string>();
  let cursor: string | null = null;

  for (let page = 0; page < 15; page++) {
    const q = new URLSearchParams({ limit: '50' });
    if (cursor) q.set('cursor', cursor);
    const res = await fetch(`${RWA_API_BASE}/digital-courses/paid-courses?${q.toString()}`, {
      headers: RWA_DEFAULT_HEADERS
    });
    if (!res.ok) {
      if (page === 0) throw new Error(`Rojgar With Ankit courses API returned ${res.status}`);
      break;
    }
    const json = (await res.json()) as { items?: RwaPaidCourseRaw[]; nextCursor?: string | null };
    const items = Array.isArray(json.items) ? json.items : [];
    for (const raw of items) {
      const norm = normalizeRwaPaidCourse(raw);
      if (!norm || seenIds.has(norm.id)) continue;
      seenIds.add(norm.id);
      paidCourses.push(norm);
    }
    if (!json.nextCursor || items.length === 0) break;
    cursor = json.nextCursor;
  }

  // Fetch RWA Free Courses
  const freeCourses: NormalizedBatch[] = [];
  try {
    const freeRes = await fetch(`${RWA_API_BASE}/web/courses/free`, { headers: RWA_DEFAULT_HEADERS });
    if (freeRes.ok) {
      const freeJson = (await freeRes.json()) as { items?: RwaFreeCourseRaw[] };
      for (const raw of freeJson.items || []) {
        const norm = normalizeRwaFreeCourse(raw);
        if (!norm || seenIds.has(norm.id)) continue;
        seenIds.add(norm.id);
        freeCourses.push(norm);
      }
    }
  } catch (err) {
    console.warn('Could not fetch RWA free courses:', (err as Error).message);
  }

  // Fetch RWA Categories
  let categories: RwaCategory[] = [];
  try {
    const catRes = await fetch(`${RWA_API_BASE}/digital-courses/paid-courses/categories`, {
      headers: RWA_DEFAULT_HEADERS
    });
    if (catRes.ok) {
      const catJson = (await catRes.json()) as { items?: RwaCategory[] };
      categories = Array.isArray(catJson.items) ? catJson.items : [];
    }
  } catch {}

  return {
    batches: [...paidCourses, ...freeCourses],
    categories
  };
}

async function fetchRwaUserAccountData(
  accessToken: string,
  deviceId: string
): Promise<{
  user?: { id?: string; name?: string; phone?: string; email?: string };
  enrolledIds: string[];
  userBatches: NormalizedBatch[];
}> {
  const enrolledIds: string[] = [];
  const userBatches: NormalizedBatch[] = [];
  const seenBatchIds = new Set<string>();
  let userProfile: { id?: string; name?: string; phone?: string; email?: string } | undefined;

  try {
    const meRes = await rwaFetchJson<{
      id?: string;
      name?: string;
      firstName?: string;
      phone?: string;
      mobile?: string;
      email?: string;
      user?: { id?: string; name?: string; phone?: string; email?: string };
    }>('/app/me', { token: accessToken, deviceId });
    if (meRes.ok && meRes.data) {
      const u = meRes.data.user || meRes.data;
      userProfile = {
        id: u.id ? String(u.id) : undefined,
        name: (u as { name?: string; firstName?: string }).name || (u as { firstName?: string }).firstName,
        phone: (u as { phone?: string; mobile?: string }).phone || (u as { mobile?: string }).mobile,
        email: u.email
      };
    }
  } catch {}

  try {
    const idsRes = await rwaFetchJson<{ ids?: Array<string | number> }>('/app/me/course-ids', {
      token: accessToken,
      deviceId
    });
    if (idsRes.ok && Array.isArray(idsRes.data?.ids)) {
      for (const id of idsRes.data.ids) {
        const s = String(id).trim();
        if (s && !enrolledIds.includes(s)) enrolledIds.push(s);
      }
    }
  } catch {}

  try {
    let cursor: string | null = null;
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({ kind: 'course', free: 'include', limit: '50' });
      if (cursor) q.set('cursor', cursor);
      const coursesRes = await rwaFetchJson<{
        items?: RwaPaidCourseRaw[];
        nextCursor?: string | null;
      }>(`/app/me/courses?${q.toString()}`, { token: accessToken, deviceId });

      if (!coursesRes.ok || !coursesRes.data) break;
      const items = Array.isArray(coursesRes.data.items) ? coursesRes.data.items : [];
      for (const raw of items) {
        const norm = normalizeRwaPaidCourse(raw);
        if (!norm) continue;
        if (!enrolledIds.includes(norm.id)) enrolledIds.push(norm.id);
        if (!seenBatchIds.has(norm.id)) {
          seenBatchIds.add(norm.id);
          userBatches.push(norm);
        }
      }
      if (!coursesRes.data.nextCursor || items.length === 0) break;
      cursor = coursesRes.data.nextCursor;
    }
  } catch {}

  return { user: userProfile, enrolledIds, userBatches };
}

async function rwaPaidCourseGet<T = Record<string, unknown>>(
  subPath: string,
  session: SessionRecord | null
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const pathSuffix = subPath.startsWith('/') ? subPath : `/${subPath}`;
  const publicRes = await rwaFetchJson<T & { error?: { code?: string; message?: string } }>(
    `/digital-courses/paid-courses${pathSuffix}`,
    { deviceId: session?.deviceId }
  );

  if (publicRes.ok) {
    return publicRes;
  }

  const errCode = (publicRes.data as { error?: { code?: string } } | null)?.error?.code;
  if (session?.token && (publicRes.status === 404 || publicRes.status === 401 || errCode === 'COURSE_OWNERS_ONLY')) {
    const fresh = await ensureFreshSessionToken(session);
    return rwaFetchJson<T>(`/digital-courses/paid-courses/owned${pathSuffix}`, {
      token: fresh.token,
      deviceId: fresh.deviceId
    });
  }

  return publicRes;
}

// API: Live Rojgar With Ankit Batches Catalog
app.get(['/api/batches', '/batches.json'], async (req: Request, res: Response) => {
  const publicCacheKey = 'live_batches_public';
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const rawSession = resolveSessionFromReq(req);
  const session = rawSession ? await ensureFreshSessionToken(rawSession) : null;

  const fileMtime = getPublicBatchesMtime();
  const cached = cache.get(publicCacheKey);
  const cacheStillFresh =
    !forceRefresh &&
    cached &&
    Date.now() - cached.time < CACHE_TTL &&
    fileMtime <= lastPublicBatchesMtime;

  let publicList: NormalizedBatch[] = [];
  let categories: RwaCategory[] = [];

  if (cacheStillFresh) {
    const cachedObj = cached.data as { new: NormalizedBatch[]; categories?: RwaCategory[] };
    publicList = cachedObj.new || [];
    categories = cachedObj.categories || [];
  } else {
    try {
      const liveCatalog = await fetchRwaCourseCatalog();
      categories = liveCatalog.categories;
      if (liveCatalog.batches.length > 0) {
        publicList = upsertBatchesInPublicFile(liveCatalog.batches, {
          replaceWithUpstream: true,
          categories
        });
        cache.set(publicCacheKey, {
          time: Date.now(),
          data: { new: publicList, old: [], categories, total: publicList.length }
        });
      } else {
        const local = readPublicBatchesFile();
        publicList = local.newList.map(formatBatchForClient);
        categories = local.categories;
      }
    } catch (err: unknown) {
      const error = err as Error;
      console.warn('Upstream RWA catalog fetch failed, using fallback:', error.message);

      const local = readPublicBatchesFile();
      publicList = local.newList.map(formatBatchForClient);
      categories = local.categories;

      if (publicList.length === 0 && fs.existsSync(CATALOG_CACHE_FILE)) {
        try {
          const cachedDisk = JSON.parse(fs.readFileSync(CATALOG_CACHE_FILE, 'utf8')) as {
            new?: NormalizedBatch[];
            categories?: RwaCategory[];
          };
          if (Array.isArray(cachedDisk.new) && cachedDisk.new.length > 0) {
            publicList = cachedDisk.new.map(formatBatchForClient);
            categories = cachedDisk.categories || [];
          }
        } catch {}
      }

      if (publicList.length === 0) {
        return res.status(500).json({ error: 'Failed to fetch Rojgar With Ankit batches', message: error.message });
      }
    }
  }

  let userBatches: NormalizedBatch[] = [];
  let userEnrolledIds: string[] = [];

  if (session?.token) {
    const account = userStore.accounts[session.accountKey];
    const liveAccount = await fetchRwaUserAccountData(session.token, session.deviceId);
    userBatches = mergeBatches(account?.syncedBatches, liveAccount.userBatches);
    userEnrolledIds = mergeUniqueIds(account?.enrolledIds, liveAccount.enrolledIds);

    if (userBatches.length > 0) {
      publicList = upsertBatchesInPublicFile(userBatches, { categories });
    }
    if (account && (liveAccount.userBatches.length > 0 || liveAccount.enrolledIds.length > 0)) {
      account.syncedBatches = userBatches;
      account.enrolledIds = userEnrolledIds;
      account.updatedAt = new Date().toISOString();
      saveUserStore();
    }
  }

  const merged = mergeBatches(publicList, userBatches).map(formatBatchForClient);
  return res.json({
    new: merged,
    old: [],
    categories,
    total: merged.length,
    ...(session
      ? {
          userBatches: userBatches.map(formatBatchForClient),
          enrolledIds: userEnrolledIds
        }
      : {})
  });
});

// API: Add or update batches into public/batches.json
app.post('/api/batches', (req: Request, res: Response) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const rawList: Array<Record<string, unknown>> = Array.isArray(body.batches)
    ? (body.batches as Array<Record<string, unknown>>)
    : Array.isArray(body.new)
    ? (body.new as Array<Record<string, unknown>>)
    : body.batch && typeof body.batch === 'object'
    ? [body.batch as Record<string, unknown>]
    : [body];

  const existingBefore = new Set(readPublicBatchesFile().newList.map((b) => b.id));
  const incoming: NormalizedBatch[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rawTitle = String(item.title ?? item.name ?? item.course_name ?? '').trim();
    if (!rawTitle) continue;
    const rawId = String(item.id ?? item._id ?? item.courseId ?? item.course_id ?? '').trim();
    const id = rawId || crypto.randomBytes(8).toString('hex');
    const thumbnail = String(item.thumbnail ?? item.thumbnailUrl ?? item.image ?? '').trim();
    const category = item.category ? String(item.category).trim() : undefined;
    const tag = item.tag ? String(item.tag).trim() : undefined;
    incoming.push({
      id,
      oldId: item.oldId ? String(item.oldId).trim() : undefined,
      slug: item.slug ? String(item.slug).trim() : undefined,
      title: rawTitle,
      thumbnail,
      category,
      tags: Array.isArray(item.tags) ? item.tags.map(String) : undefined,
      tag
    });
  }

  if (incoming.length === 0) {
    return res.status(400).json({ success: false, error: 'Batch title is required' });
  }

  const fromClientCache = Boolean(body.fromClientCache || body.preserveOrder);
  const persisted = upsertBatchesInPublicFile(incoming, {
    markCustomEdit: !fromClientCache,
    prependNew: !fromClientCache
  });
  const savedItems = incoming.map((inc) => persisted.find((p) => p.id === inc.id) || formatBatchForClient(inc));
  const anyCreated = incoming.some((inc) => !existingBefore.has(inc.id));

  return res.status(anyCreated ? 201 : 200).json({
    success: true,
    created: anyCreated,
    updated: incoming.some((inc) => existingBefore.has(inc.id)),
    batch: savedItems[0],
    batches: savedItems,
    total: persisted.length
  });
});

app.route('/api/batches/:id')
  .put((req: Request, res: Response) => {
    const targetId = String(req.params.id || '').trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const { newList } = readPublicBatchesFile();
    const existing = newList.find((b) => b.id === targetId || b.oldId === targetId);

    const nextTitle = String(body.title ?? body.name ?? existing?.title ?? '').trim();
    if (!targetId || !nextTitle) {
      return res.status(400).json({ success: false, error: 'Valid batch id and title are required' });
    }

    const updatedBatch: NormalizedBatch = {
      ...(existing || { id: targetId, title: nextTitle, thumbnail: '' }),
      id: existing ? existing.id : targetId,
      title: nextTitle,
      thumbnail:
        body.thumbnail !== undefined || body.image !== undefined
          ? String(body.thumbnail ?? body.image ?? '').trim()
          : existing?.thumbnail || '',
      category: body.category !== undefined ? String(body.category).trim() || undefined : existing?.category,
      tag: body.tag !== undefined ? String(body.tag).trim() || undefined : existing?.tag
    };

    const persisted = upsertBatchesInPublicFile([updatedBatch], { markCustomEdit: true });
    const saved = persisted.find((p) => p.id === updatedBatch.id) || formatBatchForClient(updatedBatch);
    return res.json({ success: true, updated: Boolean(existing), batch: saved, total: persisted.length });
  })
  .patch((req: Request, res: Response) => {
    const targetId = String(req.params.id || '').trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const { newList } = readPublicBatchesFile();
    const existing = newList.find((b) => b.id === targetId || b.oldId === targetId);

    if (!existing) {
      return res.status(404).json({ success: false, error: 'Batch not found' });
    }

    const nextTitle = String(body.title ?? body.name ?? existing.title).trim();
    if (!nextTitle) {
      return res.status(400).json({ success: false, error: 'Batch title cannot be empty' });
    }

    const updatedBatch: NormalizedBatch = {
      ...existing,
      title: nextTitle,
      thumbnail:
        body.thumbnail !== undefined || body.image !== undefined
          ? String(body.thumbnail ?? body.image ?? '').trim()
          : existing.thumbnail,
      category: body.category !== undefined ? String(body.category).trim() || undefined : existing.category,
      tag: body.tag !== undefined ? String(body.tag).trim() || undefined : existing.tag
    };

    const persisted = upsertBatchesInPublicFile([updatedBatch], { markCustomEdit: true });
    const saved = persisted.find((p) => p.id === updatedBatch.id) || formatBatchForClient(updatedBatch);
    return res.json({ success: true, updated: true, batch: saved, total: persisted.length });
  });

function extractRwaErrorMessage(data: unknown, fallback: string): string {
  if (!data || typeof data !== 'object') return fallback;
  const obj = data as {
    message?: string;
    msg?: string;
    error?: string | { message?: string; code?: string };
  };
  if (typeof obj.error === 'object' && obj.error?.message) return obj.error.message;
  if (typeof obj.error === 'string' && obj.error) return obj.error;
  if (obj.message) return obj.message;
  if (obj.msg) return obj.msg;
  return fallback;
}

async function createLoggedInRwaSession(params: {
  accessToken: string;
  refreshToken?: string;
  accessTokenExpiresAt?: string;
  deviceId: string;
  identifier?: string;
  mobile?: string;
  email?: string;
  firstName?: string;
  userObj?: { id?: string; name?: string; firstName?: string; phone?: string; mobile?: string; email?: string };
  localEnrolledIds?: Array<string | number>;
}) {
  const {
    accessToken,
    refreshToken,
    accessTokenExpiresAt,
    deviceId,
    identifier,
    mobile,
    email,
    firstName,
    userObj,
    localEnrolledIds = []
  } = params;

  // Fetch user profile + enrolled course IDs + enrolled courses directly from Rojgar With Ankit
  const accountData = await fetchRwaUserAccountData(accessToken, deviceId);
  const resolvedUser = accountData.user || userObj || {};

  const resolvedUserId = String(resolvedUser.id || identifier || mobile || email || '').trim();
  const resolvedMobile = String(
    resolvedUser.phone || (resolvedUser as { mobile?: string }).mobile || mobile || ''
  )
    .replace(/\D+/g, '')
    .slice(-10);
  const resolvedEmail = String(resolvedUser.email || email || '').trim().toLowerCase();
  const resolvedFirstName = String(
    resolvedUser.name ||
      (resolvedUser as { firstName?: string }).firstName ||
      firstName ||
      resolvedMobile ||
      (resolvedEmail ? resolvedEmail.split('@')[0] : '') ||
      'Student'
  ).trim();

  const accountKey = getAccountKey(resolvedUserId, resolvedMobile, resolvedEmail);
  const existingAccount = userStore.accounts[accountKey];

  const syncedBatchIds = accountData.userBatches.map((b) => b.id);
  const mergedEnrolledIds = mergeUniqueIds(
    existingAccount?.enrolledIds,
    accountData.enrolledIds,
    syncedBatchIds,
    localEnrolledIds
  );
  const mergedSyncedBatches = mergeBatches(existingAccount?.syncedBatches, accountData.userBatches);

  const nowIso = new Date().toISOString();
  userStore.accounts[accountKey] = {
    accountKey,
    userId: resolvedUserId,
    mobile: resolvedMobile,
    email: resolvedEmail,
    firstName: resolvedFirstName,
    token: accessToken,
    refreshToken,
    accessTokenExpiresAt,
    deviceId,
    enrolledIds: mergedEnrolledIds,
    syncedBatches: mergedSyncedBatches,
    updatedAt: nowIso
  };

  const sessionId = crypto.randomUUID();
  const session: SessionRecord = {
    sessionId,
    accountKey,
    userId: resolvedUserId,
    mobile: resolvedMobile,
    email: resolvedEmail,
    firstName: resolvedFirstName,
    token: accessToken,
    refreshToken,
    accessTokenExpiresAt,
    deviceId,
    createdAt: nowIso
  };
  userStore.sessions[sessionId] = session;
  saveUserStore();

  let fullCatalog: NormalizedBatch[] = [];
  try {
    const liveCatalog = await fetchRwaCourseCatalog();
    const toPersist = mergeBatches(liveCatalog.batches, mergedSyncedBatches);
    fullCatalog = upsertBatchesInPublicFile(toPersist, {
      replaceWithUpstream: liveCatalog.batches.length > 0,
      categories: liveCatalog.categories
    });
  } catch {
    const persisted = upsertBatchesInPublicFile(mergedSyncedBatches);
    fullCatalog = mergeBatches(persisted, mergedSyncedBatches).map(formatBatchForClient);
  }

  return {
    session: toClientSession(session, nowIso),
    enrolledIds: mergedEnrolledIds,
    syncedBatches: mergedSyncedBatches.map(formatBatchForClient),
    catalogBatches: fullCatalog
  };
}

// API: Send OTP via Rojgar With Ankit (/app/auth/login/otp or /app/auth/otp/send)
app.all('/api/auth/send_otp', async (req: Request, res: Response) => {
  const rawIdentifier = String(
    req.query.mobile || req.query.identifier || req.body?.mobile || req.body?.identifier || ''
  ).trim();
  const digits = rawIdentifier.replace(/\D+/g, '');
  const isPhone = !rawIdentifier.includes('@') && digits.length >= 10;
  const identifier = isPhone ? digits.slice(-10) : rawIdentifier;

  if (!identifier || (isPhone && identifier.length < 10)) {
    return res.status(400).json({ success: false, msg: 'Valid 10-digit mobile number or email is required.' });
  }

  const deviceId = crypto.randomUUID();
  try {
    // 1. Try RWA login/otp endpoint for existing accounts
    let otpRes = await rwaFetchJson<{
      otpRequestId?: string;
      expiresInSec?: number;
      resendAfterSec?: number;
      maskedPhone?: string;
      maskedContact?: string;
      channel?: string;
      error?: { code?: string; message?: string };
    }>('/app/auth/login/otp', {
      method: 'POST',
      body: { identifier },
      deviceId
    });

    let purpose = 'login';

    // 2. If account not found or login/otp rejects, inspect login/start or send phone OTP
    if (!otpRes.ok) {
      const startRes = await rwaFetchJson<{
        next?: string;
        otp?: {
          otpRequestId?: string;
          expiresInSec?: number;
          resendAfterSec?: number;
          maskedPhone?: string;
          channel?: string;
        };
      }>('/app/auth/login/start', {
        method: 'POST',
        body: { identifier, supports: ['old_password'] },
        deviceId
      });

      if (startRes.ok && startRes.data?.next === 'password_expired' && startRes.data.otp?.otpRequestId) {
        otpRes = { ok: true, status: 200, data: startRes.data.otp };
        purpose = 'reset_password';
      } else if (isPhone) {
        otpRes = await rwaFetchJson('/app/auth/otp/send', {
          method: 'POST',
          body: { phone: identifier, purpose: 'login' },
          deviceId
        });
      }
    }

    if (!otpRes.ok || !otpRes.data?.otpRequestId) {
      const msg = extractRwaErrorMessage(otpRes.data, 'Could not send OTP via Rojgar With Ankit.');
      return res.status(otpRes.status || 400).json({ success: false, msg });
    }

    const otpData = otpRes.data;
    pendingOtpMap.set(identifier.toLowerCase(), {
      otpRequestId: otpData.otpRequestId!,
      purpose,
      deviceId,
      maskedPhone: otpData.maskedPhone || otpData.maskedContact,
      createdAt: Date.now()
    });

    return res.json({
      success: true,
      state: 200,
      otpRequestId: otpData.otpRequestId,
      purpose,
      maskedPhone: otpData.maskedPhone || otpData.maskedContact,
      expiresInSec: otpData.expiresInSec ?? 300,
      resendAfterSec: otpData.resendAfterSec ?? 30,
      msg: `OTP sent to ${otpData.maskedPhone || otpData.maskedContact || identifier}.`
    });
  } catch (err: unknown) {
    const error = err as Error;
    return res.status(502).json({ success: false, msg: error.message || 'Failed to send OTP.' });
  }
});

// API: Verify OTP & Login via Rojgar With Ankit (/app/auth/otp/verify)
app.all('/api/auth/verify_login', async (req: Request, res: Response) => {
  const rawIdentifier = String(
    req.query.mobile || req.query.identifier || req.body?.mobile || req.body?.identifier || ''
  ).trim();
  const digits = rawIdentifier.replace(/\D+/g, '');
  const identifier = !rawIdentifier.includes('@') && digits.length >= 10 ? digits.slice(-10) : rawIdentifier;
  const otp = String(req.query.otp || req.body?.otp || '').trim();
  const bodyOtpRequestId = String(req.body?.otpRequestId || req.query.otpRequestId || '').trim();
  const newPassword = String(req.body?.newPassword || '').trim();
  const localEnrolledIds = Array.isArray(req.body?.localEnrolledIds)
    ? (req.body.localEnrolledIds as Array<string | number>)
    : [];

  if (!identifier || !otp) {
    return res.status(400).json({ success: false, msg: 'Mobile number / email and OTP are required.' });
  }

  const pending = pendingOtpMap.get(identifier.toLowerCase());
  const otpRequestId = bodyOtpRequestId || pending?.otpRequestId || '';
  const deviceId = pending?.deviceId || crypto.randomUUID();

  if (!otpRequestId) {
    return res.status(400).json({ success: false, msg: 'Please click Send OTP first to request an OTP code.' });
  }

  try {
    const verifyRes = await rwaFetchJson<{
      purpose?: string;
      resetToken?: string;
      registrationToken?: string;
      session?: {
        accessToken?: string;
        refreshToken?: string;
        accessTokenExpiresAt?: string;
        user?: { id?: string; name?: string; phone?: string; email?: string };
      };
      accessToken?: string;
      refreshToken?: string;
      accessTokenExpiresAt?: string;
      user?: { id?: string; name?: string; phone?: string; email?: string };
    }>('/app/auth/otp/verify', {
      method: 'POST',
      body: { otpRequestId, code: otp },
      deviceId
    });

    if (!verifyRes.ok || !verifyRes.data) {
      const msg = extractRwaErrorMessage(verifyRes.data, 'Invalid OTP or verification failed.');
      return res.status(verifyRes.status || 401).json({ success: false, msg });
    }

    let authSession = verifyRes.data.session || verifyRes.data;

    // Handle RWA password_expired OTP verification -> password/reset flow
    if (!authSession.accessToken && verifyRes.data.resetToken) {
      if (!newPassword) {
        return res.status(200).json({
          success: false,
          needsPasswordReset: true,
          resetToken: verifyRes.data.resetToken,
          msg: 'OTP verified. Enter a new password to complete your Rojgar With Ankit account login.'
        });
      }
      const resetRes = await rwaFetchJson<{
        session?: typeof authSession;
        accessToken?: string;
        refreshToken?: string;
        accessTokenExpiresAt?: string;
        user?: typeof authSession.user;
      }>('/app/auth/password/reset', {
        method: 'POST',
        body: { resetToken: verifyRes.data.resetToken, newPassword },
        deviceId
      });
      if (!resetRes.ok || !resetRes.data) {
        const msg = extractRwaErrorMessage(resetRes.data, 'Could not complete password reset.');
        return res.status(resetRes.status || 400).json({ success: false, msg });
      }
      authSession = resetRes.data.session || resetRes.data;
    }

    if (!authSession.accessToken) {
      return res.status(401).json({
        success: false,
        msg: 'OTP verified, but no active Rojgar With Ankit account session was returned. Please register on rojgarwithankit.co.in first.'
      });
    }

    pendingOtpMap.delete(identifier.toLowerCase());

    const result = await createLoggedInRwaSession({
      accessToken: authSession.accessToken,
      refreshToken: authSession.refreshToken,
      accessTokenExpiresAt: authSession.accessTokenExpiresAt,
      deviceId,
      identifier,
      mobile: !identifier.includes('@') ? identifier : undefined,
      email: identifier.includes('@') ? identifier : undefined,
      userObj: authSession.user,
      localEnrolledIds
    });

    return res.json({ success: true, ...result });
  } catch (err: unknown) {
    const error = err as Error;
    return res.status(502).json({ success: false, msg: error.message || 'OTP login verification failed.' });
  }
});

// API: Password Reset completion after OTP verification (for password_expired accounts)
app.post('/api/auth/complete_password_reset', async (req: Request, res: Response) => {
  const resetToken = String(req.body?.resetToken || '').trim();
  const newPassword = String(req.body?.newPassword || '').trim();
  const identifier = String(req.body?.identifier || req.body?.mobile || '').trim();
  const localEnrolledIds = Array.isArray(req.body?.localEnrolledIds)
    ? (req.body.localEnrolledIds as Array<string | number>)
    : [];

  if (!resetToken || !newPassword) {
    return res.status(400).json({ success: false, msg: 'Reset token and new password are required.' });
  }

  const deviceId = crypto.randomUUID();
  try {
    const resetRes = await rwaFetchJson<{
      accessToken?: string;
      refreshToken?: string;
      accessTokenExpiresAt?: string;
      user?: { id?: string; name?: string; phone?: string; email?: string };
      session?: {
        accessToken?: string;
        refreshToken?: string;
        accessTokenExpiresAt?: string;
        user?: { id?: string; name?: string; phone?: string; email?: string };
      };
    }>('/app/auth/password/reset', {
      method: 'POST',
      body: { resetToken, newPassword },
      deviceId
    });

    const authSession = resetRes.data?.session || resetRes.data;
    if (!resetRes.ok || !authSession?.accessToken) {
      return res.status(resetRes.status || 400).json({
        success: false,
        msg: extractRwaErrorMessage(resetRes.data, 'Failed to update password.')
      });
    }

    const result = await createLoggedInRwaSession({
      accessToken: authSession.accessToken,
      refreshToken: authSession.refreshToken,
      accessTokenExpiresAt: authSession.accessTokenExpiresAt,
      deviceId,
      identifier,
      userObj: authSession.user,
      localEnrolledIds
    });
    return res.json({ success: true, ...result });
  } catch (err: unknown) {
    const error = err as Error;
    return res.status(502).json({ success: false, msg: error.message || 'Password reset failed.' });
  }
});

// API: Rojgar With Ankit Password Login (/app/auth/login/start -> password | old-password)
app.post('/api/auth/password_login', async (req: Request, res: Response) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const rawLoginId = String(body.loginId || body.userId || body.email || body.mobile || '').trim();
  const rawPassword = String(body.password || '').trim();
  const localEnrolledIds = Array.isArray(body.localEnrolledIds)
    ? (body.localEnrolledIds as Array<string | number>)
    : [];

  if (!rawLoginId || !rawPassword) {
    return res.status(400).json({ success: false, msg: 'Mobile / Email and Password are required.' });
  }

  const digits = rawLoginId.replace(/\D+/g, '');
  const looksLikePhone = !rawLoginId.includes('@') && /^\+?[\d\s-]{10,}$/.test(rawLoginId) && digits.length >= 10;
  const identifier = looksLikePhone ? digits.slice(-10) : rawLoginId;
  const deviceId = crypto.randomUUID();

  try {
    // 1. Check login flow via RWA /app/auth/login/start
    const startRes = await rwaFetchJson<{
      next?: string;
      otp?: {
        otpRequestId?: string;
        expiresInSec?: number;
        resendAfterSec?: number;
        maskedPhone?: string;
      };
    }>('/app/auth/login/start', {
      method: 'POST',
      body: { identifier, supports: ['old_password'] },
      deviceId
    });

    if (!startRes.ok) {
      const msg = extractRwaErrorMessage(startRes.data, 'Rojgar With Ankit account not found.');
      return res.status(startRes.status || 401).json({ success: false, msg });
    }

    const nextStep = startRes.data?.next;
    if (nextStep === 'password_expired') {
      if (startRes.data?.otp?.otpRequestId) {
        pendingOtpMap.set(identifier.toLowerCase(), {
          otpRequestId: startRes.data.otp.otpRequestId,
          purpose: 'reset_password',
          deviceId,
          maskedPhone: startRes.data.otp.maskedPhone,
          createdAt: Date.now()
        });
      }
      return res.status(403).json({
        success: false,
        next: 'password_expired',
        otpRequestId: startRes.data?.otp?.otpRequestId,
        maskedPhone: startRes.data?.otp?.maskedPhone,
        msg: 'Your Rojgar With Ankit password expired. Verify the OTP sent to your mobile via OTP Login.'
      });
    }

    const authEndpoint = nextStep === 'old_password' ? '/app/auth/login/old-password' : '/app/auth/login/password';
    const loginRes = await rwaFetchJson<{
      accessToken?: string;
      refreshToken?: string;
      accessTokenExpiresAt?: string;
      user?: { id?: string; name?: string; phone?: string; email?: string };
      session?: {
        accessToken?: string;
        refreshToken?: string;
        accessTokenExpiresAt?: string;
        user?: { id?: string; name?: string; phone?: string; email?: string };
      };
    }>(authEndpoint, {
      method: 'POST',
      body: { identifier, password: rawPassword },
      deviceId
    });

    const authSession = loginRes.data?.session || loginRes.data;
    if (!loginRes.ok || !authSession?.accessToken) {
      const msg = extractRwaErrorMessage(loginRes.data, 'Invalid Rojgar With Ankit credentials.');
      return res.status(loginRes.status || 401).json({ success: false, msg });
    }

    const result = await createLoggedInRwaSession({
      accessToken: authSession.accessToken,
      refreshToken: authSession.refreshToken,
      accessTokenExpiresAt: authSession.accessTokenExpiresAt,
      deviceId,
      identifier,
      mobile: looksLikePhone ? identifier : undefined,
      email: identifier.includes('@') ? identifier : undefined,
      userObj: authSession.user,
      localEnrolledIds
    });

    return res.json({ success: true, ...result });
  } catch (err: unknown) {
    const error = err as Error;
    return res.status(502).json({ success: false, msg: error.message || 'Rojgar With Ankit login failed.' });
  }
});

// API: Restore current session & sync RWA user batches
app.get('/api/auth/session', async (req: Request, res: Response) => {
  const rawSession = resolveSessionFromReq(req);
  if (!rawSession) {
    return res.status(401).json({ success: false, authenticated: false });
  }

  const session = await ensureFreshSessionToken(rawSession);
  const account = userStore.accounts[session.accountKey];

  let liveBatches: NormalizedBatch[] = [];
  let liveIds: string[] = [];
  if (session.token) {
    const liveData = await fetchRwaUserAccountData(session.token, session.deviceId);
    liveBatches = liveData.userBatches;
    liveIds = liveData.enrolledIds;
  }

  const mergedSyncedBatches = mergeBatches(account?.syncedBatches, liveBatches);
  const mergedEnrolledIds = mergeUniqueIds(account?.enrolledIds, liveIds);

  if (mergedSyncedBatches.length > 0) {
    upsertBatchesInPublicFile(mergedSyncedBatches);
  }

  if (account && (liveBatches.length > 0 || liveIds.length > 0)) {
    account.enrolledIds = mergedEnrolledIds;
    account.syncedBatches = mergedSyncedBatches;
    account.updatedAt = new Date().toISOString();
    saveUserStore();
  }

  return res.json({
    success: true,
    authenticated: true,
    session: toClientSession(session, account?.updatedAt || session.createdAt),
    enrolledIds: mergedEnrolledIds,
    syncedBatches: mergedSyncedBatches.map(formatBatchForClient)
  });
});

// API: Logout (ends session token ONLY; preserves catalog & saved batches)
app.post('/api/auth/logout', async (req: Request, res: Response) => {
  const session = resolveSessionFromReq(req);
  if (session) {
    if (session.token) {
      rwaFetchJson('/app/auth/logout', {
        method: 'POST',
        token: session.token,
        deviceId: session.deviceId
      }).catch(() => {});
    }
    delete userStore.sessions[session.sessionId];
    saveUserStore();
  }
  return res.json({ success: true });
});

// API: Sync enrolled/saved batches for authenticated session
app.all('/api/user/sync', async (req: Request, res: Response) => {
  const rawSession = resolveSessionFromReq(req);
  if (!rawSession) {
    return res.status(401).json({ success: false, msg: 'Active authenticated session is required.' });
  }

  const session = await ensureFreshSessionToken(rawSession);
  const account = userStore.accounts[session.accountKey];
  if (!account) {
    return res.status(401).json({ success: false, msg: 'Account session not found.' });
  }

  if (req.method === 'POST') {
    const incomingEnrolled = Array.isArray(req.body?.enrolledIds)
      ? (req.body.enrolledIds as Array<string | number>)
      : [];
    const replaceEnrolled = Boolean(req.body?.replaceEnrolled);
    const incomingBatches = normalizeRawCourseItems(req.body?.batches);

    account.enrolledIds = replaceEnrolled
      ? mergeUniqueIds(incomingEnrolled)
      : mergeUniqueIds(account.enrolledIds, incomingEnrolled);
    account.syncedBatches = mergeBatches(account.syncedBatches, incomingBatches);
    account.updatedAt = new Date().toISOString();
    saveUserStore();

    if (incomingBatches.length > 0) {
      upsertBatchesInPublicFile(incomingBatches);
    }
  }

  if (session.token) {
    const liveData = await fetchRwaUserAccountData(session.token, session.deviceId);
    if (liveData.userBatches.length > 0 || liveData.enrolledIds.length > 0) {
      account.enrolledIds = mergeUniqueIds(account.enrolledIds, liveData.enrolledIds);
      account.syncedBatches = mergeBatches(account.syncedBatches, liveData.userBatches);
      account.updatedAt = new Date().toISOString();
      saveUserStore();
      if (liveData.userBatches.length > 0) {
        upsertBatchesInPublicFile(liveData.userBatches);
      }
    }
  }

  return res.json({
    success: true,
    enrolledIds: account.enrolledIds,
    syncedBatches: account.syncedBatches.map(formatBatchForClient),
    updatedAt: account.updatedAt
  });
});

interface RwaSubjectItem {
  id?: string | number;
  title?: string;
  lessonCount?: number;
  thumbnailUrl?: string;
}

interface RwaChapterItem {
  id?: string | number;
  title?: string;
  lessonCount?: number;
}

interface RwaLessonItem {
  id?: string | number;
  title?: string;
  status?: string;
  kind?: string;
  hasVideo?: boolean;
  pdfCount?: number;
  locked?: boolean;
  durationSeconds?: number;
  thumbnailUrl?: string;
  addedAt?: string;
  scheduledAt?: string;
  video?: { provider?: string; youtubeId?: string; url?: string };
  pdfs?: Array<string | { title?: string; url?: string }>;
}

function mapRwaLessonToContentItem(
  lesson: RwaLessonItem,
  courseId: string,
  parentId: string
): Record<string, unknown> {
  const lessonId = String(lesson.id ?? '').trim();
  const title = String(lesson.title || 'Untitled Lecture').trim();
  const rawPdfs = Array.isArray(lesson.pdfs) ? lesson.pdfs : [];
  const attachedPdfs = rawPdfs
    .map((p, idx) => {
      if (typeof p === 'string') {
        return {
          id: `${lessonId}_pdf_${idx}`,
          title: `${title} - Notes${rawPdfs.length > 1 ? ` ${idx + 1}` : ''}`,
          pdf_link: p
        };
      }
      if (p && typeof p === 'object' && p.url) {
        return {
          id: `${lessonId}_pdf_${idx}`,
          title: String(p.title || `${title} - Notes`),
          pdf_link: String(p.url)
        };
      }
      return null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const ytId = lesson.video?.provider === 'youtube' ? String(lesson.video.youtubeId || '') : '';
  const streamUrl = lesson.video?.url ? String(lesson.video.url) : '';
  if (ytId || streamUrl || attachedPdfs.length > 0) {
    classMetaCache.set(`${courseId}_${lessonId}`, {
      title,
      ytUrl: ytId,
      streamUrl,
      pdfs: attachedPdfs,
      thumbnail: lesson.thumbnailUrl ? formatThumbForClient(lesson.thumbnailUrl) : undefined
    });
  }

  const isLive = String(lesson.status || '').toLowerCase() === 'live';
  const isUpcoming =
    String(lesson.status || '').toLowerCase() === 'processing' ||
    String(lesson.status || '').toLowerCase() === 'upcoming';

  return {
    id: lessonId,
    course_id: courseId,
    parent_id: parentId,
    Title: title,
    title,
    material_type: 'VIDEO',
    type: 'VIDEO',
    thumbnail: formatThumbForClient(lesson.thumbnailUrl || ''),
    duration: '',
    duration_in_secs: String(lesson.durationSeconds || 0),
    event_date: lesson.addedAt || lesson.scheduledAt || '',
    pdf_link: attachedPdfs[0]?.pdf_link || '',
    class_pdfs: attachedPdfs,
    live_status: isLive ? 1 : isUpcoming ? 2 : 0,
    locked: Boolean(lesson.locked),
    files_count: lesson.pdfCount ?? attachedPdfs.length
  };
}

// API: Folder contents (Subjects -> Chapters -> Lessons + Demo Classes + Combo Courses)
app.get(['/api/folder_contents', '/get/folder_contentsv3'], async (req: Request, res: Response) => {
  const rawCourseId = String(req.query.course_id || req.query.id || '').trim();
  const parentId = String(req.query.parent_id || '-1').trim();

  if (!rawCourseId) {
    return res.status(400).json({ error: 'course_id is required' });
  }

  const rawSession = resolveSessionFromReq(req);
  const session = rawSession ? await ensureFreshSessionToken(rawSession) : null;
  const cacheKey = `rwa_folder_${rawCourseId}_${parentId}_${session ? session.userId : 'anon'}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    return res.json(cached.data);
  }

  try {
    const items: unknown[] = [];
    const isFreeCourse = rawCourseId.startsWith('free_');
    const numericFreeId = isFreeCourse ? rawCourseId.slice('free_'.length) : rawCourseId;

    // 1. Free Course Folder Navigation
    if (parentId.startsWith('__FCHAP__:')) {
      const [, fCourseId, fSubId, fChapId] = parentId.split(':');
      const lesRes = await rwaFetchJson<{ items?: RwaLessonItem[] }>(
        `/web/courses/free/${encodeURIComponent(fCourseId)}/subjects/${encodeURIComponent(fSubId)}/chapters/${encodeURIComponent(fChapId)}/lessons?offset=0`
      );
      for (const lesson of lesRes.data?.items || []) {
        items.push(mapRwaLessonToContentItem(lesson, `free_${fCourseId}`, parentId));
      }
    } else if (parentId.startsWith('__FSUB__:')) {
      const [, fCourseId, fSubId] = parentId.split(':');
      const chRes = await rwaFetchJson<{ items?: RwaChapterItem[] }>(
        `/digital-courses/external-courses/${encodeURIComponent(fCourseId)}/subjects/${encodeURIComponent(fSubId)}/chapters?limit=50`
      );
      for (const ch of chRes.data?.items || []) {
        const chId = String(ch.id ?? '').trim();
        if (!chId) continue;
        items.push({
          id: `__FCHAP__:${fCourseId}:${fSubId}:${chId}`,
          course_id: `free_${fCourseId}`,
          parent_id: parentId,
          Title: ch.title || 'Chapter',
          title: ch.title || 'Chapter',
          material_type: 'FOLDER',
          type: 'FOLDER',
          videos_count: ch.lessonCount ?? 0,
          files_count: 0
        });
      }
    } else if (isFreeCourse && parentId === '-1') {
      const subRes = await rwaFetchJson<{ items?: RwaSubjectItem[] }>(
        `/digital-courses/external-courses/${encodeURIComponent(numericFreeId)}/subjects?limit=50`
      );
      for (const sub of subRes.data?.items || []) {
        const sid = String(sub.id ?? '').trim();
        if (!sid) continue;
        items.push({
          id: `__FSUB__:${numericFreeId}:${sid}`,
          course_id: rawCourseId,
          parent_id: parentId,
          Title: sub.title || 'Subject',
          title: sub.title || 'Subject',
          material_type: 'FOLDER',
          type: 'FOLDER',
          thumbnail: formatThumbForClient(sub.thumbnailUrl || ''),
          videos_count: sub.lessonCount ?? 0,
          files_count: 0
        });
      }
    }
    // 2. Paid Course Chapter -> Lessons
    else if (parentId.startsWith('__CHAP__:')) {
      const [, cid, sid, chId] = parentId.split(':');
      let cursor: string | null = null;
      for (let p = 0; p < 10; p++) {
        const q = new URLSearchParams({ limit: '50' });
        if (cursor) q.set('cursor', cursor);
        const lesRes = await rwaPaidCourseGet<{ items?: RwaLessonItem[]; nextCursor?: string | null }>(
          `/${encodeURIComponent(cid)}/subjects/${encodeURIComponent(sid)}/chapters/${encodeURIComponent(chId)}/lessons?${q.toString()}`,
          session
        );
        if (!lesRes.ok || !lesRes.data) break;
        const list = lesRes.data.items || [];
        for (const lesson of list) {
          items.push(mapRwaLessonToContentItem(lesson, cid, parentId));
        }
        if (!lesRes.data.nextCursor || list.length === 0) break;
        cursor = lesRes.data.nextCursor;
      }
    }
    // 3. Paid Course Subject -> Chapters
    else if (parentId.startsWith('__SUB__:')) {
      const [, cid, sid] = parentId.split(':');
      let cursor: string | null = null;
      for (let p = 0; p < 10; p++) {
        const q = new URLSearchParams({ limit: '50' });
        if (cursor) q.set('cursor', cursor);
        const chRes = await rwaPaidCourseGet<{ items?: RwaChapterItem[]; nextCursor?: string | null }>(
          `/${encodeURIComponent(cid)}/subjects/${encodeURIComponent(sid)}/chapters?${q.toString()}`,
          session
        );
        if (!chRes.ok || !chRes.data) break;
        const list = chRes.data.items || [];
        for (const ch of list) {
          const chId = String(ch.id ?? '').trim();
          if (!chId) continue;
          items.push({
            id: `__CHAP__:${cid}:${sid}:${chId}`,
            course_id: cid,
            parent_id: parentId,
            Title: ch.title || 'Chapter',
            title: ch.title || 'Chapter',
            material_type: 'FOLDER',
            type: 'FOLDER',
            videos_count: ch.lessonCount ?? 0,
            files_count: 0
          });
        }
        if (!chRes.data.nextCursor || list.length === 0) break;
        cursor = chRes.data.nextCursor;
      }
    }
    // 4. Paid Course Demo Classes folder
    else if (parentId.startsWith('__DEMO__:')) {
      const cid = parentId.slice('__DEMO__:'.length);
      const demoRes = await rwaPaidCourseGet<{ items?: RwaLessonItem[] }>(
        `/${encodeURIComponent(cid)}/demo-lessons`,
        session
      );
      for (const lesson of demoRes.data?.items || []) {
        items.push(mapRwaLessonToContentItem(lesson, cid, parentId));
      }
    }
    // 5. Paid Course Root (or Combo Sub-Course __COURSE__:<cid>)
    else {
      const targetCourseId = parentId.startsWith('__COURSE__:')
        ? parentId.slice('__COURSE__:'.length).trim()
        : rawCourseId;

      const detailRes = await rwaPaidCourseGet<{ isCombo?: boolean; hasDemo?: boolean }>(
        `/${encodeURIComponent(targetCourseId)}`,
        session
      );

      if (detailRes.data?.isCombo) {
        const comboRes = await rwaPaidCourseGet<{ items?: RwaPaidCourseRaw[] }>(
          `/${encodeURIComponent(targetCourseId)}/courses?limit=50`,
          session
        );
        for (const subCourse of comboRes.data?.items || []) {
          const scid = String(subCourse.id ?? '').trim();
          if (!scid) continue;
          items.push({
            id: `__COURSE__:${scid}`,
            course_id: scid,
            parent_id: parentId,
            Title: subCourse.title || 'Included Course',
            title: subCourse.title || 'Included Course',
            material_type: 'FOLDER',
            type: 'FOLDER',
            thumbnail: formatThumbForClient(subCourse.thumbnailUrl || ''),
            videos_count: 0,
            files_count: 0
          });
        }
      }

      // Fetch Subjects
      let cursor: string | null = null;
      for (let p = 0; p < 10; p++) {
        const q = new URLSearchParams({ limit: '50' });
        if (cursor) q.set('cursor', cursor);
        const subRes = await rwaPaidCourseGet<{ items?: RwaSubjectItem[]; nextCursor?: string | null }>(
          `/${encodeURIComponent(targetCourseId)}/subjects?${q.toString()}`,
          session
        );
        if (!subRes.ok || !subRes.data) break;
        const list = subRes.data.items || [];
        for (const sub of list) {
          const sid = String(sub.id ?? '').trim();
          if (!sid) continue;
          items.push({
            id: `__SUB__:${targetCourseId}:${sid}`,
            course_id: targetCourseId,
            parent_id: parentId,
            Title: sub.title || 'Subject',
            title: sub.title || 'Subject',
            material_type: 'FOLDER',
            type: 'FOLDER',
            thumbnail: formatThumbForClient(sub.thumbnailUrl || ''),
            videos_count: sub.lessonCount ?? 0,
            files_count: 0
          });
        }
        if (!subRes.data.nextCursor || list.length === 0) break;
        cursor = subRes.data.nextCursor;
      }

      // Check Demo Classes
      if (detailRes.data?.hasDemo) {
        const demoRes = await rwaPaidCourseGet<{ items?: RwaLessonItem[] }>(
          `/${encodeURIComponent(targetCourseId)}/demo-lessons`,
          session
        );
        const demos = demoRes.data?.items || [];
        if (demos.length > 0) {
          if (items.length > 0) {
            items.unshift({
              id: `__DEMO__:${targetCourseId}`,
              course_id: targetCourseId,
              parent_id: parentId,
              Title: 'Demo Classes (Free Preview)',
              title: 'Demo Classes (Free Preview)',
              material_type: 'FOLDER',
              type: 'FOLDER',
              videos_count: demos.length,
              files_count: 0
            });
          } else {
            for (const lesson of demos) {
              items.push(mapRwaLessonToContentItem(lesson, targetCourseId, parentId));
            }
          }
        }
      }
    }

    const responsePayload = {
      status: 200,
      message: 'Success',
      data: items
    };
    cache.set(cacheKey, { time: Date.now(), data: responsePayload });
    return res.json(responsePayload);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in RWA folder_contents:', error.message);
    return res.status(500).json({ status: 500, message: error.message, data: [] });
  }
});

// API: Course Live Classes, Demo Classes & Test Series aggregation
app.get('/api/course_extras', async (req: Request, res: Response) => {
  const rawCourseId = String(req.query.course_id || req.query.id || '').trim();
  if (!rawCourseId) {
    return res.status(400).json({ error: 'course_id is required' });
  }

  const rawSession = resolveSessionFromReq(req);
  const session = rawSession ? await ensureFreshSessionToken(rawSession) : null;
  const cacheKey = `rwa_extras_${rawCourseId}_${session ? session.userId : 'anon'}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    return res.json(cached.data);
  }

  try {
    const live: Array<Record<string, unknown>> = [];
    const recent: Array<Record<string, unknown>> = [];
    const tests: Array<{
      id: string;
      title: string;
      questions: number;
      marks: number;
      durationMins: number;
      classTitle?: string;
      classId?: string;
    }> = [];

    if (rawCourseId.startsWith('free_')) {
      const numericFreeId = rawCourseId.slice('free_'.length);
      const liveRes = await rwaFetchJson<{ items?: RwaLessonItem[] }>(
        `/web/courses/free/${encodeURIComponent(numericFreeId)}/live`
      );
      for (const item of liveRes.data?.items || []) {
        const mapped = mapRwaLessonToContentItem(item, rawCourseId, '-1');
        if (String(item.status || '').toLowerCase() === 'live') {
          live.push(mapped);
        } else {
          recent.push(mapped);
        }
      }
    } else {
      // Live & previous live classes when signed in
      if (session?.token) {
        const [currentLive, prevLive, testSeriesRes] = await Promise.all([
          rwaFetchJson<{ items?: RwaLessonItem[] }>(
            `/web/live-classes?scope=enrolled&courseId=${encodeURIComponent(rawCourseId)}&status=current&limit=20`,
            { token: session.token, deviceId: session.deviceId }
          ),
          rwaFetchJson<{ items?: RwaLessonItem[] }>(
            `/web/live-classes?scope=enrolled&courseId=${encodeURIComponent(rawCourseId)}&status=completed&limit=20`,
            { token: session.token, deviceId: session.deviceId }
          ),
          rwaFetchJson<{
            items?: Array<{
              id?: string | number;
              title?: string;
              totalTests?: number;
              testCount?: number;
            }>;
          }>(`/app/me/courses/${encodeURIComponent(rawCourseId)}/test-series`, {
            token: session.token,
            deviceId: session.deviceId
          })
        ]);

        for (const item of currentLive.data?.items || []) {
          const lid = String(item.id ?? '').trim();
          if (lid) {
            classMetaCache.set(`${rawCourseId}_${lid}`, {
              title: String(item.title || 'Live Class'),
              ytUrl: '',
              streamUrl: '',
              pdfs: [],
              isLiveClass: true
            });
          }
          live.push(mapRwaLessonToContentItem(item, rawCourseId, '-1'));
        }
        for (const item of prevLive.data?.items || []) {
          const lid = String(item.id ?? '').trim();
          if (lid) {
            classMetaCache.set(`${rawCourseId}_${lid}`, {
              title: String(item.title || 'Recorded Live Class'),
              ytUrl: '',
              streamUrl: '',
              pdfs: [],
              isLiveClass: true
            });
          }
          recent.push(mapRwaLessonToContentItem(item, rawCourseId, '-1'));
        }
        for (const ts of testSeriesRes.data?.items || []) {
          const tid = String(ts.id ?? '').trim();
          if (!tid) continue;
          tests.push({
            id: tid,
            title: String(ts.title || 'Test Series'),
            questions: Number(ts.totalTests || ts.testCount || 0),
            marks: 0,
            durationMins: 0
          });
        }
      }

      // Include course demo-lessons and includedTestSeries from course detail
      const [detailRes, demoRes] = await Promise.all([
        rwaPaidCourseGet<{
          includedTestSeries?: Array<{ id?: string | number; title?: string; testCount?: number }>;
        }>(`/${encodeURIComponent(rawCourseId)}`, session),
        rwaPaidCourseGet<{ items?: RwaLessonItem[] }>(
          `/${encodeURIComponent(rawCourseId)}/demo-lessons`,
          session
        )
      ]);

      if (recent.length === 0 && demoRes.ok && demoRes.data?.items) {
        for (const d of demoRes.data.items) {
          recent.push(mapRwaLessonToContentItem(d, rawCourseId, '-1'));
        }
      }

      if (tests.length === 0 && Array.isArray(detailRes.data?.includedTestSeries)) {
        for (const ts of detailRes.data.includedTestSeries) {
          const tid = String(ts.id ?? '').trim();
          if (!tid) continue;
          tests.push({
            id: tid,
            title: String(ts.title || 'Included Test Series'),
            questions: Number(ts.testCount || 0),
            marks: 0,
            durationMins: 0
          });
        }
      }
    }

    const payload = { live, recent, tests };
    cache.set(cacheKey, { time: Date.now(), data: payload });
    return res.json(payload);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in RWA course_extras:', error.message);
    return res.status(500).json({ live: [], recent: [], tests: [], error: error.message });
  }
});

// API: Video Details & Stream URL resolution via Rojgar With Ankit
app.get(['/api/video_details', '/get/fetchVideoDetailsById'], async (req: Request, res: Response) => {
  const courseId = String(req.query.course_id || '').trim();
  const videoId = String(req.query.video_id || '').trim();

  if (!courseId || !videoId) {
    return res.status(400).json({ error: 'course_id and video_id are required' });
  }

  const rawSession = resolveSessionFromReq(req);
  const session = rawSession ? await ensureFreshSessionToken(rawSession) : null;
  const cacheKey = `rwa_video_${courseId}_${videoId}_${session ? session.userId : 'anon'}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < VIDEO_CACHE_TTL) {
    return res.json(cached.data);
  }

  let meta = classMetaCache.get(`${courseId}_${videoId}`);

  // Cold-cache fallback for free courses if /video_details is requested directly
  if (!meta && courseId.startsWith('free_')) {
    const numericFreeId = courseId.slice('free_'.length);
    try {
      const liveRes = await rwaFetchJson<{ items?: RwaLessonItem[] }>(
        `/web/courses/free/${encodeURIComponent(numericFreeId)}/live`
      );
      for (const lesson of liveRes.data?.items || []) {
        mapRwaLessonToContentItem(lesson, courseId, '-1');
      }
      meta = classMetaCache.get(`${courseId}_${videoId}`);
      if (!meta) {
        const subRes = await rwaFetchJson<{ items?: RwaSubjectItem[] }>(
          `/digital-courses/external-courses/${encodeURIComponent(numericFreeId)}/subjects?limit=50`
        );
        for (const sub of subRes.data?.items || []) {
          const sid = String(sub.id ?? '').trim();
          if (!sid) continue;
          const chRes = await rwaFetchJson<{ items?: RwaChapterItem[] }>(
            `/digital-courses/external-courses/${encodeURIComponent(numericFreeId)}/subjects/${encodeURIComponent(sid)}/chapters?limit=50`
          );
          for (const ch of chRes.data?.items || []) {
            const chId = String(ch.id ?? '').trim();
            if (!chId) continue;
            const lesRes = await rwaFetchJson<{ items?: RwaLessonItem[] }>(
              `/web/courses/free/${encodeURIComponent(numericFreeId)}/subjects/${encodeURIComponent(sid)}/chapters/${encodeURIComponent(chId)}/lessons?offset=0`
            );
            for (const lesson of lesRes.data?.items || []) {
              mapRwaLessonToContentItem(lesson, courseId, `__FCHAP__:${numericFreeId}:${sid}:${chId}`);
            }
            if (classMetaCache.has(`${courseId}_${videoId}`)) break;
          }
          if (classMetaCache.has(`${courseId}_${videoId}`)) break;
        }
        meta = classMetaCache.get(`${courseId}_${videoId}`);
      }
    } catch {}
  }

  // Direct playback for free courses / cached demo videos
  if (meta && (meta.ytUrl || meta.streamUrl)) {
    const ytId = extractYoutubeId(meta.ytUrl || meta.streamUrl);
    const payload = ytId
      ? {
          success: true,
          video_id: videoId,
          course_id: courseId,
          title: meta.title,
          decoded_video_link: ytId,
          decoded_pdf_link: meta.pdfs[0]?.pdf_link || null
        }
      : {
          success: true,
          video_id: videoId,
          course_id: courseId,
          title: meta.title,
          decoded_video_link: meta.streamUrl,
          file_link: meta.streamUrl,
          qualities: [{ quality: 'Auto', url: meta.streamUrl }],
          decoded_pdf_link: meta.pdfs[0]?.pdf_link || null
        };
    cache.set(cacheKey, { time: Date.now(), data: payload });
    return res.json(payload);
  }

  try {
    const endpoint = meta?.isLiveClass
      ? `/web/live-classes/${encodeURIComponent(videoId)}/access`
      : `/digital-courses/paid-courses/lessons/${encodeURIComponent(videoId)}/access`;

    const accessRes = await rwaFetchJson<{
      title?: string;
      thumbnailUrl?: string;
      videoStatus?: string;
      video?: {
        provider?: string;
        youtubeId?: string;
        url?: string;
        hlsUrl?: string;
        playbackUrl?: string;
        qualities?: Array<{ quality?: string; label?: string; url?: string }>;
      };
      pdfs?: Array<{ title?: string; url?: string } | string>;
      error?: { code?: string; message?: string };
    }>(endpoint, {
      token: session?.token,
      deviceId: session?.deviceId
    });

    if (!accessRes.ok || !accessRes.data) {
      if (accessRes.status === 401) {
        return res.status(401).json({
          success: false,
          error: 'Please sign in with your Rojgar With Ankit account to watch this lecture.'
        });
      }
      if (accessRes.status === 403) {
        return res.status(403).json({
          success: false,
          error: 'This lecture is locked. Enroll or purchase this batch on Rojgar With Ankit to unlock it.'
        });
      }
      throw new Error(extractRwaErrorMessage(accessRes.data, `Upstream returned ${accessRes.status}`));
    }

    const data = accessRes.data;
    const title = data.title || meta?.title || 'Rojgar With Ankit Lecture';
    const firstPdf = Array.isArray(data.pdfs) && data.pdfs.length > 0
      ? typeof data.pdfs[0] === 'string'
        ? data.pdfs[0]
        : data.pdfs[0]?.url || null
      : meta?.pdfs[0]?.pdf_link || null;

    if (data.video?.provider === 'youtube' && data.video.youtubeId) {
      const payload = {
        success: true,
        video_id: videoId,
        course_id: courseId,
        title,
        decoded_video_link: data.video.youtubeId,
        decoded_pdf_link: firstPdf
      };
      cache.set(cacheKey, { time: Date.now(), data: payload });
      return res.json(payload);
    }

    const rawStreamUrl = String(
      data.video?.url || data.video?.hlsUrl || data.video?.playbackUrl || ''
    ).trim();

    if (!rawStreamUrl) {
      return res.status(404).json({
        success: false,
        error:
          data.videoStatus === 'processing'
            ? 'This video is currently processing on Rojgar With Ankit. Please check again shortly.'
            : 'Video stream URL is not available for this lesson.'
      });
    }

    const ytId = /youtube\.com|youtu\.be/i.test(rawStreamUrl) ? extractYoutubeId(rawStreamUrl) : '';
    const qualities = Array.isArray(data.video?.qualities) && data.video.qualities.length > 0
      ? data.video.qualities
          .filter((q) => q.url)
          .map((q) => ({ quality: q.quality || q.label || 'Auto', url: q.url! }))
      : [{ quality: 'Auto (HLS)', url: rawStreamUrl }];

    const payload = ytId
      ? {
          success: true,
          video_id: videoId,
          course_id: courseId,
          title,
          decoded_video_link: ytId,
          decoded_pdf_link: firstPdf
        }
      : {
          success: true,
          video_id: videoId,
          course_id: courseId,
          title,
          decoded_video_link: rawStreamUrl,
          file_link: rawStreamUrl,
          qualities,
          decoded_pdf_link: firstPdf
        };

    cache.set(cacheKey, { time: Date.now(), data: payload });
    return res.json(payload);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in RWA video_details:', error.message);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// API: Proxy Thumbnails & Course Images (avoids CDN hotlink issues, SSRF-validated)
app.get('/api/img_proxy', async (req: Request, res: Response) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!isSafeRemoteUrl(rawUrl)) {
    return res.status(400).send('Invalid url parameter');
  }

  try {
    const response = await safeProxyFetch(rawUrl, {
      'User-Agent': RWA_DEFAULT_HEADERS['User-Agent'],
      Referer: `${RWA_SITE_BASE}/`,
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
    });

    if (!response.ok) {
      return res.status(response.status).send('Image fetch failed');
    }

    const ct = response.headers.get('content-type') || 'image/jpeg';
    if (!ct.startsWith('image/') && !ct.includes('octet-stream')) {
      return res.status(404).send('Not an image');
    }

    res.setHeader('Content-Type', ct.includes('octet-stream') ? 'image/jpeg' : ct);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');

    const buffer = Buffer.from(await response.arrayBuffer());
    return res.end(buffer);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in img proxy:', error.message);
    return res.status(500).send('Image proxy failure');
  }
});

// API: Proxy PDF / Notes (SSRF-validated)
app.get(['/api/pdf_proxy', '/pdf'], async (req: Request, res: Response) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!isSafeRemoteUrl(rawUrl)) {
    return res.status(400).send('Invalid url parameter');
  }

  try {
    const response = await safeProxyFetch(rawUrl, {
      'User-Agent': RWA_DEFAULT_HEADERS['User-Agent'],
      Referer: `${RWA_SITE_BASE}/`
    });

    if (!response.ok) {
      return res.status(response.status).send(`Failed to fetch PDF: ${response.statusText}`);
    }

    const fileName = 'rwa_study_notes.pdf';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');

    const arrayBuffer = await response.arrayBuffer();
    return res.end(Buffer.from(arrayBuffer));
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in pdf proxy:', error.message);
    return res.status(500).send(`Error fetching PDF: ${error.message}`);
  }
});

// API: Video & HLS Segment Proxy (SSRF-validated)
app.get(['/video', '/api/video_proxy'], async (req: Request, res: Response) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!isSafeRemoteUrl(rawUrl)) {
    return res.status(400).send('Invalid url parameter');
  }

  try {
    const clientHeaders: Record<string, string> = {
      'User-Agent': (req.headers['user-agent'] as string) || RWA_DEFAULT_HEADERS['User-Agent'],
      Referer: `${RWA_SITE_BASE}/`
    };
    if (req.headers.range) {
      clientHeaders.Range = req.headers.range as string;
    }

    const response = await safeProxyFetch(rawUrl, clientHeaders);
    if (!response.ok) {
      return res.status(response.status).send('Video stream error');
    }

    const ct = response.headers.get('content-type') || '';
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Range');

    const isPlaylist = ct.includes('mpegurl') || rawUrl.includes('.m3u8');
    if (isPlaylist) {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      let bodyText = await response.text();
      bodyText = bodyText
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('/video?')) {
            return line;
          }
          try {
            const absUrl = new URL(trimmed, rawUrl).toString();
            return `/video?url=${encodeURIComponent(absUrl)}`;
          } catch {
            return line;
          }
        })
        .join('\n');
      return res.send(bodyText);
    }

    res.setHeader('Content-Type', ct || 'video/mp2t');
    if (response.headers.get('content-range')) {
      res.setHeader('Content-Range', response.headers.get('content-range')!);
      res.status(206);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    res.setHeader('Content-Length', buffer.length.toString());
    return res.end(buffer);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in video proxy:', error.message);
    return res.status(500).send('Stream proxy failure');
  }
});

// API: MPD DASH stream proxy (SSRF-validated)
app.get('/mpd', async (req: Request, res: Response) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!isSafeRemoteUrl(rawUrl)) return res.status(400).send('Invalid url');

  try {
    const response = await safeProxyFetch(rawUrl, RWA_DEFAULT_HEADERS);
    if (!response.ok) return res.status(response.status).send('MPD error');

    const ct = response.headers.get('content-type') || 'application/dash+xml';
    res.setHeader('Content-Type', ct);
    res.setHeader('Access-Control-Allow-Origin', '*');
    const buf = Buffer.from(await response.arrayBuffer());
    return res.end(buf);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in mpd proxy:', error.message);
    return res.status(500).send('MPD failure');
  }
});

async function startServer() {
  const isDev = process.env.NODE_ENV !== 'production';

  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Rojgar With Ankit portal server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
