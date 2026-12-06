import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  XCircle,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { getSocket } from '../services/socket';
import type {
  DashboardPayload,
  MessageLifecycleStatus,
  MessageRecord,
  MessagingChannel,
  MessagingMessageType,
} from '../types';

interface CountryOption {
  iso: string;
  name: string;
  dial: string;
  example: string;
  policyHint: string;
}

const COUNTRY_OPTIONS: CountryOption[] = [
  {
    iso: 'IN',
    name: 'India',
    dial: '+91',
    example: '9876543210',
    policyHint: 'India DLT templates enforced on MSG91; global Twilio supported.',
  },
  {
    iso: 'US',
    name: 'United States',
    dial: '+1',
    example: '4155552671',
    policyHint: 'US requires registered 10DLC / Toll-Free From number (no alpha Sender ID).',
  },
  {
    iso: 'CA',
    name: 'Canada',
    dial: '+1',
    example: '4165550199',
    policyHint: 'Canada requires registered Toll-Free / 10DLC numeric From number.',
  },
  {
    iso: 'GB',
    name: 'United Kingdom',
    dial: '+44',
    example: '7400123456',
    policyHint: 'UK supports E.164 numbers and pre-registered Alphanumeric Sender IDs.',
  },
  {
    iso: 'AE',
    name: 'United Arab Emirates',
    dial: '+971',
    example: '501234567',
    policyHint: 'UAE requires TDRA-registered Sender ID for A2P SMS.',
  },
  {
    iso: 'AU',
    name: 'Australia',
    dial: '+61',
    example: '412345678',
    policyHint: 'Australia supports E.164 and registered Alphanumeric Sender IDs.',
  },
  {
    iso: 'SG',
    name: 'Singapore',
    dial: '+65',
    example: '81234567',
    policyHint: 'Singapore requires SSIR-registered Sender IDs.',
  },
  {
    iso: 'DE',
    name: 'Germany',
    dial: '+49',
    example: '15123456789',
    policyHint: 'Standard international E.164 routing supported.',
  },
  {
    iso: 'FR',
    name: 'France',
    dial: '+33',
    example: '612345678',
    policyHint: 'Standard international E.164 routing supported.',
  },
  {
    iso: 'JP',
    name: 'Japan',
    dial: '+81',
    example: '9012345678',
    policyHint: 'International routing subject to Japanese carrier filtering.',
  },
  {
    iso: 'NP',
    name: 'Nepal',
    dial: '+977',
    example: '9841234567',
    policyHint: 'International E.164 routing supported via global SMS.',
  },
  {
    iso: 'BD',
    name: 'Bangladesh',
    dial: '+880',
    example: '1712345678',
    policyHint: 'International E.164 routing supported via global SMS.',
  },
  {
    iso: 'LK',
    name: 'Sri Lanka',
    dial: '+94',
    example: '712345678',
    policyHint: 'International E.164 routing supported via global SMS.',
  },
  {
    iso: 'CUSTOM',
    name: 'Other (Enter +Code)',
    dial: '+',
    example: '+447911123456',
    policyHint: 'Enter full E.164 international number starting with +.',
  },
];

function statusTone(status: MessageLifecycleStatus): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  switch (status) {
    case 'DELIVERED':
    case 'READ':
      return 'green';
    case 'ACCEPTED':
    case 'SENT':
    case 'QUEUED':
      return 'blue';
    case 'SANDBOX_SIMULATED':
      return 'amber';
    case 'NOT_CONFIGURED':
      return 'slate';
    case 'FAILED':
    default:
      return 'red';
  }
}

function formatHonestStatusLabel(status: MessageLifecycleStatus): string {
  switch (status) {
    case 'ACCEPTED':
      return 'ACCEPTED (Awaiting Delivery)';
    case 'QUEUED':
      return 'QUEUED (Awaiting Carrier)';
    case 'SENT':
      return 'SENT (Unconfirmed)';
    case 'DELIVERED':
      return 'DELIVERED (Provider Confirmed)';
    case 'READ':
      return 'READ (Confirmed)';
    case 'SANDBOX_SIMULATED':
      return 'SIMULATED (TEST MODE)';
    case 'NOT_CONFIGURED':
      return 'NOT CONFIGURED';
    case 'FAILED':
      return 'FAILED';
  }
}

interface StagedRecipient {
  phone: string;
  countryCode?: string;
  name?: string;
}

