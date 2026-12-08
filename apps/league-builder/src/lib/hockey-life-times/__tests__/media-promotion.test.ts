import { createHash } from 'node:crypto';
import {
  NEWSPAPER_MEDIA_HOST,
  NEWSPAPER_PRIVATE_MEDIA_BUCKET,
  NEWSPAPER_PUBLIC_MEDIA_BUCKET,
  promoteApprovedMedia,
  type MediaStorageAdapter,
  type NewspaperGeneratedMediaAsset,
} from '../media';

// This boundary verifies stored bytes, not the image decoder. No photos are needed.
function fixture(marker: number) {
  const bytes = new Uint8Array(64).fill(marker);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const publicPath = `approved/v1/${digest}.png`;
  const asset: NewspaperGeneratedMediaAsset = {
    playerId: `00000000-0000-4000-8000-${String(marker).padStart(12, '0')}`,
    outputSha256: digest,
    outputBytes: bytes.length,
    outputMime: 'image/png',
    sourcePhotoSha256: '0'.repeat(64),
    model: 'gpt-image-2',
    promptVersion: 'hockey-life-editorial-caricature-v1',
    privatePath: `outputs/v1/${digest}.png`,
    publicPath,
    publicUrl: `https://${NEWSPAPER_MEDIA_HOST}/storage/v1/object/public/${NEWSPAPER_PUBLIC_MEDIA_BUCKET}/${publicPath}`,
  };
  return { asset, blob: new Blob([bytes], { type: 'image/png' }) };
}

function batch(size = 2) {
  const items = Array.from({ length: size }, (_, i) => fixture(i + 1));
  const sources = new Map(items.map(({ asset, blob }) => [asset.privatePath, blob]));
  const destinations = new Map<string, Blob>();
  const calls: string[] = [];
  const storage: MediaStorageAdapter = {
    async download(bucket, path) {
      calls.push(`read ${bucket}/${path}`);
      const data = (bucket === NEWSPAPER_PRIVATE_MEDIA_BUCKET ? sources : destinations).get(path);
      return { data: data ?? null, error: data ? null : 'not found' };
    },
    async uploadCreateOnly(bucket, path, data) {
      calls.push(`create ${bucket}/${path}`);
      if (destinations.has(path)) return { error: { status: 409 } };
      destinations.set(path, data);
      return { error: null };
    },
    async createSignedUrl() { throw new Error('Publishing must not sign a preview URL.'); },
  };
  const manifest = { schemaVersion: 1 as const, assets: items.map(({ asset }) => asset) };
  return { items, sources, destinations, calls, storage, manifest };
}

it('does not expose earlier artwork when the last private source has the wrong digest', async () => {
  const { items, sources, destinations, calls, storage, manifest } = batch();
  // Same MIME and size: the second source must fail the actual hash check.
  sources.set(items[1].asset.privatePath, items[0].blob);
  await expect(promoteApprovedMedia(manifest, storage)).rejects.toThrow(/private.*hash/i);
  expect(calls).toEqual(items.map(({ asset }) => `read ${NEWSPAPER_PRIVATE_MEDIA_BUCKET}/${asset.privatePath}`));
  expect(destinations.size).toBe(0);
});

it('makes no public storage calls when the last private object is missing', async () => {
  const { items, sources, calls, storage, manifest } = batch();
  sources.delete(items[1].asset.privatePath);
  await expect(promoteApprovedMedia(manifest, storage)).rejects.toThrow(/private artwork could not be read/i);
  expect(calls).toEqual(items.map(({ asset }) => `read ${NEWSPAPER_PRIVATE_MEDIA_BUCKET}/${asset.privatePath}`));
});

it('preflights each source once, then promotes and verifies all four assets including an existing one', async () => {
  const { items, destinations, calls, storage, manifest } = batch(4);
  destinations.set(items[1].asset.publicPath, items[1].blob);
  await promoteApprovedMedia(manifest, storage);
  expect(calls).toEqual([
    ...items.map(({ asset }) => `read ${NEWSPAPER_PRIVATE_MEDIA_BUCKET}/${asset.privatePath}`),
    ...items.flatMap(({ asset }) => [
      `create ${NEWSPAPER_PUBLIC_MEDIA_BUCKET}/${asset.publicPath}`,
      `read ${NEWSPAPER_PUBLIC_MEDIA_BUCKET}/${asset.publicPath}`,
    ]),
  ]);
  for (const { asset } of items) {
    const body = destinations.get(asset.publicPath)!;
    expect(body.type).toBe(asset.outputMime);
    expect(createHash('sha256').update(new Uint8Array(await body.arrayBuffer())).digest('hex')).toBe(asset.outputSha256);
  }
});
