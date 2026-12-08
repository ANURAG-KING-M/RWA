import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json());

// Enable CORS for all media/API requests
app.use((_req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Range');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  next();
});

const cache = new Map<string, { time: number; data: unknown }>();
const classMetaCache = new Map<string, { title: string; ytUrl: string; pdfUrl: string }>();
const CACHE_TTL = 1000 * 60 * 30; // 30 mins
const VIDEO_CACHE_TTL = 1000 * 60 * 10; // 10 mins for signed stream URLs

const UPSTREAM_BASE = 'https://vidyagram.studybeepro.site';
const DEFAULT_USER_ID = '6ad040f0194fc7878e76a090';

const UPSTREAM_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Referer': `${UPSTREAM_BASE}/`,
  'Accept': 'application/json, text/plain, */*'
};

function wrapImgProxy(url?: string): string {
  const u = String(url || '').trim();
  if (!u || !/^https?:\/\//i.test(u)) return '';
  return `/api/img_proxy?url=${encodeURIComponent(u)}`;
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

async function getOldToNewCourseMap(): Promise<Map<string, string>> {
  const cacheKey = 'old_to_new_map';
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    return cached.data as Map<string, string>;
  }

  const map = new Map<string, string>();
  try {
    const res = await fetch(`${UPSTREAM_BASE}/batches.json`, { headers: UPSTREAM_HEADERS });
    if (res.ok) {
      const json = (await res.json()) as {
        courses?: Array<{ oldId?: string | number; newId?: string }>;
      };
      for (const c of json.courses || []) {
        if (c.oldId && c.newId) {
          map.set(String(c.oldId).trim(), String(c.newId).trim());
        }
      }
    }
  } catch (err) {
    console.warn('Could not load old->new batch map:', (err as Error).message);
  }
  cache.set(cacheKey, { time: Date.now(), data: map });
  return map;
}

async function resolveCourseId(rawId: string): Promise<string> {
  const trimmed = String(rawId || '').trim();
  if (/^[a-f0-9]{24}$/i.test(trimmed)) {
    return trimmed;
  }
  const map = await getOldToNewCourseMap();
  return map.get(trimmed) || trimmed;
}

// API: Live Batches list directly from upstream server
app.get(['/api/batches', '/batches.json'], async (_req: Request, res: Response) => {
  const cacheKey = 'live_batches';
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    return res.json(cached.data);
  }

  try {
    const [phpRes, oldMap] = await Promise.all([
      fetch(`${UPSTREAM_BASE}/batches.php`, { headers: UPSTREAM_HEADERS }),
      getOldToNewCourseMap()
    ]);

    if (phpRes.ok) {
      const json = (await phpRes.json()) as {
        state?: number;
        data?: Array<{ id?: string; name?: string; thumbnail?: string }>;
      };

      const reverseOldMap = new Map<string, string>();
      for (const [oldId, newId] of oldMap.entries()) {
        if (!reverseOldMap.has(newId)) {
          reverseOldMap.set(newId, oldId);
        }
      }

      const list = (json.data || [])
        .filter((item) => item && item.id && item.name && item.name.trim() !== '')
        .map((item) => {
          const id = String(item.id).trim();
          return {
            id,
            oldId: reverseOldMap.get(id),
            title: String(item.name).trim(),
            thumbnail: wrapImgProxy(item.thumbnail)
          };
        });

      if (list.length > 0) {
        const payload = { new: list, old: [] };
        cache.set(cacheKey, { time: Date.now(), data: payload });
        return res.json(payload);
      }
    }

    throw new Error('Upstream batches.php returned empty or invalid payload');
  } catch (err: unknown) {
    const error = err as Error;
    console.warn('Upstream batches fetch failed, falling back to local:', error.message);

    const localFile = path.join(__dirname, 'src/data/batches.json');
    if (fs.existsSync(localFile)) {
      const data = JSON.parse(fs.readFileSync(localFile, 'utf8'));
      return res.json(data);
    }

    res.status(500).json({ error: 'Failed to fetch batches', message: error.message });
  }
});

