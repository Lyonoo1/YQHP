import test from 'node:test';
import assert from 'node:assert/strict';
import { isPngBuffer, TempPosterStore } from './tempPosterStore';

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

test('isPngBuffer validates PNG signature bytes', () => {
  assert.equal(isPngBuffer(VALID_PNG), true);
  assert.equal(isPngBuffer(Buffer.from('not-a-png')), false);
  assert.equal(isPngBuffer(Buffer.alloc(4)), false);
});

test('TempPosterStore stores, retrieves, expires, and evicts oldest posters', () => {
  const store = new TempPosterStore({
    maxEntries: 2,
    maxBytesPerPoster: 1024,
    ttlMs: 5000,
  });

  const first = store.save(VALID_PNG, 1000);
  assert.match(first.id, /^[a-f0-9]{32}$/);
  assert.deepEqual(store.get(first.id, 1500), VALID_PNG);

  // Reject invalid IDs
  assert.equal(store.get('../etc/passwd', 1500), null);
  assert.equal(store.get('short', 1500), null);

  // Evict oldest when exceeding maxEntries
  const second = store.save(VALID_PNG, 2000);
  const third = store.save(VALID_PNG, 3000);
  assert.equal(store.size(), 2);
  assert.equal(store.get(first.id, 3500), null);
  assert.deepEqual(store.get(second.id, 3500), VALID_PNG);
  assert.deepEqual(store.get(third.id, 3500), VALID_PNG);

  // Expire after TTL
  assert.equal(store.get(second.id, 7000), null);
  assert.deepEqual(store.get(third.id, 7000), VALID_PNG);
  assert.equal(store.get(third.id, 8000), null);
});

test('TempPosterStore rejects empty, non-PNG, and oversized buffers', () => {
  const store = new TempPosterStore({ maxBytesPerPoster: 32 });
  assert.throws(() => store.save(Buffer.alloc(0)), /不能为空/);
  assert.throws(() => store.save(Buffer.from('hello world')), /仅支持 PNG/);
  assert.throws(() => store.save(VALID_PNG), /超出限制/);
});
