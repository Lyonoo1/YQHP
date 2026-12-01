import test from 'node:test';
import assert from 'node:assert/strict';
import { countCodePoints, sliceByCodePoints, stepSmoothDrain } from './smoothStream';

test('stepSmoothDrain reveals characters steadily at 60fps and accumulates carry', () => {
  let pending = 10;
  let carry = 0;
  const reveals: number[] = [];

  for (let frame = 0; frame < 30 && pending > 0; frame += 1) {
    const step = stepSmoothDrain({
      pendingCodePoints: pending,
      dtMs: 16.67,
      carry,
      streamFinished: false,
    });
    reveals.push(step.take);
    pending -= step.take;
    carry = step.nextCarry;
  }

  assert.equal(pending, 0, 'all queued characters should drain cleanly');
  assert.ok(reveals.length > 5, '10 chars should glide across multiple frames rather than popping in 1');
  assert.ok(Math.max(...reveals) <= 2, 'small queue should reveal smoothly without sudden spikes');
});

test('stepSmoothDrain accelerates smoothly for large bursts and finishes briskly once stream ends', () => {
  const burstLive = stepSmoothDrain({
    pendingCodePoints: 120,
    dtMs: 16.67,
    carry: 0,
    streamFinished: false,
  });
  const burstDone = stepSmoothDrain({
    pendingCodePoints: 120,
    dtMs: 16.67,
    carry: 0,
    streamFinished: true,
  });

  assert.ok(burstLive.take >= 3 && burstLive.take <= 7, 'large burst accelerates smoothly');
  assert.ok(burstDone.take >= burstLive.take, 'finished stream drains at least as fast as live');

  const empty = stepSmoothDrain({
    pendingCodePoints: 0,
    dtMs: 16.67,
    carry: 0.7,
    streamFinished: true,
  });
  assert.deepEqual(empty, { take: 0, nextCarry: 0 });
});

test('sliceByCodePoints and countCodePoints preserve emoji surrogate pairs', () => {
  const text = '🏀园区🔥神射手';
  assert.equal(countCodePoints(text), 7);

  const first = sliceByCodePoints(text, 1);
  assert.equal(first.head, '🏀');
  assert.equal(first.rest, '园区🔥神射手');

  const four = sliceByCodePoints(text, 4);
  assert.equal(four.head, '🏀园区🔥');
  assert.equal(four.rest, '神射手');

  const overflow = sliceByCodePoints(text, 50);
  assert.equal(overflow.head, text);
  assert.equal(overflow.rest, '');
});