// API: Folder contents (Folders, Lectures/Videos, Attached PDFs, Standalone PDFs)
app.get(['/api/folder_contents', '/get/folder_contentsv3'], async (req: Request, res: Response) => {
  const rawCourseId = (req.query.course_id as string) || (req.query.id as string);
  const parentId = (req.query.parent_id as string) || '-1';
  const rawPathParam = req.query.path as string | undefined;

  if (!rawCourseId) {
    return res.status(400).json({ error: 'course_id is required' });
  }

  const courseId = await resolveCourseId(rawCourseId);

  let pathArray: string[] = [];
  if (rawPathParam) {
    try {
      const parsed = JSON.parse(rawPathParam);
      if (Array.isArray(parsed)) pathArray = parsed.map(String);
    } catch {
      pathArray = [rawPathParam];
    }
  } else if (parentId && parentId !== '-1') {
    if (parentId.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(parentId);
        if (Array.isArray(parsed)) pathArray = parsed.map(String);
      } catch {
        pathArray = [parentId];
      }
    } else {
      pathArray = [parentId];
    }
  }

  const cacheKey = `folder_${courseId}_${JSON.stringify(pathArray)}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    return res.json(cached.data);
  }

  try {
    const query = new URLSearchParams({
      action: 'folder',
      courseId,
      userId: DEFAULT_USER_ID
    });
    if (pathArray.length > 0) {
      query.set('path', JSON.stringify(pathArray));
    }

    const targetUrl = `${UPSTREAM_BASE}/api.php?${query.toString()}`;
    const upstream = await fetch(targetUrl, { headers: UPSTREAM_HEADERS });

    if (!upstream.ok) {
      throw new Error(`Upstream returned ${upstream.status}`);
    }

    const json = (await upstream.json()) as {
      state?: number;
      msg?: string;
      data?: {
        path?: string[];
        folders?: Array<{
          name?: string;
          videos?: number;
          pdfs?: number;
          locked?: boolean;
          position?: number;
          image?: string;
        }>;
        classes?: Array<{
          _id?: string;
          classId?: string;
          courseClassId?: string;
          course?: string;
          title?: string;
          teacherName?: string;
          duration?: number;
          image?: string;
          class_link?: string;
          link?: string;
          isYoutubeRedirect?: boolean;
          streamStatus?: string;
          hasPlayback?: boolean;
          startDate?: string;
          addedAt?: string;
          classCreatedAt?: string;
          classPdf?: Array<{
            id?: string;
            _id?: string;
            pdfId?: string;
            title?: string;
            fileName?: string;
            name?: string;
            asset?: { sizeBytes?: number };
          }>;
        }>;
        pdfs?: Array<{
          id?: string;
          _id?: string;
          pdfId?: string;
          course?: string;
          title?: string;
          fileName?: string;
          name?: string;
          teacherName?: string;
          createdAt?: string;
          updatedAt?: string;
          asset?: { sizeBytes?: number };
        }>;
      };
    };

    if (json.state && json.state !== 200) {
      throw new Error(json.msg || `Upstream state ${json.state}`);
    }

    const folderData = json.data || {};
    const currentPath = Array.isArray(folderData.path) ? folderData.path : pathArray;
    const items: unknown[] = [];

    // 1. Subfolders
    const folders = [...(folderData.folders || [])].sort(
      (a, b) => (a.position ?? 9999) - (b.position ?? 9999)
    );
    for (const folder of folders) {
      if (!folder.name) continue;
      const nextPath = [...currentPath, folder.name];
      items.push({
        id: JSON.stringify(nextPath),
        parent_id: parentId,
        Title: folder.name,
        title: folder.name,
        material_type: 'FOLDER',
        type: 'FOLDER',
        thumbnail: wrapImgProxy(folder.image),
        videos_count: folder.videos ?? 0,
        files_count: folder.pdfs ?? 0
      });
    }

    // 2. Classes / Video Lectures
    for (const cls of folderData.classes || []) {
      const videoId = String(cls.classId || cls._id || cls.courseClassId || '').trim();
      if (!videoId) continue;

      const clsCourseId = String(cls.course || courseId).trim();
      const ytRaw = String(cls.class_link || cls.link || '').trim();
      const isYt = Boolean(cls.isYoutubeRedirect) || /youtube\.com|youtu\.be/i.test(ytRaw);

      const attachedPdfs = (Array.isArray(cls.classPdf) ? cls.classPdf : [])
        .map((p) => {
          const pdfId = String(p.id || p.pdfId || p._id || '').trim();
          if (!pdfId) return null;
          const pdfTitle = String(p.title || p.fileName || p.name || 'Class Notes').trim();
          const pdfLink = `${UPSTREAM_BASE}/play.php?type=pdf&course_id=${encodeURIComponent(clsCourseId)}&class_id=${encodeURIComponent(videoId)}&pdf_id=${encodeURIComponent(pdfId)}`;
          return {
            id: pdfId,
            title: pdfTitle,
            pdf_link: pdfLink,
            sizeBytes: p.asset?.sizeBytes || 0
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const firstPdfUrl = attachedPdfs[0]?.pdf_link || '';
      const clsTitle = String(cls.title || 'Untitled Lecture').trim();

      const meta = {
        title: clsTitle,
        ytUrl: isYt ? ytRaw : '',
        pdfUrl: firstPdfUrl
      };
      classMetaCache.set(`${clsCourseId}_${videoId}`, meta);
      classMetaCache.set(`${courseId}_${videoId}`, meta);

      const isUpcoming =
        cls.streamStatus === 'upcoming' ||
        (cls.hasPlayback === false && !isYt && !ytRaw);

      items.push({
        id: videoId,
        course_id: clsCourseId,
        parent_id: parentId,
        Title: clsTitle,
        title: clsTitle,
        material_type: 'VIDEO',
        type: 'VIDEO',
        thumbnail: wrapImgProxy(cls.image),
        duration: '',
        duration_in_secs: String(cls.duration || 0),
        event_date: cls.startDate || cls.addedAt || cls.classCreatedAt || '',
        teacherName: cls.teacherName || '',
        pdf_link: firstPdfUrl,
        class_pdfs: attachedPdfs,
        live_status: isUpcoming ? 2 : 0
      });
    }

    // 3. Standalone PDFs / Notes
    for (const pdf of folderData.pdfs || []) {
      const pdfId = String(pdf.id || pdf.pdfId || pdf._id || '').trim();
      if (!pdfId) continue;

      const pdfCourseId = String(pdf.course || courseId).trim();
      const pdfTitle = String(pdf.title || pdf.fileName || pdf.name || 'PDF Document').trim();
      const pdfLink = `${UPSTREAM_BASE}/play.php?type=pdf&course_id=${encodeURIComponent(pdfCourseId)}&pdf_id=${encodeURIComponent(pdfId)}`;

      items.push({
        id: pdfId,
        course_id: pdfCourseId,
        parent_id: parentId,
        Title: pdfTitle,
        title: pdfTitle,
        material_type: 'PDF',
        type: 'PDF',
        pdf_link: pdfLink,
        event_date: pdf.createdAt || pdf.updatedAt || '',
        teacherName: pdf.teacherName || '',
        sizeBytes: pdf.asset?.sizeBytes || 0
      });
    }

    const responsePayload = {
      status: 200,
      message: 'Success',
      data: items,
      path: currentPath
    };

    cache.set(cacheKey, { time: Date.now(), data: responsePayload });
    return res.json(responsePayload);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in folder_contents:', error.message);
    res.status(500).json({ status: 500, message: error.message, data: [] });
  }
});

// API: Course Live / Recent Classes & Tests aggregation
app.get('/api/course_extras', async (req: Request, res: Response) => {
  const rawCourseId = (req.query.course_id as string) || (req.query.id as string);
  if (!rawCourseId) {
    return res.status(400).json({ error: 'course_id is required' });
  }

  const courseId = await resolveCourseId(rawCourseId);
  const cacheKey = `extras_${courseId}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < 1000 * 60 * 15) {
    return res.json(cached.data);
  }

  try {
    const fetchFolderJson = async (pathArr: string[]) => {
      const q = new URLSearchParams({
        action: 'folder',
        courseId,
        userId: DEFAULT_USER_ID
      });
      if (pathArr.length > 0) q.set('path', JSON.stringify(pathArr));
      const r = await fetch(`${UPSTREAM_BASE}/api.php?${q.toString()}`, { headers: UPSTREAM_HEADERS });
      if (!r.ok) return null;
      return (await r.json()) as {
        state?: number;
        data?: {
          folders?: Array<{ name?: string }>;
          classes?: Array<Record<string, unknown>>;
        };
      };
    };

    const root = await fetchFolderJson([]);
    const rawClasses: Array<Record<string, unknown>> = [...(root?.data?.classes || [])];

    const topFolders = (root?.data?.folders || []).slice(0, 12);
    const subResults = await Promise.all(
      topFolders.map(async (f) => {
        if (!f.name) return null;
        const sub = await fetchFolderJson([f.name]);
        return { name: f.name, data: sub?.data };
      })
    );

    const nestedTargets: Array<[string, string]> = [];
    for (const sub of subResults) {
      if (!sub?.data) continue;
      if (Array.isArray(sub.data.classes) && sub.data.classes.length > 0) {
        rawClasses.push(...sub.data.classes);
      } else if (Array.isArray(sub.data.folders) && sub.data.folders.length > 0) {
        for (const nf of sub.data.folders.slice(0, 3)) {
          if (nf.name) nestedTargets.push([sub.name, nf.name]);
        }
      }
    }

    if (nestedTargets.length > 0) {
      const nestedResults = await Promise.all(
        nestedTargets.slice(0, 10).map((p) => fetchFolderJson(p))
      );
      for (const nr of nestedResults) {
        if (nr?.data?.classes) {
          rawClasses.push(...nr.data.classes);
        }
      }
    }

    const seenVideoIds = new Set<string>();
    const seenTestIds = new Set<string>();
    const liveItems: Array<Record<string, unknown>> = [];
    const allVideoItems: Array<Record<string, unknown> & { _sortTs: number }> = [];
    const tests: Array<{
      id: string;
      title: string;
      questions: number;
      marks: number;
      durationMins: number;
      classTitle?: string;
      classId?: string;
    }> = [];

    for (const cls of rawClasses) {
      const videoId = String(cls.classId || cls._id || cls.courseClassId || '').trim();
      if (!videoId || seenVideoIds.has(videoId)) continue;
      seenVideoIds.add(videoId);

      const clsCourseId = String(cls.course || courseId).trim();
      const ytRaw = String(cls.class_link || cls.link || '').trim();
      const isYt = Boolean(cls.isYoutubeRedirect) || /youtube\.com|youtu\.be/i.test(ytRaw);
      const clsTitle = String(cls.title || 'Untitled Lecture').trim();

      const rawPdfs = Array.isArray(cls.classPdf) ? (cls.classPdf as Array<Record<string, unknown>>) : [];
      const attachedPdfs = rawPdfs
        .map((p) => {
          const pdfId = String(p.id || p.pdfId || p._id || '').trim();
          if (!pdfId) return null;
          const pdfTitle = String(p.title || p.fileName || p.name || 'Class Notes').trim();
          const pdfLink = `${UPSTREAM_BASE}/play.php?type=pdf&course_id=${encodeURIComponent(clsCourseId)}&class_id=${encodeURIComponent(videoId)}&pdf_id=${encodeURIComponent(pdfId)}`;
          const asset = p.asset as { sizeBytes?: number } | undefined;
          return { id: pdfId, title: pdfTitle, pdf_link: pdfLink, sizeBytes: asset?.sizeBytes || 0 };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const firstPdfUrl = attachedPdfs[0]?.pdf_link || '';
      classMetaCache.set(`${clsCourseId}_${videoId}`, {
        title: clsTitle,
        ytUrl: isYt ? ytRaw : '',
        pdfUrl: firstPdfUrl
      });

      const streamStatus = String(cls.streamStatus || '').toLowerCase();
      const isLiveNow = Boolean(cls.isLive) || streamStatus === 'live';
      const isUpcoming = streamStatus === 'upcoming' || (cls.hasPlayback === false && !isYt && !ytRaw);

      const dateStr = String(cls.startDate || cls.addedAt || cls.classCreatedAt || '');
      const sortTs = dateStr ? new Date(dateStr).getTime() || 0 : 0;

      const normalized = {
        id: videoId,
        course_id: clsCourseId,
        Title: clsTitle,
        title: clsTitle,
        material_type: 'VIDEO',
        type: 'VIDEO',
        thumbnail: wrapImgProxy(String(cls.image || '')),
        duration: '',
        duration_in_secs: String(cls.duration || 0),
        event_date: dateStr,
        teacherName: String(cls.teacherName || ''),
        pdf_link: firstPdfUrl,
        class_pdfs: attachedPdfs,
        live_status: isLiveNow ? 1 : isUpcoming ? 2 : 0,
        _sortTs: sortTs
      };

      if (isLiveNow || isUpcoming) {
        liveItems.push(normalized);
      }
      allVideoItems.push(normalized);

      const rawTests = Array.isArray(cls.classTest) ? (cls.classTest as Array<Record<string, unknown>>) : [];
      for (const t of rawTests) {
        const tid = String(t.id || t._id || '').trim();
        if (!tid || seenTestIds.has(tid)) continue;
        seenTestIds.add(tid);
        tests.push({
          id: tid,
          title: String(t.title || t.name || t.series_name || 'Practice Test').trim(),
          questions: Number(t.totalquestion || t.totalQuestion || 0),
          marks: Number(t.marks || 0),
          durationMins: Number(t.series_time || 0),
          classTitle: clsTitle,
          classId: videoId
        });
      }
    }

    allVideoItems.sort((a, b) => b._sortTs - a._sortTs);
    const recent = allVideoItems.slice(0, 25).map(({ _sortTs: _unused, ...rest }) => rest);

    const payload = { live: liveItems, recent, tests };
    cache.set(cacheKey, { time: Date.now(), data: payload });
    return res.json(payload);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in course_extras:', error.message);
    return res.status(500).json({ live: [], recent: [], tests: [], error: error.message });
  }
});

