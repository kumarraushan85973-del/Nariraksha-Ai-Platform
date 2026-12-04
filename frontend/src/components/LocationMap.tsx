import { ExternalLink, MapPin, Navigation, WifiOff } from 'lucide-react';
import React, { useState } from 'react';
import type { LocationRecord } from '../types';

export const LocationMap: React.FC<{
  location: LocationRecord | null;
  online: boolean;
}> = ({ location, online }) => {
  const [mapMode, setMapMode] = useState<'osm' | 'radar'>(online ? 'osm' : 'radar');

  if (!location) {
    return (
      <div className="h-72 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-100/60 dark:bg-slate-900/50 flex flex-col items-center justify-center p-6 text-center">
        <MapPin className="w-8 h-8 text-slate-400 mb-2" />
        <p className="font-semibold text-slate-700 dark:text-slate-200">Location Not Yet Captured</p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
          Grant browser GPS permission or enter a manual fallback coordinate to generate a verified Google Maps link.
        </p>
      </div>
    );
  }

  const delta = 0.012;
  const bbox = `${location.longitude - delta}%2C${location.latitude - delta}%2C${location.longitude + delta}%2C${location.latitude + delta}`;
  const osmUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${location.latitude}%2C${location.longitude}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Navigation className="w-3.5 h-3.5 text-rose-500" />
          <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
            {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}
          </span>
          {location.accuracy && <span>(±{Math.round(location.accuracy)}m)</span>}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMapMode((m) => (m === 'osm' ? 'radar' : 'osm'))}
            className="text-xs px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
          >
            {mapMode === 'osm' ? 'Offline Radar View' : 'Interactive Map View'}
          </button>
          <a
            href={location.mapsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg bg-rose-600 text-white hover:bg-rose-500"
          >
            Open Google Maps <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {mapMode === 'osm' && online ? (
        <div className="relative h-72 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900">
          <iframe
            title="NariRaksha Live Location Map"
            src={osmUrl}
            className="w-full h-full border-0"
            loading="lazy"
          />
          <div className="absolute bottom-2 left-2 px-2.5 py-1 rounded-md bg-slate-950/80 text-white text-xs backdrop-blur-sm">
            {location.addressLabel || 'Pinned Safety Coordinates'}
          </div>
        </div>
      ) : (
        <div className="relative h-72 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 flex flex-col items-center justify-center text-white p-4">
          <svg viewBox="0 0 300 200" className="absolute inset-0 w-full h-full opacity-35">
            <defs>
              <pattern id="grid" width="25" height="25" patternUnits="userSpaceOnUse">
                <path d="M 25 0 L 0 0 0 25" fill="none" stroke="#334155" strokeWidth="0.8" />
              </pattern>
            </defs>
            <rect width="300" height="200" fill="url(#grid)" />
            <circle cx="150" cy="100" r="35" fill="none" stroke="#e11d48" strokeWidth="1" strokeDasharray="4 4" />
            <circle cx="150" cy="100" r="70" fill="none" stroke="#e11d48" strokeWidth="0.8" strokeDasharray="4 4" />
          </svg>
          <div className="relative z-10 flex flex-col items-center text-center">
            {!online && (
              <span className="inline-flex items-center gap-1 text-xs text-amber-300 mb-2">
                <WifiOff className="w-3.5 h-3.5" /> Offline Coordinate Radar
              </span>
            )}
            <div className="relative flex items-center justify-center w-12 h-12">
              <span className="absolute w-12 h-12 rounded-full bg-rose-500/40 pulse-ring" />
              <span className="w-4 h-4 rounded-full bg-rose-500 border-2 border-white shadow-lg" />
            </div>
            <p className="mt-3 text-sm font-semibold">{location.addressLabel || 'Active Location Pin'}</p>
            <p className="text-xs font-mono text-slate-300 mt-0.5">
              Lat {location.latitude.toFixed(5)} | Lng {location.longitude.toFixed(5)}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              Source: {location.source.replace('_', ' ')} • {new Date(location.recordedAt).toLocaleString()}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
