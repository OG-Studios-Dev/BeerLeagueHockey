import assert from 'node:assert/strict';

import { chmodSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadHistoricalApproval } from '../scripts/historical-approval.mjs';

import { fixture, hash } from './support/synthetic-historical-approval.mjs';

test('operator pin controls immutable exact derivative, issuer, and subject/field decisions', () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'contract-')));
  const file = path.join(dir, 'catalog');
  const original = [process.env.HLT_IMPORT_CATALOG_FILE, process.env.HLT_IMPORT_CATALOG_SHA256];
  const set = (raw, pin = hash(raw)) => {
    writeFileSync(file, raw, { mode: 0o600 });
    process.env.HLT_IMPORT_CATALOG_FILE = file;
    process.env.HLT_IMPORT_CATALOG_SHA256 = pin;
  };
  const blocked = () => assert.throws(loadHistoricalApproval, { code: 'HISTORICAL_APPROVAL_UNAVAILABLE' });
  try {
    const v = fixture(), body = JSON.stringify(v);
    set(body);
    const verified = loadHistoricalApproval();
    assert.equal(verified.mediaHost, v.issuer.mediaHost);
    assert.equal(verified.provenance, v.issuer.provenance);
    for (const {originalSha256, ...rest} of v.derivatives) assert.deepEqual(verified.derivativeFor(originalSha256), rest);
    assert.equal(verified.derivativeFor(hash('other')), undefined);
    const id = v.requiredBinding.playerId;
    assert.equal(verified.hasRequiredBinding([{playerId:id, field:'hot.1.imageUrl'}]), true);
    assert.equal(verified.hasRequiredBinding([{playerId:id, field:'cold.1.imageUrl'},{playerId:'unrelated', field:'hot.0.imageUrl'}]), false);
    set(body + ' ', hash(body)); blocked();
    set(body); delete process.env.HLT_IMPORT_CATALOG_SHA256; blocked();
    delete process.env.HLT_IMPORT_CATALOG_FILE; blocked();
    for (const mutate of [v => {v.version = 2;}, v => {v.extra = true;}, v => {v.derivatives.pop();},
      v => {v.derivatives[1] = v.derivatives[0];}, v => {v.derivatives[0].jpegSha256 = 'x';},
      v => {v.requiredBinding.playerId = 'unscoped';}, v => {v.requiredBinding.fieldPrefix = '';},
      v => {v.issuer.mediaHost = 'external.invalid';}, v => {v.issuer.provenance = 'unspecified';}]) {
      const changed = fixture(); mutate(changed); set(JSON.stringify(changed)); blocked();
    }
    set('{'); blocked(); set(' '.repeat(8193)); blocked(); set(body); chmodSync(file, 0o644); blocked();
    chmodSync(file, 0o600); symlinkSync(file, path.join(dir, 'link')); process.env.HLT_IMPORT_CATALOG_FILE = path.join(dir, 'link'); blocked();
    process.env.HLT_IMPORT_CATALOG_FILE = 'relative'; blocked();
    process.env.HLT_IMPORT_CATALOG_FILE = path.join(dir,'absent'); blocked();
    assert.deepEqual(verified.derivativeFor(v.derivatives[0].originalSha256).jpegSha256, v.derivatives[0].jpegSha256);
  } finally {
    ['HLT_IMPORT_CATALOG_FILE', 'HLT_IMPORT_CATALOG_SHA256'].forEach((key, i) => {
      if (original[i] === undefined) delete process.env[key]; else process.env[key] = original[i];
    });
    rmSync(dir, { recursive: true, force: true });
  }
});
