import test from 'node:test';
import assert from 'node:assert/strict';
import {
  derivePlayerStyleTitle,
  getHotCommentTagBank,
  getUnratedCardPrompt,
  sampleHotCommentTags,
} from './hotCommentTags';

test('hot comment tag bank contains at least 1000 unique tags and rich unrated prompts', () => {
  const bank = getHotCommentTagBank();
  assert.ok(bank.all.length >= 1000, `Expected >= 1000 tags, got ${bank.all.length}`);
  const unique = new Set(bank.all);
  assert.equal(unique.size, bank.all.length, 'All hot comment tags must be unique');
  assert.ok(bank.praise.length >= 250);
  assert.ok(bank.roast.length >= 150);
  assert.ok(bank.neutral.length >= 150);
  assert.ok(bank.unratedPrompts.length >= 50);
});

test('sampleHotCommentTags returns unique tags and respects score-based mood bias and exclusions', () => {
  const bank = getHotCommentTagBank();
  const praiseSet = new Set(bank.praise);
  const roastSet = new Set(bank.roast);

  const highTags = sampleHotCommentTags({ count: 8, stars: 5 });
  assert.equal(highTags.length, 8);
  assert.equal(new Set(highTags).size, 8);
  const highPraiseHits = highTags.filter((t) => praiseSet.has(t)).length;
  assert.ok(highPraiseHits >= 5, `Expected >=5 praise tags for 5 stars, got ${highPraiseHits}`);

  const lowTags = sampleHotCommentTags({ count: 8, stars: 1 });
  assert.equal(lowTags.length, 8);
  assert.equal(new Set(lowTags).size, 8);
  const lowRoastHits = lowTags.filter((t) => roastSet.has(t)).length;
  assert.ok(lowRoastHits >= 5, `Expected >=5 roast tags for 1 star, got ${lowRoastHits}`);

  const nextBatch = sampleHotCommentTags({ count: 8, stars: 5, exclude: highTags });
  assert.equal(nextBatch.length, 8);
  for (const tag of nextBatch) {
    assert.equal(highTags.includes(tag), false, `Expected fresh batch to avoid previous tag "${tag}"`);
  }
});

test('getUnratedCardPrompt returns varied deterministic prompts per player and salt', () => {
  const prompts = new Set<string>();
  for (let i = 0; i < 18; i++) {
    prompts.add(getUnratedCardPrompt(`player_${i}`, '2026-12-03'));
  }
  assert.ok(prompts.size >= 8, 'Expected diverse unrated prompts across players');
});

test('derivePlayerStyleTitle mirrors Hupu selective badge logic (not every player gets one)', () => {
  // Unrated or single-rating players get no title
  assert.equal(
    derivePlayerStyleTitle({
      id: 'p1',
      averageScore: null,
      ratingCount: 0,
      commentCount: 0,
      heatScore: 0,
      topComment: null,
    }),
    null,
  );
  assert.equal(
    derivePlayerStyleTitle({
      id: 'p2',
      averageScore: 9.8,
      ratingCount: 1,
      commentCount: 0,
      heatScore: 100,
      topComment: null,
    }),
    null,
  );

  // Middling 6.7 score without standout keywords or high comment count -> NO title (like Julius Randle in Hupu)
  assert.equal(
    derivePlayerStyleTitle({
      id: 'p3',
      averageScore: 6.7,
      ratingCount: 5,
      commentCount: 2,
      heatScore: 150,
      topComment: { id: 'c1', authorNickname: '老李', content: '今天正常发挥吧', likeCount: 1 },
    }),
    null,
  );

  // Elite 9.6 score -> gets elite title
  const elite = derivePlayerStyleTitle({
    id: 'p4',
    averageScore: 9.6,
    ratingCount: 4,
    commentCount: 3,
    heatScore: 220,
    topComment: { id: 'c2', authorNickname: '老李', content: '三分太神准了', likeCount: 5 },
  });
  assert.ok(elite);
  assert.equal(elite.tone, 'elite');
  assert.ok(['神射手', '园区库里', '外线炮台'].includes(elite.label));

  // Low 4.2 score -> gets roast title
  const roast = derivePlayerStyleTitle({
    id: 'p5',
    averageScore: 4.2,
    ratingCount: 3,
    commentCount: 2,
    heatScore: 80,
    topComment: null,
  });
  assert.ok(roast);
  assert.equal(roast.tone, 'roast');
});
