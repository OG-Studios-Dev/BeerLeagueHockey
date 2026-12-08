// Node-only transport. It reads no configuration, writes no objects and selects no artwork.
import { createHash } from 'node:crypto';

type ArtRow = { outputSha256: string; outputBytes: number };
type Catalog<R> = { assets: readonly R[]; teamAssets: readonly R[]; curatedStars: readonly R[] };
type Configuration = { projectUrl: string | undefined; serviceKey: string | undefined; pin: string | undefined };

const bucket = 'newspaper-media-private';
const prefix = 'reviewed-art/v1/';
const MiB = 1024 * 1024;
const timeBudget = 25_000;
const invalid = (): never => { throw Error('Approved artwork catalog unavailable or untrusted.'); };
function check(v: unknown): asserts v { if (!v) invalid(); }
const digest = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const validHash = (s: unknown): s is string => typeof s === 'string' && s.length === 64 && /^[a-f0-9]+$/.test(s);

/** Server-owned config and validators only. No URL, key or object locator from an action argument. */
export async function loadPinnedArtStorage<R extends ArtRow, C extends Catalog<R>>(
  config: Configuration, parse: (raw: Buffer) => C, validateImage: (b: Buffer, r: R) => void,
  transport: typeof fetch = fetch, cancel?: AbortSignal,
): Promise<{ catalog: C; images: Map<string, Buffer> }> {
  try {
    const { projectUrl, serviceKey, pin } = config;
    check(typeof projectUrl === 'string' && /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(projectUrl) && new URL(projectUrl).origin === projectUrl);
    check(typeof serviceKey === 'string' && serviceKey.length > 0 && !/\s/.test(serviceKey) && validHash(pin));
    const base = projectUrl + '/storage/v1/';
    const headers: Record<string, string> = {};
    headers['apikey'] = serviceKey;
    headers['Authorization'] = 'Bearer ' + serviceKey;
    const timeout = AbortSignal.timeout(timeBudget);
    const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout;
    const deadline = Date.now() + timeBudget;
    const ready = () => check(Date.now() < deadline && !signal.aborted);

    async function bytes(path: string, mime: string, max: number, expected?: number) {
      ready();
      const response = await transport(base + path, {
        method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit', signal,
        headers: { ...headers, Accept: mime, 'Accept-Encoding': 'identity' },
      });
      const body = response.body;
      check(body);
      const reader = body.getReader();
      let finished = false;
      const stop = () => { void reader.cancel().catch(() => {}); };
      signal.addEventListener('abort', stop, { once: true });
      try {
        ready();
        check(response.status === 200 && !response.redirected && response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === mime);
        const encoding = response.headers.get('content-encoding');
        check(!encoding || encoding === 'identity');
        const length = response.headers.get('content-length');
        if (length !== null) check(/^[1-9][0-9]{0,8}$/.test(length) && Number(length) <= max && (expected === undefined || Number(length) === expected));
        const buffer = Buffer.alloc(expected ?? (length === null ? max : Number(length)));
        let pos = 0;
        for (let n = 0; ; n++) {
          ready(); check(n <= 65536);
          const { value, done } = await reader.read(); ready();
          if (done) break;
          check(value?.byteLength && pos + value.byteLength <= buffer.length);
          buffer.set(value, pos); pos += value.byteLength;
        }
        check(pos > 0 && (expected === undefined || pos === expected) && (length === null || pos === Number(length)));
        finished = true;
        return buffer.subarray(0, pos);
      } finally {
        signal.removeEventListener('abort', stop);
        if (!finished) stop();
        reader.releaseLock();
      }
    }
    async function privateBucket() {
      const m: unknown = JSON.parse((await bytes('bucket/' + bucket, 'application/json', 32 * 1024)).toString('utf8'));
      check(m && typeof m === 'object' && 'id' in m && m.id === bucket && 'public' in m && m.public === false);
    }

    await privateBucket();
    // Same authenticated object route as storage-js download; never use /public/ or /sign/.
    const root = 'object/' + bucket + '/' + prefix;
    const raw = await bytes(root + pin + '.json', 'application/json', MiB);
    check(digest(raw) === pin);
    const catalog = parse(raw);
    const rows = [...catalog.assets, ...catalog.teamAssets, ...catalog.curatedStars];
    check(rows.length <= 256);
    const seen = new Set<string>();
    let total = 0;
    for (const r of rows) {
      check(validHash(r.outputSha256) && !seen.has(r.outputSha256) && Number.isSafeInteger(r.outputBytes) && r.outputBytes > 0 && r.outputBytes <= 16 * MiB);
      seen.add(r.outputSha256); total += r.outputBytes; check(total <= 64 * MiB);
    }
    const images = new Map<string, Buffer>();
    for (const row of rows) {
      const b = await bytes(root + row.outputSha256 + '.png', 'image/png', row.outputBytes, row.outputBytes);
      check(digest(b) === row.outputSha256); validateImage(b, row); images.set(row.outputSha256, b);
    }
    await privateBucket(); ready();
    return { catalog, images };
  } catch { return invalid(); } // Do not propagate upstream messages, metadata or private locators.
}
