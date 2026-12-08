import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const checkout = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));

const digest = /^[0-9a-f]{64}$/;
const subject = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const keys = (v, ...ks) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === ks.length && ks.every(k => Object.hasOwn(v, k));
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
function refuse() {
  throw Object.assign(new Error('HISTORICAL_APPROVAL_UNAVAILABLE'), { code: 'HISTORICAL_APPROVAL_UNAVAILABLE' });
}

// This is an operator trust boundary, not an issue attachment. The pin must
// come from protected deployment configuration independent of all issue inputs.
// No CLI override, inferred approval, checkout lookup, URL or default catalog.
export function loadHistoricalApproval() {
  const file = process.env.HLT_IMPORT_CATALOG_FILE;
  const pin = process.env.HLT_IMPORT_CATALOG_SHA256;
  let fd;
  try {
    if (!matches(digest, pin) || !file || !path.isAbsolute(file) || realpathSync(file) !== file) refuse();
    const relative = path.relative(checkout, file);
    if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) refuse();
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0 || stat.size < 1 || stat.size > 8192) refuse();
    const bytes = Buffer.alloc(stat.size + 1);
    let got = 0, n;
    while (got < bytes.length && (n = readSync(fd, bytes, got, bytes.length - got, got)) > 0) got += n;
    if (got !== stat.size) refuse();
    const raw = bytes.subarray(0, got);
    if (createHash('sha256').update(raw).digest('hex') !== pin) refuse();
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
    if (!keys(value, 'version', 'issuer', 'derivatives', 'requiredBinding') || value.version !== 1
      || !keys(value.issuer, 'mediaHost', 'provenance') || !matches(/^[a-z0-9]{20}\.supabase\.co$/, value.issuer.mediaHost)
      || value.issuer.provenance !== 'trusted-reviewed-import-v1'
      || !keys(value.requiredBinding, 'playerId', 'fieldPrefix') || !matches(subject, value.requiredBinding.playerId)
      || value.requiredBinding.fieldPrefix !== 'hot.' || !Array.isArray(value.derivatives) || value.derivatives.length !== 4) refuse();
    const table = new Map(), seen = new Set();
    for (const row of value.derivatives) {
      if (!keys(row, 'originalSha256', 'jpegSha256', 'pixelSha256')) refuse();
      for (const h of Object.values(row)) {
        if (!matches(digest, h) || seen.has(h)) refuse();
        seen.add(h);
      }
      table.set(row.originalSha256, Object.freeze({ jpegSha256: row.jpegSha256, pixelSha256: row.pixelSha256 }));
    }
    const { playerId, fieldPrefix } = value.requiredBinding;
    return Object.freeze({
      ...value.issuer,
      derivativeFor: originalSha256 => table.get(originalSha256),
      hasRequiredBinding: bindings => bindings.some(b => b.playerId === playerId && b.field.startsWith(fieldPrefix)),
    });
  } catch { refuse(); }
  finally { if (fd !== undefined) closeSync(fd); }
}
