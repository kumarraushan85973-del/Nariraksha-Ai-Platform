import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractAcousticFeatures } from '../src/services/audioEngine.ts';
import {
  clampSosRecordingDuration,
  DEFAULT_SOS_RECORDING_SECONDS,
  formatDurationSeconds,
  MAX_SOS_RECORDING_SECONDS,
  MIN_SOS_RECORDING_SECONDS,
} from '../src/services/evidenceRecorder.ts';

describe('Frontend Recording & Acoustic DSP Utilities', () => {
  it('Clamps SOS recording duration to [30s, 600s] with 180s default', () => {
    assert.equal(DEFAULT_SOS_RECORDING_SECONDS, 180);
    assert.equal(MIN_SOS_RECORDING_SECONDS, 30);
    assert.equal(MAX_SOS_RECORDING_SECONDS, 600);

    assert.equal(clampSosRecordingDuration(undefined), 180);
    assert.equal(clampSosRecordingDuration(null), 180);
    assert.equal(clampSosRecordingDuration(Number.NaN), 180);
    assert.equal(clampSosRecordingDuration(5), 30);
    assert.equal(clampSosRecordingDuration(240), 240);
    assert.equal(clampSosRecordingDuration(1200), 600);
  });

  it('Formats recording durations cleanly as m:ss', () => {
    assert.equal(formatDurationSeconds(0), '0:00');
    assert.equal(formatDurationSeconds(9), '0:09');
    assert.equal(formatDurationSeconds(45), '0:45');
    assert.equal(formatDurationSeconds(180), '3:00');
    assert.equal(formatDurationSeconds(600), '10:00');
  });

  it('Extracts acoustic DSP features accurately from synthetic signal buffers', () => {
    const sampleRate = 16000;
    const len = 1024;
    const timeDomain = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      timeDomain[i] = 0.5 * Math.sin((2 * Math.PI * 2000 * i) / sampleRate);
    }
    const freqData = new Uint8Array(512);
    // Place dominant FFT energy around 2000 Hz (bin ~ 128 at 8000 Hz Nyquist / 512 bins)
    freqData[128] = 240;

    const features = extractAcousticFeatures(timeDomain, freqData, sampleRate, 0.05, 2000);
    assert.ok(features.rmsEnergy > 0.5);
    assert.ok(features.peakAmplitude >= 0.49);
    assert.ok(features.spectralCentroidHz >= 1500 && features.spectralCentroidHz <= 2500);
    assert.equal(features.highFreqRatio, 1);
    assert.equal(features.durationMs, 2000);
  });

  it('Handles 401 unauthorized callbacks safely without triggering logout on login failures', async () => {
    const mockStorage = new Map<string, string>();
    mockStorage.set('nariraksha_token', 'stale-jwt');
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => mockStorage.get(k) ?? null,
      setItem: (k: string, v: string) => { mockStorage.set(k, v); },
      removeItem: (k: string) => { mockStorage.delete(k); },
      clear: () => { mockStorage.clear(); },
      key: () => null,
      length: 0,
    };
    const { api, ApiError, setUnauthorizedHandler } = await import('../src/services/api.ts');

    const originalFetch = globalThis.fetch;
    let unauthorizedCalls = 0;
    setUnauthorizedHandler(() => {
      unauthorizedCalls += 1;
    });

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(() => api.login('a@b.com', 'wrongpass'), ApiError);
    assert.equal(unauthorizedCalls, 0);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Session missing', code: 'AUTH_USER_NOT_FOUND' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(() => api.getDashboard(), (err: unknown) => {
      return err instanceof ApiError && err.status === 401 && err.code === 'AUTH_USER_NOT_FOUND';
    });
    assert.equal(unauthorizedCalls, 1);

    setUnauthorizedHandler(null);
    globalThis.fetch = originalFetch;
  });
});
