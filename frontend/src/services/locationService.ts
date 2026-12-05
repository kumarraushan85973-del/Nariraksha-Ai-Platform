export interface BrowserGeoResult {
  latitude: number;
  longitude: number;
  accuracy: number;
}

function formatGeoError(err: GeolocationPositionError): Error {
  if (err.code === err.PERMISSION_DENIED) {
    return new Error('Location permission denied by user.');
  }
  if (err.code === err.POSITION_UNAVAILABLE) {
    return new Error('Location position is currently unavailable.');
  }
  if (err.code === err.TIMEOUT) {
    return new Error('Location request timed out.');
  }
  return new Error('Unable to retrieve browser location.');
}

export function getBrowserLocation(timeoutMs = 10000): Promise<BrowserGeoResult> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Geolocation API is not supported by this browser.'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy),
        });
      },
      (err) => reject(formatGeoError(err)),
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 15000,
      }
    );
  });
}

/**
 * Starts continuous browser geolocation tracking using watchPosition (plus periodic heartbeat
 * polling) so live GPS coordinates stream automatically during an active SOS.
 */
export function startLiveLocationWatch(
  onUpdate: (loc: BrowserGeoResult) => void,
  onError: (err: Error) => void,
  minIntervalMs = 5000
): () => void {
  if (!('geolocation' in navigator)) {
    onError(new Error('Geolocation API is not supported by this browser.'));
    return () => {};
  }

  let stopped = false;
  let lastSentAt = 0;

  const emitPosition = (pos: GeolocationPosition, force = false) => {
    if (stopped) return;
    const now = Date.now();
    if (!force && now - lastSentAt < minIntervalMs) return;
    lastSentAt = now;
    onUpdate({
      latitude: Number(pos.coords.latitude.toFixed(6)),
      longitude: Number(pos.coords.longitude.toFixed(6)),
      accuracy: Math.round(pos.coords.accuracy),
    });
  };

  // Trigger an immediate high-accuracy fix right when SOS activates
  navigator.geolocation.getCurrentPosition(
    (pos) => emitPosition(pos, true),
    (err) => {
      if (!stopped) onError(formatGeoError(err));
    },
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 }
  );

  const watchId = navigator.geolocation.watchPosition(
    (pos) => emitPosition(pos, false),
    (err) => {
      if (!stopped) onError(formatGeoError(err));
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
  );

  return () => {
    stopped = true;
    navigator.geolocation.clearWatch(watchId);
  };
}
