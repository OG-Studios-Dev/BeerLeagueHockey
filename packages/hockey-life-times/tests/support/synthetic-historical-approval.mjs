import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const testProject = 'q'.repeat(20);
export const hash = b => createHash('sha256').update(b).digest('hex');
export const fixture = () => ({ version: 1,
  issuer: { mediaHost: `${testProject}.supabase.co`, provenance: 'trusted-reviewed-import-v1' },
  derivatives: Array.from({ length: 4 }, (_, i) => ({ originalSha256: hash(`source ${i}`), jpegSha256: hash(`jpeg ${i}`), pixelSha256: hash(`pixels ${i}`) })),
  requiredBinding: { playerId: '12345678-1234-4567-8123-123456789abc', fieldPrefix: 'hot.' },
});

// Synchronous scoped fixture for parsers. Cannot configure a production stage.
export function withTestApproval(check) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'approval-fixture-')));
  const file = path.join(dir, 'catalog'), bytes = JSON.stringify(fixture());
  const saved = [process.env.HLT_IMPORT_CATALOG_FILE, process.env.HLT_IMPORT_CATALOG_SHA256];
  try {
    writeFileSync(file, bytes, { mode: 0o600 });
    process.env.HLT_IMPORT_CATALOG_FILE = file;
    process.env.HLT_IMPORT_CATALOG_SHA256 = hash(bytes);
    return check();
  } finally {
    ['HLT_IMPORT_CATALOG_FILE','HLT_IMPORT_CATALOG_SHA256'].forEach((k, i) => {
      if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i];
    });
    rmSync(dir, { recursive: true, force: true });
  }
}
