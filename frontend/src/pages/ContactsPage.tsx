import { BellRing, Edit3, Plus, Trash2, UserCheck } from 'lucide-react';
import React, { useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import type { NotificationChannel, TrustedContact } from '../types';

export const ContactsPage: React.FC<{
  contacts: TrustedContact[];
  onRefresh: () => Promise<void>;
}> = ({ contacts, onRefresh }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [relationship, setRelationship] = useState('');
  const [preferredMethod, setPreferredMethod] = useState<NotificationChannel>('sms');
  const [isTestContact, setIsTestContact] = useState(true);
  const [shareLiveGps, setShareLiveGps] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setPhone('');
    setEmail('');
    setRelationship('');
    setPreferredMethod('sms');
    setIsTestContact(true);
    setShareLiveGps(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      if (editingId) {
        await api.updateContact(editingId, {
          name,
          phone,
          email,
          relationship,
          preferredMethod,
          isTestContact,
          shareLiveGps,
        });
        setFeedback({ tone: 'green', text: 'Trusted contact updated.' });
      } else {
        await api.createContact({
          name,
          phone,
          email,
          relationship,
          preferredMethod,
          isTestContact,
          shareLiveGps,
        });
        setFeedback({ tone: 'green', text: 'Trusted contact added.' });
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      setFeedback({ tone: 'red', text: err instanceof Error ? err.message : 'Failed to save contact' });
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (c: TrustedContact) => {
    setEditingId(c.id);
    setName(c.name);
    setPhone(c.phone);
    setEmail(c.email);
    setRelationship(c.relationship);
    setPreferredMethod(c.preferredMethod);
    setIsTestContact(c.isTestContact);
    setShareLiveGps(c.shareLiveGps ?? true);
  };

  const toggleLiveGps = async (c: TrustedContact) => {
    setFeedback(null);
    try {
      await api.updateContact(c.id, { shareLiveGps: !c.shareLiveGps });
      await onRefresh();
    } catch (err) {
      setFeedback({ tone: 'red', text: err instanceof Error ? err.message : 'Failed to update contact' });
    }
  };

  const handleDelete = async (id: string) => {
    setFeedback(null);
    try {
      await api.deleteContact(id);
      setFeedback({ tone: 'green', text: 'Contact deleted.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ tone: 'red', text: err instanceof Error ? err.message : 'Delete failed' });
    }
  };

  const handleSendTest = async (c: TrustedContact) => {
    setFeedback(null);
    try {
      const res = await api.testContactNotification(c.id);
      const status = String(res.delivery.status || 'UNKNOWN');
      const errDetail = res.delivery.errorMessage ? ` — ${String(res.delivery.errorMessage)}` : '';
      const msgId = res.delivery.providerMessageId ? ` (ID: ${String(res.delivery.providerMessageId)})` : '';
      setFeedback({
        tone: status === 'DELIVERED' || status === 'SANDBOX_SIMULATED' ? 'green' : 'red',
        text: `Test notification for ${c.name}: ${status} via ${res.delivery.provider || 'adapter'}${msgId}${errDetail}`,
      });
    } catch (err) {
      setFeedback({ tone: 'red', text: err instanceof Error ? err.message : 'Test alert failed' });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-extrabold">Trusted Contacts Management</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Add emergency contacts and preferred alert channels. Test notifications are strictly restricted to contacts marked as Test Contacts.
        </p>
      </div>

      {feedback && (
        <div
          role={feedback.tone === 'red' ? 'alert' : 'status'}
          aria-live="polite"
          className={`p-3.5 rounded-xl border text-sm ${
            feedback.tone === 'green'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Form */}
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3.5 h-fit"
        >
          <h3 className="font-display font-bold text-base flex items-center gap-2">
            <Plus className="w-4 h-4 text-rose-500" aria-hidden="true" />
            {editingId ? 'Edit Trusted Contact' : 'Add Trusted Contact'}
          </h3>

          <div>
            <label htmlFor="contact-name" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Full Name</label>
            <input
              id="contact-name"
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Priya Sharma"
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
            />
          </div>

          <div>
            <label htmlFor="contact-phone" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Phone Number</label>
            <input
              id="contact-phone"
              type="tel"
              required
              minLength={6}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91-9876543210"
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
            />
          </div>

          <div>
            <label htmlFor="contact-email" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Email Address</label>
            <input
              id="contact-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="priya@example.com"
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
            />
          </div>

          <div>
            <label htmlFor="contact-relationship" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Relationship</label>
            <input
              id="contact-relationship"
              type="text"
              required
              minLength={2}
              value={relationship}
              onChange={(e) => setRelationship(e.target.value)}
              placeholder="Sister / Parent / Friend"
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
            />
          </div>

          <div>
            <label htmlFor="contact-method" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Preferred Alert Method</label>
            <select
              id="contact-method"
              value={preferredMethod}
              onChange={(e) => setPreferredMethod(e.target.value as NotificationChannel)}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
            >
              <option value="sms">SMS Gateway (Twilio)</option>
              <option value="email">Email API (Resend)</option>
              <option value="whatsapp">WhatsApp Business API</option>
              <option value="webhook">Alert Webhook</option>
            </select>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 pt-1">
            <input
              type="checkbox"
              checked={isTestContact}
              onChange={(e) => setIsTestContact(e.target.checked)}
              className="rounded border-slate-300 text-rose-600"
            />
            Allow Test Notifications for this contact
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={shareLiveGps}
              onChange={(e) => setShareLiveGps(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600"
            />
            Receive Live GPS coordinates during SOS
          </label>

          <div className="flex gap-2 pt-2">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm disabled:opacity-50"
            >
              {busy ? 'Saving...' : editingId ? 'Save Changes' : 'Add Contact'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm"
              >
                Cancel
              </button>
            )}
          </div>
        </form>

        {/* Contact List */}
        <div className="lg:col-span-2 space-y-3">
          {contacts.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
              No trusted contacts added yet.
            </div>
          ) : (
            contacts.map((c) => (
              <div
                key={c.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-base">{c.name}</span>
                    <StatusBadge tone="blue" label={c.preferredMethod.toUpperCase()} />
                    <button
                      type="button"
                      onClick={() => void toggleLiveGps(c)}
                      aria-pressed={Boolean(c.shareLiveGps)}
                      aria-label={`Toggle Live GPS sharing for ${c.name}`}
                      title="Toggle whether this person receives Live GPS by default"
                    >
                      <StatusBadge
                        tone={c.shareLiveGps ? 'green' : 'slate'}
                        label={c.shareLiveGps ? 'Live GPS: ON' : 'Live GPS: OFF'}
                      />
                    </button>
                    {c.isTestContact ? (
                      <StatusBadge tone="amber" label="Test Contact Enabled" />
                    ) : (
                      <StatusBadge tone="slate" label="Emergency Only" />
                    )}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {c.relationship} • {c.phone} • {c.email}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!c.isTestContact}
                    onClick={() => handleSendTest(c)}
                    title={
                      c.isTestContact
                        ? 'Send test alert'
                        : 'Enable "Allow Test Notifications" to test this contact'
                    }
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                  >
                    <BellRing className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" /> Test Alert
                  </button>
                  <button
                    type="button"
                    onClick={() => startEdit(c)}
                    aria-label={`Edit ${c.name}`}
                    className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    title="Edit"
                  >
                    <Edit3 className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(c.id)}
                    aria-label={`Delete ${c.name}`}
                    className="p-2 rounded-xl border border-rose-500/30 text-rose-500 hover:bg-rose-500/10"
                    title="Delete"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))
          )}
          <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-emerald-500 shrink-0" />
            Safety Guardrail: Non-test contacts cannot be triggered by manual test buttons.
          </div>
        </div>
      </div>
    </div>
  );
};