// API: Video Details & Stream URL resolution
app.get(['/api/video_details', '/get/fetchVideoDetailsById'], async (req: Request, res: Response) => {
  const rawCourseId = req.query.course_id as string;
  const videoId = req.query.video_id as string;

  if (!rawCourseId || !videoId) {
    return res.status(400).json({ error: 'course_id and video_id are required' });
  }

  const courseId = await resolveCourseId(rawCourseId);
  const cacheKey = `video_${courseId}_${videoId}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < VIDEO_CACHE_TTL) {
    return res.json(cached.data);
  }

  const meta = classMetaCache.get(`${courseId}_${videoId}`) || classMetaCache.get(`${rawCourseId}_${videoId}`);

  // If class has a direct YouTube link cached from folder metadata
  if (meta?.ytUrl) {
    const ytId = extractYoutubeId(meta.ytUrl);
    if (ytId) {
      const payload = {
        success: true,
        video_id: videoId,
        course_id: courseId,
        title: meta.title || 'YouTube Class',
        decoded_video_link: ytId,
        decoded_pdf_link: meta.pdfUrl || null
      };
      cache.set(cacheKey, { time: Date.now(), data: payload });
      return res.json(payload);
    }
  }

  try {
    const targetUrl = `${UPSTREAM_BASE}/play.php?course_id=${encodeURIComponent(courseId)}&video_id=${encodeURIComponent(videoId)}`;
    const upstream = await fetch(targetUrl, { headers: UPSTREAM_HEADERS });

    if (!upstream.ok) {
      throw new Error(`Upstream returned ${upstream.status}`);
    }

    const json = (await upstream.json()) as {
      state?: number;
      msg?: string;
      title?: string;
      name?: string;
      url?: string;
      data?: {
        url?: string;
        title?: string;
        name?: string;
        videoUrl?: string;
        hlsUrl?: string;
        playbackUrl?: string;
      };
    };

    if (json.state && json.state !== 200) {
      throw new Error(json.msg || `Video stream unavailable (${json.state})`);
    }

    const streamUrl =
      json.data?.url ||
      json.data?.hlsUrl ||
      json.data?.playbackUrl ||
      json.data?.videoUrl ||
      json.url ||
      '';

    if (!streamUrl) {
      throw new Error('Video stream URL not found');
    }

    const ytId = /youtube\.com|youtu\.be/i.test(streamUrl) ? extractYoutubeId(streamUrl) : '';
    const title = meta?.title || json.data?.title || json.title || json.data?.name || json.name || 'Lecture Video';

    const payload = ytId
      ? {
          success: true,
          video_id: videoId,
          course_id: courseId,
          title,
          decoded_video_link: ytId,
          decoded_pdf_link: meta?.pdfUrl || null
        }
      : {
          success: true,
          video_id: videoId,
          course_id: courseId,
          title,
          decoded_video_link: streamUrl,
          file_link: streamUrl,
          qualities: [{ quality: 'Auto (HLS)', url: streamUrl }],
          decoded_pdf_link: meta?.pdfUrl || null
        };

    cache.set(cacheKey, { time: Date.now(), data: payload });
    return res.json(payload);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in video_details:', error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});

// API: Proxy Thumbnails & Course Images (avoids CDN Referer hotlink 403s)
app.get('/api/img_proxy', async (req: Request, res: Response) => {
  const rawUrl = req.query.url as string;
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return res.status(400).send('Invalid url parameter');
  }

  try {
    const response = await fetch(rawUrl, {
      headers: {
        'User-Agent': UPSTREAM_HEADERS['User-Agent'],
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
      }
    });

    if (!response.ok) {
      return res.status(response.status).send('Image fetch failed');
    }

    const ct = response.headers.get('content-type') || 'image/jpeg';
    if (!ct.startsWith('image/')) {
      return res.status(404).send('Not an image');
    }

    res.setHeader('Content-Type', ct);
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

// API: Proxy PDF / Notes (resolves play.php?type=pdf JSON -> signed CDN PDF binary)
app.get(['/api/pdf_proxy', '/pdf'], async (req: Request, res: Response) => {
  const rawUrl = req.query.url as string;
  if (!rawUrl) {
    return res.status(400).send('Missing url parameter');
  }

  try {
    let targetPdfUrl = rawUrl;
    let fileName = 'l2r_study_notes.pdf';

    // If URL is a Vidyagram play.php?type=pdf resolver, resolve the signed CDN PDF URL first
    if (rawUrl.includes('play.php') && rawUrl.includes('type=pdf')) {
      const resolveRes = await fetch(rawUrl, { headers: UPSTREAM_HEADERS });
      if (!resolveRes.ok) {
        return res.status(resolveRes.status).send(`Failed to resolve PDF: ${resolveRes.statusText}`);
      }
      const resolveJson = (await resolveRes.json()) as {
        state?: number;
        msg?: string;
        url?: string;
        fileName?: string;
        data?: { url?: string; fileName?: string };
      };
      const resolved = resolveJson.data?.url || resolveJson.url || '';
      if (!resolved) {
        return res.status(404).send(resolveJson.msg || 'PDF link not available');
      }
      targetPdfUrl = resolved;
      fileName = resolveJson.data?.fileName || resolveJson.fileName || fileName;
    }

    const response = await fetch(targetPdfUrl, {
      headers: {
        'User-Agent': UPSTREAM_HEADERS['User-Agent'],
        'Referer': `${UPSTREAM_BASE}/`
      }
    });

    if (!response.ok) {
      return res.status(response.status).send(`Failed to fetch PDF: ${response.statusText}`);
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${fileName.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    res.end(buffer);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in pdf proxy:', error.message);
    res.status(500).send(`Error fetching PDF: ${error.message}`);
  }
});

// API: Video & Segment Proxy (supports HLS playlists + binary .ts/.m4s segments via hlsproxy.php)
app.get(['/video', '/api/video_proxy'], async (req: Request, res: Response) => {
  const rawUrl = req.query.url as string;
  if (!rawUrl) {
    return res.status(400).send('Missing url parameter');
  }

  try {
    const clientHeaders: Record<string, string> = {
      'User-Agent': (req.headers['user-agent'] as string) || UPSTREAM_HEADERS['User-Agent'],
      'Referer': `${UPSTREAM_BASE}/`
    };
    if (req.headers.range) {
      clientHeaders.Range = req.headers.range as string;
    }

    const upstreamProxyUrl = rawUrl.startsWith(`${UPSTREAM_BASE}/hlsproxy.php`)
      ? rawUrl
      : `${UPSTREAM_BASE}/hlsproxy.php?url=${encodeURIComponent(rawUrl)}`;

    let response = await fetch(upstreamProxyUrl, { headers: clientHeaders });

    // Fallback: direct fetch if hlsproxy returned error
    if (!response.ok && upstreamProxyUrl !== rawUrl) {
      response = await fetch(rawUrl, { headers: clientHeaders });
    }

    if (!response.ok) {
      return res.status(response.status).send('Video stream error');
    }

    const ct = response.headers.get('content-type') || '';
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Range');

    // M3U8 Playlist -> rewrite upstream hlsproxy.php links to local /video?url=
    const isPlaylist = ct.includes('mpegurl') || rawUrl.includes('.m3u8');
    if (isPlaylist) {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      let bodyText = await response.text();
      bodyText = bodyText
        .replace(/https?:\/\/vidyagram\.studybeepro\.site\/hlsproxy\.php\?/gi, '/video?')
        .replace(/\/hlsproxy\.php\?/gi, '/video?');
      return res.send(bodyText);
    }

    // Binary .ts / .m4s / .mp4 segment
    res.setHeader('Content-Type', ct || 'video/mp2t');
    if (response.headers.get('content-range')) {
      res.setHeader('Content-Range', response.headers.get('content-range')!);
      res.status(206);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    res.setHeader('Content-Length', buffer.length.toString());
    return res.end(buffer);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in video proxy:', error.message);
    res.status(500).send('Stream proxy failure');
  }
});

// API: MPD DASH stream proxy
app.get('/mpd', async (req: Request, res: Response) => {
  const rawUrl = req.query.url as string;
  if (!rawUrl) return res.status(400).send('Missing url');

  try {
    const upstreamUrl = `${UPSTREAM_BASE}/mpd?url=${encodeURIComponent(rawUrl)}`;
    const response = await fetch(upstreamUrl, { headers: UPSTREAM_HEADERS });

    if (!response.ok) return res.status(response.status).send('MPD error');

    const ct = response.headers.get('content-type') || 'application/dash+xml';
    res.setHeader('Content-Type', ct);
    res.setHeader('Access-Control-Allow-Origin', '*');
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err: unknown) {
    const error = err as Error;
    console.error('Error in mpd proxy:', error.message);
    res.status(500).send('MPD failure');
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
    console.log(`L2R STUDY server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
