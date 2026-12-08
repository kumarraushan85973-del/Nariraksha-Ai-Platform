import {
  Activity,
  BarChart3,
  Cpu,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  Shield,
  ShieldAlert,
  Square,
  Sun,
  Users,
  Video,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { StatusBadge } from './StatusBadge';
import { DEFAULT_SOS_RECORDING_SECONDS, formatDurationSeconds } from '../services/evidenceRecorder';

export type NavTab =
  | 'dashboard'
  | 'messaging'
  | 'monitor'
  | 'evidence'
  | 'contacts'
  | 'location'
  | 'analytics'
  | 'integrations'
  | 'testing';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Safety Dashboard', icon: LayoutDashboard },
  { id: 'messaging', label: 'Direct Messaging', icon: MessageSquare },
  { id: 'monitor', label: 'Real-Time Voice AI', icon: Mic },
  { id: 'evidence', label: 'Recorded Evidence', icon: Video },
  { id: 'contacts', label: 'Trusted Contacts', icon: Users },
  { id: 'location', label: 'Location & Map', icon: MapPin },
  { id: 'analytics', label: 'History & Analytics', icon: BarChart3 },
  { id: 'integrations', label: 'AI & API Adapters', icon: Cpu },
  { id: 'testing', label: 'Testing & Diagnostics', icon: FlaskConical },
];

export const Layout: React.FC<{
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  micActive: boolean;
  onStopMonitoring: () => void;
  sosRecordingActive?: boolean;
  sosRecordingSeconds?: number;
  sosRecordingMaxSeconds?: number;
  onStopSosRecording?: () => void;
  liveLocationActive?: boolean;
  liveLocationPings?: number;
  liveLocationMapsUrl?: string | null;
  onStopLiveLocation?: () => void;
  onManualSos: () => void;
  testMode: boolean;
  online: boolean;
  socketConnected: boolean;
  children: React.ReactNode;
}> = ({
  activeTab,
  onTabChange,
  micActive,
  onStopMonitoring,
  sosRecordingActive,
  sosRecordingSeconds = 0,
  sosRecordingMaxSeconds = DEFAULT_SOS_RECORDING_SECONDS,
  onStopSosRecording,
  liveLocationActive,
  liveLocationPings = 0,
  liveLocationMapsUrl,
  onStopLiveLocation,
  onManualSos,
  testMode,
  online,
  socketConnected,
  children,
}) => {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-xl focus:bg-rose-600 focus:text-white focus:text-sm focus:font-bold focus:shadow-lg"
      >
        Skip to main content
      </a>

      {mobileMenuOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-30 bg-slate-950/50 backdrop-blur-xs lg:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        id="primary-sidebar"
        aria-label="Safety navigation sidebar"
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-rose-500 to-rose-700 flex items-center justify-center shadow-md shadow-rose-500/20">
              <Shield className="w-5 h-5 text-white" aria-hidden="true" />
            </div>
            <div>
              <div className="font-display font-extrabold text-base leading-tight">NariRaksha AI</div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">Safety Command Center</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  onTabChange(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition ${
                  active
                    ? 'bg-rose-600 text-white shadow-sm shadow-rose-600/25'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/70 text-xs">
            <div className="font-semibold truncate">{user?.name}</div>
            <div className="text-slate-500 dark:text-slate-400 truncate">{user?.email}</div>
            {user?.isDemo && (
              <span className="inline-block mt-1.5 px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 font-semibold text-[10px]">
                PRESENTATION DEMO ACCOUNT
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={logout}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Persistent Safety Bar */}
        <header className="sticky top-0 z-30 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap" role="status" aria-live="polite">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={mobileMenuOpen}
                aria-controls="primary-sidebar"
                className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <Menu className="w-4 h-4" aria-hidden="true" />
              </button>

              {micActive ? (
                <div className="flex items-center gap-2">
                  <StatusBadge tone="red" label="MICROPHONE ACTIVE • LISTENING" pulse />
                  <button
                    type="button"
                    onClick={onStopMonitoring}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold hover:opacity-90"
                  >
                    <MicOff className="w-3.5 h-3.5" /> Stop Monitoring
                  </button>
                </div>
              ) : (
                <StatusBadge tone="slate" label="Microphone Standby" />
              )}

              {sosRecordingActive && (
                <div className="flex items-center gap-2">
                  <StatusBadge
                    tone="red"
                    label={`REC • SOS CAM & AUDIO (${formatDurationSeconds(sosRecordingSeconds)} / ${formatDurationSeconds(sosRecordingMaxSeconds)})`}
                    pulse
                  />
                  {onStopSosRecording && (
                    <button
                      type="button"
                      onClick={onStopSosRecording}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-rose-600 text-white text-xs font-bold hover:bg-rose-500"
                    >
                      <Square className="w-3 h-3 fill-current" /> Stop & Save
                    </button>
                  )}
                </div>
              )}

              {liveLocationActive && (
                <div className="flex items-center gap-1.5">
                  <StatusBadge
                    tone="green"
                    label={`LIVE GPS SHARING (${liveLocationPings} updates)`}
                    pulse
                  />
                  {liveLocationMapsUrl && (
                    <a
                      href={liveLocationMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded-full bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-500"
                    >
                      Map
                    </a>
                  )}
                  {onStopLiveLocation && (
                    <button
                      type="button"
                      onClick={onStopLiveLocation}
                      className="px-2.5 py-1 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold hover:opacity-90"
                    >
                      Stop GPS
                    </button>
                  )}
                </div>
              )}

              {testMode ? (
                <StatusBadge tone="amber" label="PROTOTYPE DRY-RUN MODE" />
              ) : (
                <StatusBadge tone="green" label="ACTUAL SANDBOX / LIVE MODE" />
              )}
            </div>

            <div className="flex items-center gap-2">
              <span
                className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 px-2"
                title={socketConnected ? 'Real-time Socket.IO stream connected' : 'Real-time socket offline'}
              >
                <Activity className={`w-3.5 h-3.5 ${socketConnected ? 'text-emerald-500' : 'text-amber-500'}`} />
                {socketConnected ? 'Live Sync' : 'Polling'}
              </span>

              <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 px-2">
                {online ? <Wifi className="w-3.5 h-3.5 text-emerald-500" /> : <WifiOff className="w-3.5 h-3.5 text-rose-500" />}
                {online ? 'Online' : 'Offline Fallback'}
              </span>

              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle theme"
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
              </button>

              <button
                type="button"
                onClick={onManualSos}
                aria-label="Trigger Manual SOS Emergency Alert"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-md shadow-rose-600/25"
              >
                <ShieldAlert className="w-4 h-4" aria-hidden="true" /> Manual SOS
              </button>
            </div>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto outline-none">
          {children}
        </main>
      </div>
    </div>
  );
};
