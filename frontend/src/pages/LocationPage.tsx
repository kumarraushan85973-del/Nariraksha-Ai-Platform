import { Compass, LocateFixed, MapPin, Radio } from 'lucide-react';
import React, { useState } from 'react';
import { LocationMap } from '../components/LocationMap';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { getBrowserLocation } from '../services/locationService';
import type { EmergencyLocationPoint, LocationRecord } from '../types';

export const LocationPage: React.FC<{
  location: LocationRecord | null;
  online: boolean;
  liveLocationActive?: boolean;
  liveLocationTrail?: EmergencyLocationPoint[];
  onStopLiveLocation?: () => void;
  onLocationUpdated: (loc: LocationRecord) => void;
}> = ({
  location,
  online,
  liveLocationActive = false,
  liveLocationTrail = [],
  onStopLiveLocation,
  onLocationUpdated,
}) => {
  const [latInput, setLatInput] = useState(location ? String(location.latitude) : '28.6315');
  const [lngInput, setLngInput] = useState(location ? String(location.longitude) : '77.2167');
  const [labelInput, setLabelInput] = useState(location?.addressLabel || '');
  const [gpsStatus, setGpsStatus] = useState<string>(location ? 'Available' : 'Not requested');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const captureBrowserGps = async () => {
    setBusy(true);
    setError(null);
    setGpsStatus('Requesting permission...');
    try {
      const geo = await getBrowserLocation();
      const saved = await api.updateLocation({
        latitude: geo.latitude,
        longitude: geo.longitude,
        accuracy: geo.accuracy,
        addressLabel: 'Live Browser GPS Fix',
        source: 'browser_gps',
      });
      setLatInput(String(saved.location.latitude));
      setLngInput(String(saved.location.longitude));
      setGpsStatus('Granted & Updated');
      onLocationUpdated(saved.location);
    } catch (err) {
      setGpsStatus('Unavailable / Permission Denied');
      setError(err instanceof Error ? err.message : 'Unable to capture GPS location');
    } finally {
      setBusy(false);
    }
  };

  const saveManualFallback = async (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number(latInput);
    const lng = Number(lngInput);
    if (Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setError('Enter valid coordinates (Latitude -90..90, Longitude -180..180).');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const saved = await api.updateLocation({
        latitude: lat,
        longitude: lng,
        accuracy: null,
        addressLabel: labelInput.trim() || 'Manual Fallback Pin',
        source: 'manual_fallback',
      });
      setGpsStatus('Manual Fallback Active');
      onLocationUpdated(saved.location);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save fallback location');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-extrabold">Location & Interactive Map</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Captures browser geolocation only with explicit permission, with a manual fallback when GPS is blocked indoors.
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={captureBrowserGps}
          className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm flex items-center gap-2 shadow-lg shadow-rose-600/25 disabled:opacity-50"
        >
          <LocateFixed className="w-4 h-4" /> Capture Browser GPS
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-sm text-amber-700 dark:text-amber-300">
          {error} — You can use the Manual Fallback panel below.
        </div>
      )}

      {(liveLocationActive || liveLocationTrail.length > 0) && (
        <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-300">
              <Radio className={`w-4 h-4 ${liveLocationActive ? 'animate-pulse text-emerald-500' : ''}`} />
              <span>
                {liveLocationActive
                  ? `Active SOS Live GPS Stream (${liveLocationTrail.length} updates)`
                  : `Latest SOS Live Location Trail (${liveLocationTrail.length} points)`}
              </span>
            </div>
            {liveLocationActive && onStopLiveLocation && (
              <button
                type="button"
                onClick={onStopLiveLocation}
                className="px-3 py-1 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-semibold"
              >
                Stop Live GPS Share
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2 max-h-28 overflow-y-auto">
            {liveLocationTrail.slice(0, 8).map((pt) => (
              <a
                key={pt.id}
                href={pt.mapsUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-500/30 hover:border-rose-500 font-mono"
              >
                {pt.latitude.toFixed(5)}, {pt.longitude.toFixed(5)} •{' '}
                {new Date(pt.recordedAt).toLocaleTimeString()}
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display font-bold text-base flex items-center gap-2">
              <MapPin className="w-4 h-4 text-rose-500" /> Interactive Safety Map
            </h3>
            <StatusBadge
              tone={location ? 'green' : 'amber'}
              label={`Status: ${gpsStatus}`}
            />
          </div>

          <LocationMap location={location} online={online} />

          {location && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-slate-500 block">Latitude</span>
                <span className="font-mono font-bold">{location.latitude}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-slate-500 block">Longitude</span>
                <span className="font-mono font-bold">{location.longitude}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-slate-500 block">Source</span>
                <span className="font-semibold capitalize">{location.source.replace('_', ' ')}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-slate-500 block">Timestamp</span>
                <span className="font-semibold">{new Date(location.recordedAt).toLocaleTimeString()}</span>
              </div>
            </div>
          )}
        </div>

        {/* Manual Location Fallback */}
        <form
          onSubmit={saveManualFallback}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 h-fit"
        >
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-indigo-500" />
            <h3 className="font-display font-bold text-base">Manual Location Fallback</h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Use when browser GPS is unavailable or for live demo presets.
          </p>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Latitude</label>
            <input
              type="text"
              value={latInput}
              onChange={(e) => setLatInput(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Longitude</label>
            <input
              type="text"
              value={lngInput}
              onChange={(e) => setLngInput(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Address / Landmark Label</label>
            <input
              type="text"
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              placeholder="e.g. Metro Gate 2, Bengaluru"
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { name: 'New Delhi', lat: '28.6315', lng: '77.2167' },
              { name: 'Mumbai', lat: '19.0760', lng: '72.8777' },
              { name: 'Bengaluru', lat: '12.9716', lng: '77.5946' },
            ].map((preset) => (
              <button
                key={preset.name}
                type="button"
                onClick={() => {
                  setLatInput(preset.lat);
                  setLngInput(preset.lng);
                  setLabelInput(`${preset.name} Demo Pin`);
                }}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                {preset.name}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm"
          >
            Save Manual Coordinates
          </button>
        </form>
      </div>
    </div>
  );
};
