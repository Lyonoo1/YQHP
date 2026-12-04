import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ParkHupuStore } from './store';
import { RegisterRateLimiter } from './session';

function createTempStore(): { store: ParkHupuStore; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-auth-test-'));
  const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('ParkHupuStore no longer exposes passwordless quickLogin and enforces account + password login', () => {
  const { store, cleanup } = createTempStore();
  try {
    assert.equal('quickLogin' in store, false);

    // Register a player with personal password
    const reg = store.register({
      nickname: '园区库里',
      account: 'curry30',
      password: 'my-secret-password',
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;
    assert.equal(reg.user.account, 'CURRY30');

    // Empty or wrong password rejected
    assert.equal(store.login('CURRY30', '').ok, false);
    assert.equal(store.login('CURRY30', 'wrong-pass').ok, false);
    assert.equal(store.login('UNKNOWN99', 'my-secret-password').ok, false);

    // Case-insensitive account + exact password succeeds
    const loginOk = store.login('curry30', 'my-secret-password');
    assert.equal(loginOk.ok, true);
    if (!loginOk.ok) return;
    assert.equal(loginOk.user.id, reg.user.id);
    assert.equal(store.getUserByToken(loginOk.token)?.id, reg.user.id);
  } finally {
    cleanup();
  }
});

test('changing password requires currentPassword and immediately invalidates all prior sessions', () => {
  const { store, cleanup } = createTempStore();
  try {
    const reg = store.register({
      nickname: '园区欧文',
      account: 'KYRIE11',
      password: 'old-password-1',
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    // Simulate a second device / prior session logged into the same account
    const otherDeviceLogin = store.login('KYRIE11', 'old-password-1');
    assert.equal(otherDeviceLogin.ok, true);
    if (!otherDeviceLogin.ok) return;
    const oldSessionToken = otherDeviceLogin.token;
    assert.equal(store.getUserByToken(oldSessionToken)?.id, reg.user.id);

    // Editing nickname without changing password does NOT require currentPassword
    const nickUpdate = store.updateProfile(reg.user, { nickname: '德鲁大叔' });
    assert.equal(nickUpdate.ok, true);
    if (!nickUpdate.ok) return;
    assert.equal(nickUpdate.token, undefined);
    assert.equal(store.getUserByToken(oldSessionToken)?.nickname, '德鲁大叔');

    // Changing password without currentPassword is rejected
    const missingCurrent = store.updateProfile(nickUpdate.user, {
      password: 'new-password-2',
    });
    assert.equal(missingCurrent.ok, false);

    // Changing password with wrong currentPassword is rejected
    const wrongCurrent = store.updateProfile(nickUpdate.user, {
      currentPassword: 'not-the-old-password',
      password: 'new-password-2',
    });
    assert.equal(wrongCurrent.ok, false);

    // Changing password with valid currentPassword succeeds and rotates tokenVersion
    const pwdChanged = store.updateProfile(nickUpdate.user, {
      currentPassword: 'old-password-1',
      password: 'new-password-2',
    });
    assert.equal(pwdChanged.ok, true);
    if (!pwdChanged.ok) return;
    assert.ok(pwdChanged.token);

    // Prior sessions (both register token and second device token) are immediately invalidated
    assert.equal(store.getUserByToken(reg.token), null);
    assert.equal(store.getUserByToken(oldSessionToken), null);

    // Rotated session token remains valid for the current user
    assert.equal(store.getUserByToken(pwdChanged.token)?.id, reg.user.id);

    // Old password can no longer log in; new password logs in cleanly
    assert.equal(store.login('KYRIE11', 'old-password-1').ok, false);
    assert.equal(store.login('KYRIE11', 'new-password-2').ok, true);
  } finally {
    cleanup();
  }
});

test('sliding session refreshes after 24h and revoking refreshed token invalidates prior tokens sharing jti', () => {
  const { store, cleanup } = createTempStore();
  try {
    const reg = store.register({
      nickname: '滑动测试',
      account: 'SLIDE07',
      password: 'slide-password-1',
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    const t0 = Date.parse('2026-12-01T00:00:00.000Z');
    const initialToken = store.createSession(reg.user.id, 0, t0);

    // 12 hours later: valid, no refresh yet
    const withinThrottle = store.resolveSession(initialToken, t0 + 12 * 60 * 60 * 1000);
    assert.equal(withinThrottle?.user.id, reg.user.id);
    assert.equal(withinThrottle?.refreshedToken, undefined);

    // 3 days later: triggers sliding refresh extending expiry by 7 days from t1
    const t1 = t0 + 3 * 24 * 60 * 60 * 1000;
    const after3Days = store.resolveSession(initialToken, t1);
    assert.equal(after3Days?.user.id, reg.user.id);
    assert.ok(after3Days?.refreshedToken);
    const refreshedToken = after3Days!.refreshedToken!;

    // 8 days after t0 (past initial 7-day expiry, within 7 days of t1):
    // initial token is expired, refreshed token is still valid
    const t2 = t0 + 8 * 24 * 60 * 60 * 1000;
    assert.equal(store.resolveSession(initialToken, t2), null);
    assert.equal(store.resolveSession(refreshedToken, t2)?.user.id, reg.user.id);

    // Logging out with refreshed token revokes the shared jti, invalidating BOTH initial and refreshed tokens
    const tLogout = t1 + 60_000;
    store.deleteSession(refreshedToken, tLogout);
    assert.equal(store.resolveSession(refreshedToken, tLogout), null);
    assert.equal(store.resolveSession(initialToken, tLogout), null);
  } finally {
    cleanup();
  }
});

test('spectator registration, switchToPlayer smallest unused jersey, and isDefaultPassword scoping', () => {
  const { store, cleanup } = createTempStore();
  try {
    // Seeded YY01 starts with default password -> isDefaultPassword=true only on currentUser
    const seededLogin = store.login('YY01', '123456');
    assert.equal(seededLogin.ok, true);
    if (!seededLogin.ok) return;
    assert.equal(seededLogin.user.isDefaultPassword, true);
    const seededBoot = store.getBootstrap(seededLogin.user);
    assert.equal(seededBoot.currentUser?.isDefaultPassword, true);
    assert.equal(
      seededBoot.players.every((p) => p.isDefaultPassword === undefined),
      true,
    );

    // Register as spectator -> jerseyNumber='--', excluded from roster, isDefaultPassword=false
    const specReg = store.register({
      nickname: '围观群众A',
      account: 'SPEC01',
      password: 'spectator-pass',
      registerAs: 'spectator',
    });
    assert.equal(specReg.ok, true);
    if (!specReg.ok) return;
    assert.equal(specReg.user.role, 'spectator');
    assert.equal(specReg.user.jerseyNumber, '--');
    assert.equal(specReg.user.isDefaultPassword, false);

    const specBoot = store.getBootstrap(specReg.user);
    assert.equal(specBoot.players.some((p) => p.id === specReg.user.id), false);

    // Upgrade spectator -> player: default seeds take 00, 01, 02, so smallest unused jersey is '03'
    const switched = store.switchToPlayer(specReg.user);
    assert.equal(switched.ok, true);
    if (!switched.ok) return;
    assert.equal(switched.user.role, 'player');
    assert.equal(switched.user.jerseyNumber, '03');

    const afterSwitchBoot = store.getBootstrap(switched.user);
    assert.equal(afterSwitchBoot.players.some((p) => p.id === specReg.user.id), true);

    // Calling switchToPlayer again returns 400
    const switchedAgain = store.switchToPlayer(switched.user);
    assert.equal(switchedAgain.ok, false);
    if (!switchedAgain.ok) assert.equal(switchedAgain.status, 400);
  } finally {
    cleanup();
  }
});

test('RegisterRateLimiter allows 10 registrations per IP per hour and rejects the 11th', () => {
  const limiter = new RegisterRateLimiter({ maxPerWindow: 10, windowMs: 60 * 60 * 1000 });
  const t0 = Date.parse('2026-12-02T12:00:00.000Z');

  for (let i = 0; i < 10; i += 1) {
    const res = limiter.checkAndRecord('203.0.113.10', t0 + i * 1000);
    assert.equal(res.allowed, true);
  }

  const eleventh = limiter.checkAndRecord('203.0.113.10', t0 + 11_000);
  assert.equal(eleventh.allowed, false);
  if (!eleventh.allowed) {
    assert.ok(eleventh.retryAfterSeconds > 0);
  }

  // Different IP is unaffected
  const otherIp = limiter.checkAndRecord('203.0.113.11', t0 + 11_000);
  assert.equal(otherIp.allowed, true);

  // After 1 hour window passes, original IP is allowed again
  const afterWindow = limiter.checkAndRecord('203.0.113.10', t0 + 60 * 60 * 1000 + 1);
  assert.equal(afterWindow.allowed, true);
});

test('spectator avatarPreset lifecycle, comment/notification author metadata, and super_admin non-00 metadata', () => {
  const { store, cleanup } = createTempStore();
  try {
    const targetPlayer = store.login('YY01', '123456');
    const superAdmin = store.login('yadmin', 'yqhp');
    assert.equal(targetPlayer.ok && superAdmin.ok, true);
    if (!targetPlayer.ok || !superAdmin.ok) return;

    // Register spectator with explicit avatarPreset and avatarBg
    const specReg = store.register({
      nickname: '爆米花游客',
      account: 'SPECA1',
      password: 'password123',
      registerAs: 'spectator',
      avatarPreset: 'popcorn',
      avatarBg: '#C60100',
    });
    assert.equal(specReg.ok, true);
    if (!specReg.ok) return;
    assert.equal(specReg.user.avatarPreset, 'popcorn');
    assert.equal(specReg.user.avatarBg, '#C60100');
    assert.equal(specReg.user.canCreateDining, false);

    // Invalid avatarPreset is rejected on profile update
    const badPreset = store.updateProfile(specReg.user, { avatarPreset: 'invalid_icon' });
    assert.equal(badPreset.ok, false);

    // Valid avatarPreset update persists
    const goodPreset = store.updateProfile(specReg.user, { avatarPreset: 'whistle' });
    assert.equal(goodPreset.ok, true);
    if (!goodPreset.ok) return;
    assert.equal(goodPreset.user.avatarPreset, 'whistle');

    // Spectator posts a public comment and an anonymous comment; super_admin posts a public comment
    assert.equal(store.addComment(goodPreset.user, targetPlayer.user.id, '场边吹哨围观', false).ok, true);
    assert.equal(store.addComment(goodPreset.user, targetPlayer.user.id, '匿名吃瓜一条', true).ok, true);
    assert.equal(store.addComment(superAdmin.user, targetPlayer.user.id, '超管点评一下', false).ok, true);

    const boot = store.getBootstrap(targetPlayer.user);
    assert.equal(
      boot.spectators?.some((s) => s.id === goodPreset.user.id && s.avatarPreset === 'whistle'),
      true,
    );

    const comments = boot.commentsByPlayer[targetPlayer.user.id] ?? [];
    const specPublic = comments.find((c) => c.content === '场边吹哨围观');
    assert.ok(specPublic);
    assert.equal(specPublic.authorRole, 'spectator');
    assert.equal(specPublic.authorAvatarPreset, 'whistle');
    assert.equal(specPublic.authorAvatarBg, '#C60100');

    const specAnon = comments.find((c) => c.content === '匿名吃瓜一条');
    assert.ok(specAnon);
    assert.equal(specAnon.authorRole, undefined);
    assert.equal(specAnon.authorAvatarPreset, undefined);
    assert.equal(specAnon.authorAvatarBg, undefined);

    const adminPublic = comments.find((c) => c.content === '超管点评一下');
    assert.ok(adminPublic);
    assert.equal(adminPublic.authorRole, 'super_admin');
    assert.equal(adminPublic.authorHiddenFromRoster, true);

    // Notifications carry enriched actor metadata for both spectator and super_admin
    const specNotif = (boot.notifications ?? []).find((n) => n.content === '场边吹哨围观');
    assert.ok(specNotif);
    assert.equal(specNotif.actorRole, 'spectator');
    assert.equal(specNotif.actorAvatarPreset, 'whistle');

    const adminNotif = (boot.notifications ?? []).find((n) => n.content === '超管点评一下');
    assert.ok(adminNotif);
    assert.equal(adminNotif.actorRole, 'super_admin');
    assert.equal(adminNotif.actorHiddenFromRoster, true);

    // Switching spectator to player clears avatarPreset
    const switched = store.switchToPlayer(goodPreset.user);
    assert.equal(switched.ok, true);
    if (!switched.ok) return;
    assert.equal(switched.user.role, 'player');
    assert.equal(switched.user.avatarPreset, undefined);
    assert.notEqual(switched.user.jerseyNumber, '--');
  } finally {
    cleanup();
  }
});

test('devQuickLogin issues valid sessions for super_admin and player in dev and is blocked in production', () => {
  const { store, cleanup } = createTempStore();
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'development';

    const adminRes = store.devQuickLogin('super_admin');
    assert.equal(adminRes.ok, true);
    if (adminRes.ok) {
      assert.equal(adminRes.user.role, 'super_admin');
      assert.ok(store.resolveSession(adminRes.token)?.user.id === adminRes.user.id);
    }

    const playerRes = store.devQuickLogin('player');
    assert.equal(playerRes.ok, true);
    if (playerRes.ok) {
      assert.equal(playerRes.user.role, 'player');
      assert.equal(playerRes.user.hiddenFromRoster, false);
      assert.ok(store.resolveSession(playerRes.token)?.user.id === playerRes.user.id);
    }

    // Hard-blocked when NODE_ENV === 'production'
    process.env.NODE_ENV = 'production';
    const prodBlocked = store.devQuickLogin('super_admin');
    assert.equal(prodBlocked.ok, false);
  } finally {
    if (prevEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevEnv;
    }
    cleanup();
  }
});



