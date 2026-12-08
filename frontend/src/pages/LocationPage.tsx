import { Compass, LocateFixed, MapPin, Radio, Send, Users } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { LocationMap } from '../components/LocationMap';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { getBrowserLocation } from '../services/locationService';
import type { EmergencyLocationPoint, LocationRecord, TrustedContact } from '../types';

export const LocationPage: React.FC<{
  location: LocationRecord | null;
  contacts: TrustedContact[];
  online: boolean;
  liveLocationActive?: boolean;
  liveLocationTrail?: EmergencyLocationPoint[];
  onStopLiveLocation?: () => void;
  onLocationUpdated: (loc: LocationRecord) => void;
}> = ({
  location,
  contacts,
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

  // Selective Live GPS Person Picker
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>(() => {
    const preferred = contacts.filter((c) => c.shareLiveGps).map((c) => c.id);
    return preferred.length > 0 ? preferred : contacts.map((c) => c.id);
  });
  const [sharingLive, setSharingLive] = useState(false);
  const [shareResults, setShareResults] = useState<Array<{
    contactName: string;
    channel: string;
    provider: string;
    status: string;
    providerMessageId: string | null;
    errorMessage: string | null;
  }> | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedContactIds((prev) => {
      const validIds = new Set(contacts.map((c) => c.id));
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      const preferred = contacts.filter((c) => c.shareLiveGps).map((c) => c.id);
      return preferred.length > 0 ? preferred : contacts.map((c) => c.id);
    });
  }, [contacts]);

  const togglePerson = (id: string) => {
    setSelectedContactIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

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

  const sendLiveGpsToSelected = async () => {
    if (selectedContactIds.length === 0) {
      setShareError('Select at least one trusted contact to send your live GPS location.');
      return;
    }

    setSharingLive(true);
    setShareError(null);
    setShareResults(null);

    try {
      let coords: { latitude: number; longitude: number; accuracy?: number; source: 'browser_gps' | 'manual_fallback' } | undefined;
      try {
        const geo = await getBrowserLocation(4000);
        coords = {
          latitude: geo.latitude,
          longitude: geo.longitude,
          accuracy: geo.accuracy,
          source: 'browser_gps',
        };
        setLatInput(String(geo.latitude));
        setLngInput(String(geo.longitude));
        setGpsStatus('Live GPS Captured & Shared');
      } catch {
        // Fallback to latest saved / manual location on backend
      }

      const res = await api.shareLiveLocationToContacts({
        contactIds: selectedContactIds,
        ...(coords || {}),
      });
      setShareResults(res.deliveries);
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Failed to send live GPS');
    } finally {
      setSharingLive(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-extrabold">Location & Selective Live GPS Sharing</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Captures browser geolocation with permission and lets you choose exactly which person(s) receive your Live GPS link.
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
        <div role="alert" className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-sm text-amber-800 dark:text-amber-300">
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
            <StatusBadge tone={location ? 'green' : 'amber'} label={`Status: ${gpsStatus}`} />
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

        {/* Right Column: Choose Person to Send Live GPS + Manual Location Fallback */}
        <div className="space-y-6">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base flex items-center gap-2">
                <Users className="w-4 h-4 text-rose-500" /> Choose Person for Live GPS
              </h3>
              <span className="text-xs text-slate-500">{selectedContactIds.length} selected</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select which trusted person(s) should receive your Live Google Maps link right now.
            </p>

            {contacts.length === 0 ? (
              <p className="text-xs text-amber-500">
                No trusted contacts added yet. Add contacts in Trusted Contacts first.
              </p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {contacts.map((c) => {
                  const checked = selectedContactIds.includes(c.id);
                  return (
                    <label
                      key={c.id}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs cursor-pointer transition ${
                        checked
                          ? 'bg-emerald-500/10 border-emerald-500/40'
                          : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePerson(c.id)}
                          className="rounded text-emerald-600"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{c.name}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {c.relationship} • {c.phone}
                          </div>
                        </div>
                      </div>
                      <StatusBadge tone="blue" label={c.preferredMethod.toUpperCase()} />
                    </label>
                  );
                })}
              </div>
            )}

            {shareError && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-500 text-xs">{shareError}</div>
            )}

            <button
              type="button"
              disabled={sharingLive || selectedContactIds.length === 0}
              onClick={() => void sendLiveGpsToSelected()}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              {sharingLive ? 'Sending Live GPS...' : 'Send Live GPS to Selected'}
            </button>

            {shareResults && (
              <div className="space-y-1.5 pt-1">
                {shareResults.map((r, i) => (
                  <div
                    key={i}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">
                        {r.contactName} ({r.channel.toUpperCase()})
                      </span>
                      <StatusBadge
                        tone={
                          r.status === 'DELIVERED'
                            ? 'green'
                            : r.status === 'SANDBOX_SIMULATED'
                            ? 'blue'
                            : r.status === 'NOT_CONFIGURED'
                            ? 'amber'
                            : 'red'
                        }
                        label={r.status}
                      />
                    </div>
                    {r.providerMessageId && (
                      <div className="text-[11px] font-mono text-emerald-500 truncate">
                        Receipt: {r.providerMessageId}
                      </div>
                    )}
                    {r.errorMessage && (
                      <div className="text-[11px] text-rose-400">{r.errorMessage}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={saveManualFallback}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3.5"
          >
            <div className="flex items-center gap-2">
              <Compass className="w-4 h-4 text-indigo-500" />
              <h3 className="font-display font-bold text-base">Manual Location Fallback</h3>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="loc-lat" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Latitude</label>
                <input
                  id="loc-lat"
                  type="text"
                  inputMode="decimal"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="loc-lng" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Longitude</label>
                <input
                  id="loc-lng"
                  type="text"
                  inputMode="decimal"
                  value={lngInput}
                  onChange={(e) => setLngInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label htmlFor="loc-label" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Address / Landmark Label</label>
              <input
                id="loc-label"
                type="text"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="e.g. Metro Gate 2, Bengaluru"
                className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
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
              className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs"
            >
              Save Manual Coordinates
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
