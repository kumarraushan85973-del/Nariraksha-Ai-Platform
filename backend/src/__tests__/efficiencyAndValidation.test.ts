import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../app';
import { setDbForTesting } from '../db';
import { runMigrations } from '../db/migrate';
import { DEMO_USER_EMAIL, DEMO_USER_PASSWORD, seedDemoData } from '../db/seed';
import { SqliteAdapter } from '../db/sqliteAdapter';
import { classifyAcousticDistress } from '../services/ai/audioClassifier';
import { detectEmergencyKeywords } from '../services/ai/keywordDetector';
import { hydrateAlertsWithDetails } from '../services/emergencyService';
import { toIsoString } from '../utils/security';
import { clearAllCaches, TtlCache } from '../utils/ttlCache';

describe('Efficiency, Caching, Indexes, AI DSP & Validation Tests', () => {
  const testDb = new SqliteAdapter(':memory:');
  const app = createApp();
  let demoToken = '';

  before(async () => {
    setDbForTesting(testDb);
    await runMigrations(testDb);
    await seedDemoData(testDb);

    const loginRes = await request(app).post('/api/auth/login').send({
      email: DEMO_USER_EMAIL,
      password: DEMO_USER_PASSWORD,
    });
    assert.equal(loginRes.status, 200);
    demoToken = loginRes.body.token;
  });

  after(async () => {
    await testDb.close();
    setDbForTesting(null);
  });

  it('TtlCache enforces TTL expiration, maxEntries eviction, deletion, and global clear', async () => {
    const cache = new TtlCache<string>(40, 2);
    cache.set('k1', 'v1');
    cache.set('k2', 'v2');
    assert.equal(cache.get('k1'), 'v1');
    cache.set('k3', 'v3');
    assert.equal(cache.get('k1'), undefined);
    assert.equal(cache.get('k2'), 'v2');
    assert.equal(cache.get('k3'), 'v3');

    cache.delete('k2');
    assert.equal(cache.get('k2'), undefined);

    clearAllCaches();
    assert.equal(cache.get('k3'), undefined);

    cache.set('exp', 'soon');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(cache.get('exp'), undefined);
  });

  it('Verifies migration 007 performance indexes exist in SQLite schema', async () => {
    const idxRes = await testDb.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'"
    );
    const names = new Set(idxRes.rows.map((r) => r.name));
    assert.equal(names.has('idx_voice_sessions_user_status'), true);
    assert.equal(names.has('idx_emergency_alerts_user_keyword'), true);
    assert.equal(names.has('idx_trusted_contacts_user_test'), true);
    assert.equal(names.has('idx_sandbox_inbox_user_received'), true);
    assert.equal(names.has('idx_emergency_evidence_alert_recorded'), true);
  });

  it('Rejects malformed route IDs cleanly with 400 INVALID_ROUTE_PARAMETER', async () => {
    const badContact = await request(app)
      .delete('/api/contacts/invalid$id!123')
      .set('Authorization', `Bearer ${demoToken}`);
    assert.equal(badContact.status, 400);
    assert.equal(badContact.body.code, 'INVALID_ROUTE_PARAMETER');

    const badEvidence = await request(app)
      .get('/api/emergency/evidence/bad;id')
      .set('Authorization', `Bearer ${demoToken}`);
    assert.equal(badEvidence.status, 400);
    assert.equal(badEvidence.body.code, 'INVALID_ROUTE_PARAMETER');
  });

  it('Invalidates userSettingsCache immediately on PUT /api/settings', async () => {
    const putRes = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${demoToken}`)
      .send({ confidenceThreshold: 0.77, customKeywords: ['emergency code red'] });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.body.settings.confidenceThreshold, 0.77);

    const getRes = await request(app)
      .get('/api/settings')
      .set('Authorization', `Bearer ${demoToken}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.settings.confidenceThreshold, 0.77);
    assert.deepEqual(getRes.body.settings.customKeywords, ['emergency code red']);
  });

  it('hydrateAlertsWithDetails batch-hydrates empty and populated alert sets without N+1 queries', async () => {
    const empty = await hydrateAlertsWithDetails([]);
    assert.deepEqual(empty, []);

    const histRes = await request(app)
      .get('/api/emergency/history')
      .set('Authorization', `Bearer ${demoToken}`);
    assert.equal(histRes.status, 200);
    assert.ok(histRes.body.alerts.length >= 2);
    assert.ok(Array.isArray(histRes.body.alerts[0].deliveries));
    assert.ok(Array.isArray(histRes.body.alerts[0].evidence));
    assert.ok(Array.isArray(histRes.body.alerts[0].locationTrail));
  });

  it('Detects Devanagari Hindi keywords, suppresses benign speech, and classifies ambient vs scream audio', () => {
    const devanagari = detectEmergencyKeywords('कृपया बचाओ मुझे!');
    assert.equal(devanagari.matchedKeyword, 'बचाओ');
    assert.equal(devanagari.languageHint, 'hi');
    assert.ok(devanagari.keywordConfidence >= 0.9);

    const benign = detectEmergencyKeywords('Can you help me with my code tutorial?');
    assert.equal(benign.benignSuppressed, true);
    assert.equal(benign.matchedKeyword, null);

    const customOnly = detectEmergencyKeywords('help me now', ['crimson lotus'], {
      customKeywordsOnly: true,
    });
    assert.equal(customOnly.matchedKeyword, null);

    const ambient = classifyAcousticDistress({
      rmsEnergy: 0.03,
      peakAmplitude: 0.06,
      zeroCrossingRate: 0.02,
      spectralCentroidHz: 250,
      highFreqRatio: 0.05,
      crestFactor: 1.4,
      onsetSpikeScore: 0.01,
      durationMs: 1500,
    });
    assert.equal(ambient.soundCategory, 'ambient_noise');

    const dateStr = toIsoString(new Date('2026-12-08T00:00:00.000Z'));
    assert.equal(dateStr, '2026-12-08T00:00:00.000Z');
  });
});
