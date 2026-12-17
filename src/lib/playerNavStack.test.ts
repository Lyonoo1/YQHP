import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearTopPlayerNavFocus,
  popPlayerNav,
  prunePlayerNav,
  pushPlayerNav,
  resolvePlayerBackLabel,
  type PlayerNavEntry,
} from './playerNavStack';

test('playerNavStack: push and pop follow strict LIFO order across A -> B -> C mentions', () => {
  let stack: PlayerNavEntry[] = [];
  stack = pushPlayerNav(stack, { playerId: 'pA' });
  stack = pushPlayerNav(stack, { playerId: 'pB' });
  stack = pushPlayerNav(stack, { playerId: 'pC' });

  assert.deepEqual(
    stack.map((e) => e.playerId),
    ['pA', 'pB', 'pC'],
  );
  assert.equal(
    resolvePlayerBackLabel(stack, {
      highlightPostOpen: false,
      notificationsOpen: false,
      summaryDigestOpen: false,
    }),
    '返回上一位球友',
  );

  // Back from C -> returns to B (not rating feed)
  const r1 = popPlayerNav(stack);
  assert.equal(r1.popped?.playerId, 'pC');
  assert.deepEqual(
    r1.nextStack.map((e) => e.playerId),
    ['pA', 'pB'],
  );

  // Back from B -> returns to A
  const r2 = popPlayerNav(r1.nextStack);
  assert.equal(r2.popped?.playerId, 'pB');
  assert.deepEqual(
    r2.nextStack.map((e) => e.playerId),
    ['pA'],
  );

  // Back from A -> closes sheet back to origin page
  const r3 = popPlayerNav(r2.nextStack);
  assert.equal(r3.popped?.playerId, 'pA');
  assert.deepEqual(r3.nextStack, []);
});

test('playerNavStack: pushing same player as top updates focus without duplicating stack frame', () => {
  let stack: PlayerNavEntry[] = [{ playerId: 'pA', focusTarget: null }];
  stack = pushPlayerNav(stack, {
    playerId: 'pA',
    focusTarget: { commentId: 'c1', seq: 1 },
  });
  assert.equal(stack.length, 1);
  assert.equal(stack[0].focusTarget?.commentId, 'c1');

  const cleared = clearTopPlayerNavFocus(stack);
  assert.equal(cleared[0].focusTarget, null);
});

test('playerNavStack: preserves returnToActivityUserId and resolves accurate back label', () => {
  let stack: PlayerNavEntry[] = [{ playerId: 'pA' }];
  stack = pushPlayerNav(stack, {
    playerId: 'pB',
    returnToActivityUserId: 'uActivity',
  });

  assert.equal(
    resolvePlayerBackLabel(stack, {
      highlightPostOpen: false,
      notificationsOpen: false,
      summaryDigestOpen: false,
    }),
    '返回个人动态',
  );

  const { nextStack, popped } = popPlayerNav(stack);
  assert.equal(popped?.returnToActivityUserId, 'uActivity');
  assert.deepEqual(
    nextStack.map((e) => e.playerId),
    ['pA'],
  );
});

test('playerNavStack: prunePlayerNav removes deleted players and deduplicates adjacent frames', () => {
  const stack: PlayerNavEntry[] = [
    { playerId: 'pA' },
    { playerId: 'pDeleted' },
    { playerId: 'pA' },
    { playerId: 'pB' },
  ];
  const pruned = prunePlayerNav(stack, new Set(['pA', 'pB']));
  assert.deepEqual(
    pruned.map((e) => e.playerId),
    ['pA', 'pB'],
  );
});
