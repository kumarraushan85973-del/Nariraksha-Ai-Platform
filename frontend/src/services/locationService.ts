export interface BrowserGeoResult {
  latitude: number;
  longitude: number;
  accuracy: number;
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
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error('Location permission denied by user.'));
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          reject(new Error('Location position is currently unavailable.'));
        } else if (err.code === err.TIMEOUT) {
          reject(new Error('Location request timed out.'));
        } else {
          reject(new Error('Unable to retrieve browser location.'));
        }
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 15000,
      }
    );
  });
}
