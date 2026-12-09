import { createClient } from '@/lib/supabase/server';
import { isUserPlatformAdmin } from '@/lib/auth/platform-admin';
import { loadPinnedArtStorage } from '@/lib/hockey-life-times/approved-art-storage';
import { parseCatalog } from '@/lib/hockey-life-times/approved-art-catalog';
import { validatePngContent } from '@/lib/hockey-life-times/approved-art-png';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 40;

const builder = 'https://www.beerleaguehockey.ca';
const project = 'https://ntplczcmhvfkijjxavdl.supabase.co';
const verified = { verified: true, legacy: 4, team: 4, curated: 3 } as const;
const reply = (status: number) => Response.json(status === 200 ? verified : { verified: false }, {
  status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' },
});
let checking = false; // Per warm worker, never a shared result or response cache.

/** An ordinary HTML form without named controls may arrive as a zero-length stream. */
async function emptyForm(request: Request) {
  const length = request.headers.get('content-length');
  if ((length !== null && length !== '0') || request.headers.has('transfer-encoding') ||
      !/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')) return false;
  if (!request.body) return true;
  const reader = request.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const first = await reader.read();
        if (first.done) return true;
        return first.value.byteLength === 0 && (await reader.read()).done === true;
      })(),
      new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 1000); }),
    ]);
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** No request-controlled identity, catalog selector, storage authority or generation action. */
export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    if (process.env.VERCEL_ENV !== 'production' || request.method !== 'POST' || url.origin !== builder ||
        request.headers.get('origin') !== builder || url.search || !await emptyForm(request)) return reply(403);
    // Bind auth and storage to the same production project before either creates a client.
    if (process.env.NEXT_PUBLIC_SUPABASE_URL !== project) return reply(503);
    const client = await createClient();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user || !await isUserPlatformAdmin(user.id)) return reply(403);
    if (checking) return reply(429);
    checking = true;
    try {
      const { catalog, images } = await loadPinnedArtStorage({
        projectUrl: project, serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        pin: process.env.HLT_APPROVED_ART_CATALOG_SHA256,
      }, parseCatalog, validatePngContent);
      images.clear();
      return reply(catalog.assets.length === verified.legacy && catalog.teamAssets.length === verified.team &&
        catalog.curatedStars.length === verified.curated ? 200 : 503);
    } finally { checking = false; }
  } catch { return reply(503); }
}