export const DirectMessagingPage: React.FC<{
  dashboard: DashboardPayload;
  onRefreshDashboard: () => Promise<void>;
}> = ({ dashboard, onRefreshDashboard }) => {
  const [selectedCountryIso, setSelectedCountryIso] = useState<string>('IN');
  const [customDialCode, setCustomDialCode] = useState<string>('+');
  const [phoneInput, setPhoneInput] = useState<string>('');
  const [recipientNameInput, setRecipientNameInput] = useState<string>('');
  const [stagedRecipients, setStagedRecipients] = useState<StagedRecipient[]>([]);

  const [channelMode, setChannelMode] = useState<'sms' | 'whatsapp' | 'both'>('both');
  const [messageType, setMessageType] = useState<MessagingMessageType>('SOS');
  const [customMessage, setCustomMessage] = useState<string>('');
  const [whatsappTemplateName, setWhatsappTemplateName] = useState<string>('');
  const [locationText, setLocationText] = useState<string>(
    dashboard.latestLocation?.mapsUrl || 'Location unavailable'
  );
  const [consentConfirmed, setConsentConfirmed] = useState<boolean>(true);

  const [previewData, setPreviewData] = useState<{
    sms: { templateId: string; preview: string };
    whatsapp: { templateName: string; languageCode: string; preview: string };
  } | null>(null);

  const [sending, setSending] = useState(false);
  const [activatingSos, setActivatingSos] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [lastBatch, setLastBatch] = useState<{
    batchId: string;
    testMode: boolean;
    messages: MessageRecord[];
  } | null>(null);

  const [history, setHistory] = useState<MessageRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [filterChannel, setFilterChannel] = useState<'all' | MessagingChannel>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | MessageLifecycleStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [expandedTimelineId, setExpandedTimelineId] = useState<string | null>(null);

  const activeCountry = useMemo(
    () => COUNTRY_OPTIONS.find((c) => c.iso === selectedCountryIso) || COUNTRY_OPTIONS[0],
    [selectedCountryIso]
  );

  useEffect(() => {
    if (dashboard.latestLocation?.mapsUrl && (!locationText || locationText === 'Location unavailable')) {
      setLocationText(dashboard.latestLocation.mapsUrl);
    }
  }, [dashboard.latestLocation?.mapsUrl]);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await api.getMessageHistory({
        channel: filterChannel,
        status: filterStatus,
        q: searchQuery.trim() || undefined,
        limit: 50,
      });
      setHistory(res.messages);
    } catch {
      // ignore transient poll errors
    } finally {
      setLoadingHistory(false);
    }
  }, [filterChannel, filterStatus, searchQuery]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Real-time Socket.IO listener for webhook delivery confirmations
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const handleStatusUpdated = (updated: MessageRecord) => {
      setHistory((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setLastBatch((prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.map((m) => (m.id === updated.id ? updated : m)),
            }
          : prev
      );
    };

    const handleBatchCreated = () => {
      void loadHistory();
    };

    socket.on('messaging:status_updated', handleStatusUpdated);
    socket.on('messaging:batch_created', handleBatchCreated);
    return () => {
      socket.off('messaging:status_updated', handleStatusUpdated);
      socket.off('messaging:batch_created', handleBatchCreated);
    };
  }, [loadHistory]);

  // Update backend template preview whenever inputs change
  useEffect(() => {
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.getMessagingPreview({
          messageType,
          userName: dashboard.user.name,
          location: locationText || 'Current GPS Location',
          message: customMessage.trim() || undefined,
          templateName: whatsappTemplateName.trim() || undefined,
        });
        setPreviewData({
          sms: {
            templateId: res.preview.sms.templateId,
            preview: res.preview.sms.preview,
          },
          whatsapp: {
            templateName: res.preview.whatsapp.templateName,
            languageCode: res.preview.whatsapp.languageCode,
            preview: res.preview.whatsapp.preview,
          },
        });
      } catch {
        // Fallback silently
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [messageType, customMessage, whatsappTemplateName, locationText, dashboard.user.name]);

  const formatCombinedPhone = (raw: string): { phone: string; countryCode?: string } => {
    const cleaned = raw.trim();
    if (!cleaned) return { phone: '' };
    if (cleaned.startsWith('+')) {
      return {
        phone: cleaned,
        countryCode: selectedCountryIso !== 'CUSTOM' ? selectedCountryIso : undefined,
      };
    }
    const dial = selectedCountryIso === 'CUSTOM' ? customDialCode.trim() : activeCountry.dial;
    const prefix = dial.startsWith('+') ? dial : `+${dial}`;
    return {
      phone: `${prefix}${cleaned.replace(/^0+/, '')}`,
      countryCode: selectedCountryIso !== 'CUSTOM' ? selectedCountryIso : undefined,
    };
  };

  const addRecipientToStage = () => {
    setApiError(null);
    const formatted = formatCombinedPhone(phoneInput);
    if (!formatted.phone || formatted.phone.length < 7) {
      setApiError('Enter a valid mobile number before adding.');
      return;
    }
    if (stagedRecipients.some((r) => r.phone === formatted.phone)) {
      setPhoneInput('');
      return;
    }
    setStagedRecipients((prev) => [
      ...prev,
      {
        phone: formatted.phone,
        countryCode: formatted.countryCode,
        name: recipientNameInput.trim() || undefined,
      },
    ]);
    setPhoneInput('');
    setRecipientNameInput('');
  };

  const buildTargetRecipients = (): StagedRecipient[] => {
    const list = [...stagedRecipients];
    if (phoneInput.trim()) {
      const formatted = formatCombinedPhone(phoneInput);
      if (formatted.phone && !list.some((r) => r.phone === formatted.phone)) {
        list.push({
          phone: formatted.phone,
          countryCode: formatted.countryCode,
          name: recipientNameInput.trim() || undefined,
        });
      }
    }
    return list;
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiError(null);
    const targets = buildTargetRecipients();
    if (targets.length === 0) {
      setApiError('Enter a recipient mobile number or add one or more recipients.');
      return;
    }

    if ((channelMode === 'whatsapp' || channelMode === 'both') && !consentConfirmed) {
      setApiError('Please confirm recipient authorization and opt-in consent before sending WhatsApp alerts.');
      return;
    }

    setSending(true);
    try {
      const commonPayload = {
        recipients: targets.map((t) => ({
          phone: t.phone,
          countryCode: t.countryCode,
          name: t.name,
          consentConfirmed,
        })),
        messageType,
        message: customMessage.trim() || undefined,
        templateName: whatsappTemplateName.trim() || undefined,
        location: locationText.trim() || undefined,
        consentConfirmed,
      };

      const res =
        channelMode === 'sms'
          ? await api.sendSms(commonPayload)
          : channelMode === 'whatsapp'
          ? await api.sendWhatsApp({ ...commonPayload, consentConfirmed })
          : await api.sendBoth({ ...commonPayload, channels: ['sms', 'whatsapp'], consentConfirmed });

      setLastBatch({
        batchId: res.batchId,
        testMode: res.testMode,
        messages: res.messages,
      });
      await loadHistory();
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Failed to send notification');
    } finally {
      setSending(false);
    }
  };

  const handleActivateFullSos = async () => {
    setApiError(null);
    const extraTargets = buildTargetRecipients();
    if (extraTargets.length > 0 && !consentConfirmed) {
      setApiError('Confirm recipient consent to include manually entered numbers in SOS activation.');
      return;
    }

    setActivatingSos(true);
    try {
      const res = await api.activateSosMessaging({
        latitude: dashboard.latestLocation?.latitude ?? null,
        longitude: dashboard.latestLocation?.longitude ?? null,
        locationLabel: dashboard.latestLocation?.addressLabel || locationText || null,
        additionalRecipients: extraTargets.map((t) => ({
          phone: t.phone,
          countryCode: t.countryCode,
          name: t.name || 'Manual SOS Recipient',
          channels: ['sms', 'whatsapp'],
          consentConfirmed,
        })),
        messageType: 'SOS',
      });

      setLastBatch({
        batchId: res.batchId,
        testMode: res.alert.testMode,
        messages: res.messages,
      });
      await Promise.all([loadHistory(), onRefreshDashboard()]);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Failed to activate SOS messaging');
    } finally {
      setActivatingSos(false);
    }
  };

  const refreshSingleStatus = async (messageId: string) => {
    setRefreshingId(messageId);
    try {
      const res = await api.getMessageStatus(messageId);
      setHistory((prev) => prev.map((m) => (m.id === res.message.id ? res.message : m)));
      setLastBatch((prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.map((m) => (m.id === res.message.id ? res.message : m)),
            }
          : prev
      );
    } catch {
      // ignore
    } finally {
      setRefreshingId(null);
    }
  };

  const smsProvider = dashboard.integrations.notificationProviders.find((p) => p.channel === 'sms');
  const waProvider = dashboard.integrations.notificationProviders.find((p) => p.channel === 'whatsapp');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-extrabold flex items-center gap-2">
            <Globe className="w-6 h-6 text-rose-500" /> Global Direct Number Messaging (SMS + WhatsApp)
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Enter any valid international mobile number dynamically and send emergency SMS, WhatsApp Cloud template alerts, or both simultaneously.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            tone={smsProvider?.configured ? 'green' : 'amber'}
            label={smsProvider?.configured ? `SMS: ${smsProvider.provider}` : 'SMS: Sandbox / Unconfigured'}
          />
          <StatusBadge
            tone={waProvider?.configured ? 'green' : 'amber'}
            label={waProvider?.configured ? 'WhatsApp Cloud: Ready' : 'WhatsApp: Sandbox / Unconfigured'}
          />
          {dashboard.settings.testMode && (
            <StatusBadge tone="amber" label="Dry-Run Test Mode Active" />
          )}
        </div>
      </div>

      {/* Main Composer + Preview Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleSend}
          className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-base flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-rose-500" /> Direct Recipient & Channel Dispatch
            </h3>
            <span className="text-xs text-slate-500">
              No dashboard pre-registration required
            </span>
          </div>

          {/* Country Selector + Phone Input */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-4">
              <label className="block text-xs font-semibold text-slate-500 mb-1">
                Country & Dialing Code
              </label>
              <select
                value={selectedCountryIso}
                onChange={(e) => setSelectedCountryIso(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
              >
                {COUNTRY_OPTIONS.map((c) => (
                  <option key={c.iso} value={c.iso}>
                    {c.name} ({c.dial})
                  </option>
                ))}
              </select>
            </div>

            {selectedCountryIso === 'CUSTOM' && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-500 mb-1">Code</label>
                <input
                  type="text"
                  value={customDialCode}
                  onChange={(e) => setCustomDialCode(e.target.value)}
                  placeholder="+44"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono"
                />
              </div>
            )}

            <div className={selectedCountryIso === 'CUSTOM' ? 'sm:col-span-4' : 'sm:col-span-5'}>
              <label className="block text-xs font-semibold text-slate-500 mb-1">
                Mobile Number
              </label>
              <div className="flex">
                <span className="inline-flex items-center px-3 rounded-l-xl bg-slate-200 dark:bg-slate-700 border border-r-0 border-slate-200 dark:border-slate-700 text-xs font-mono font-bold">
                  {selectedCountryIso === 'CUSTOM' ? customDialCode : activeCountry.dial}
                </span>
                <input
                  type="tel"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder={activeCountry.example}
                  className="w-full px-3 py-2.5 rounded-r-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono"
                />
              </div>
            </div>

            <div className={selectedCountryIso === 'CUSTOM' ? 'sm:col-span-2' : 'sm:col-span-3'}>
              <label className="block text-xs font-semibold text-slate-500 mb-1">
                Recipient Name (Opt.)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={recipientNameInput}
                  onChange={(e) => setRecipientNameInput(e.target.value)}
                  placeholder="e.g. Priya"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
                />
                <button
                  type="button"
                  onClick={addRecipientToStage}
                  title="Add to multi-recipient list"
                  className="px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold shrink-0"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span>{activeCountry.policyHint}</span>
          </p>

          {/* Staged Multi-Recipients */}
          {stagedRecipients.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-slate-500">
                Multiple Recipients ({stagedRecipients.length})
              </span>
              <div className="flex flex-wrap gap-2">
                {stagedRecipients.map((r) => (
                  <span
                    key={r.phone}
                    className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-rose-500/10 border border-rose-500/30 text-xs font-mono"
                  >
                    <Phone className="w-3 h-3 text-rose-500" />
                    <span>
                      {r.name ? `${r.name} (${r.phone})` : r.phone}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setStagedRecipients((prev) => prev.filter((item) => item.phone !== r.phone))
                      }
                      className="text-rose-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Channel & Message Type */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1.5">
                Delivery Channel
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'sms', label: 'SMS Only' },
                    { id: 'whatsapp', label: 'WhatsApp' },
                    { id: 'both', label: 'Send Both' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setChannelMode(opt.id)}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition ${
                      channelMode === opt.id
                        ? 'bg-rose-600 text-white border-rose-500 shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1.5">
                Message Type / Template
              </label>
              <select
                value={messageType}
                onChange={(e) => setMessageType(e.target.value as MessagingMessageType)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
              >
                <option value="SOS">SOS Emergency Alert</option>
                <option value="EMERGENCY_ALERT">Urgent Assistance Alert</option>
                <option value="LIVE_LOCATION">Live Safety Location Share</option>
                <option value="SAFE_CHECKIN">Safe Check-In Notice</option>
                <option value="CUSTOM">Custom SMS (Where Provider Rules Permit)</option>
              </select>
            </div>
          </div>

          {/* Location & Custom Message */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-500">
                  Emergency Location / Maps URL
                </label>
                {dashboard.latestLocation?.mapsUrl && (
                  <button
                    type="button"
                    onClick={() => setLocationText(dashboard.latestLocation!.mapsUrl)}
                    className="text-[11px] font-semibold text-rose-500 hover:underline flex items-center gap-1"
                  >
                    <MapPin className="w-3 h-3" /> Use Latest GPS
                  </button>
                )}
              </div>
              <input
                type="text"
                value={locationText}
                onChange={(e) => setLocationText(e.target.value)}
                placeholder="https://www.google.com/maps?q=..."
                className="w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">
                WhatsApp Template Name (Optional Override)
              </label>
              <input
                type="text"
                value={whatsappTemplateName}
                onChange={(e) => setWhatsappTemplateName(e.target.value)}
                placeholder="Default: nariraksha_sos_alert"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">
              Emergency Message Text (Optional — used by global SMS providers where DLT is not required)
            </label>
            <textarea
              rows={2}
              value={customMessage}
              onChange={(e) => setCustomMessage(e.target.value)}
              placeholder="Leave blank to use the approved template, or enter an emergency message (e.g. Emergency! Please help immediately.)"
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
            />
          </div>

          {/* Consent Checkbox */}
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={consentConfirmed}
              onChange={(e) => setConsentConfirmed(e.target.checked)}
              className="mt-0.5 rounded text-rose-600"
            />
            <div>
              <span className="font-bold block">
                Authorized & Consent-Confirmed Recipient(s)
              </span>
              <span className="text-slate-500">
                I confirm the entered recipient(s) are authorized emergency contacts or have opted in to receive safety alerts via SMS/WhatsApp.
              </span>
            </div>
          </label>

          {apiError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{apiError}</span>
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="submit"
              disabled={sending || activatingSos}
              className="px-5 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm flex items-center gap-2 shadow-md shadow-rose-600/25 disabled:opacity-60"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {sending
                ? 'Dispatching...'
                : channelMode === 'both'
                ? 'Send SMS + WhatsApp'
                : channelMode === 'sms'
                ? 'Send SMS'
                : 'Send WhatsApp'}
            </button>

            <button
              type="button"
              disabled={sending || activatingSos}
              onClick={() => void handleActivateFullSos()}
              className="px-4 py-3 rounded-xl bg-slate-900 dark:bg-slate-800 hover:opacity-90 text-white border border-slate-700 font-semibold text-sm flex items-center gap-2 disabled:opacity-60"
            >
              {activatingSos ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-rose-400" />
              )}
              Activate SOS (Contacts + Entered Number)
            </button>
          </div>
        </form>

        {/* Right Column: Live Template Preview & Submission Result */}
        <div className="space-y-5">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="font-display font-bold text-base flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-indigo-500" /> Emergency Message Preview
            </h3>

            {(channelMode === 'sms' || channelMode === 'both') && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold uppercase text-indigo-500">SMS Preview</span>
                  <span className="font-mono text-slate-500 truncate max-w-[160px]">
                    {previewData?.sms.templateId || 'Loading...'}
                  </span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {previewData?.sms.preview || 'Building SMS preview...'}
                </p>
              </div>
            )}

            {(channelMode === 'whatsapp' || channelMode === 'both') && (
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold uppercase text-emerald-600 dark:text-emerald-300">
                    WhatsApp Template Preview
                  </span>
                  <span className="font-mono text-slate-500 truncate max-w-[160px]">
                    {previewData?.whatsapp.templateName || 'nariraksha_sos_alert'}
                  </span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {previewData?.whatsapp.preview || 'Building WhatsApp template preview...'}
                </p>
              </div>
            )}
          </div>

          {/* Latest API Response & Honest Delivery Indicator */}
          {lastBatch && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm">Latest Dispatch Status</h3>
                <span className="text-[11px] font-mono text-slate-500">
                  Batch {lastBatch.batchId.slice(0, 8)}
                </span>
              </div>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {lastBatch.messages.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold">
                        {m.recipientPhone}{' '}
                        <span className="uppercase text-[10px] text-slate-500">({m.channel})</span>
                      </span>
                      <StatusBadge tone={statusTone(m.status)} label={formatHonestStatusLabel(m.status)} />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>Provider: {m.provider}</span>
                      {m.providerMessageId && (
                        <span className="font-mono truncate max-w-[140px]" title={m.providerMessageId}>
                          ID: {m.providerMessageId}
                        </span>
                      )}
                    </div>
                    {m.errorMessage && (
                      <p className="text-[11px] text-rose-500 flex items-start gap-1">
                        <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{m.errorMessage}</span>
                      </p>
                    )}
                    {(m.status === 'ACCEPTED' || m.status === 'SENT' || m.status === 'QUEUED') && (
                      <button
                        type="button"
                        onClick={() => void refreshSingleStatus(m.id)}
                        disabled={refreshingId === m.id}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-500 hover:underline"
                      >
                        <RefreshCw className={`w-3 h-3 ${refreshingId === m.id ? 'animate-spin' : ''}`} />
                        Refresh Delivery Status
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Message History & Delivery Tracking Table */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display font-bold text-base">
              Messaging Delivery History ({history.length})
            </h3>
            <p className="text-xs text-slate-500">
              Submitted messages stay in ACCEPTED/SENT state until provider webhooks confirm DELIVERED or FAILED.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search phone or message ID..."
              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
            />
            <select
              value={filterChannel}
              onChange={(e) => setFilterChannel(e.target.value as 'all' | MessagingChannel)}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
            >
              <option value="all">All Channels</option>
              <option value="sms">SMS</option>
              <option value="whatsapp">WhatsApp</option>
            </select>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as 'all' | MessageLifecycleStatus)}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="ACCEPTED">Accepted</option>
              <option value="SENT">Sent</option>
              <option value="DELIVERED">Delivered</option>
              <option value="READ">Read</option>
              <option value="SANDBOX_SIMULATED">Simulated</option>
              <option value="FAILED">Failed</option>
            </select>
            <button
              type="button"
              onClick={() => void loadHistory()}
              disabled={loadingHistory}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {history.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            No direct or SOS messages logged yet. Send a test or live alert above to inspect delivery tracking.
          </p>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {history.map((m) => {
              const expanded = expandedTimelineId === m.id;
              return (
                <div
                  key={m.id}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 text-xs space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone="blue" label={m.channel.toUpperCase()} />
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {m.recipientPhone}
                      </span>
                      {m.countryCode && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-[10px] font-bold">
                          {m.countryCode}
                        </span>
                      )}
                      {m.recipientName && <span className="text-slate-500">• {m.recipientName}</span>}
                      <span className="text-slate-400">• {m.messageType}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <StatusBadge tone={statusTone(m.status)} label={formatHonestStatusLabel(m.status)} />
                      <button
                        type="button"
                        onClick={() => setExpandedTimelineId(expanded ? null : m.id)}
                        className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold"
                      >
                        {expanded ? 'Hide Timeline' : 'Timeline'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void refreshSingleStatus(m.id)}
                        disabled={refreshingId === m.id}
                        className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700"
                        title="Check provider status"
                      >
                        <RefreshCw className={`w-3 h-3 ${refreshingId === m.id ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>

                  <p className="text-slate-600 dark:text-slate-300">{m.renderedPreview}</p>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      Provider: <strong>{m.provider}</strong>
                      {m.providerMessageId ? ` • ID: ${m.providerMessageId}` : ''}
                      {m.retryCount > 0 ? ` • Retries: ${m.retryCount}` : ''}
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(m.createdAt).toLocaleString()}
                    </span>
                  </div>

                  {m.errorMessage && (
                    <p className="text-[11px] text-rose-500 font-medium">{m.errorMessage}</p>
                  )}

                  {expanded && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-slate-500">
                        Delivery Status Timeline
                      </span>
                      {m.statusHistory.map((ev, idx) => (
                        <div key={idx} className="flex items-center justify-between text-[11px]">
                          <span className="flex items-center gap-1.5">
                            <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                            <strong>{ev.status}</strong> ({ev.source})
                            {ev.note ? ` — ${ev.note}` : ''}
                          </span>
                          <span className="text-slate-400">
                            {new Date(ev.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
