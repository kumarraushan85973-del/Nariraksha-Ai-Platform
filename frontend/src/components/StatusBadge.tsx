import React from 'react';

type Tone = 'green' | 'amber' | 'red' | 'blue' | 'slate';

const TONE_CLASSES: Record<Tone, string> = {
  green: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30',
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  red: 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30',
  blue: 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30',
  slate: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
};

export const StatusBadge: React.FC<{
  tone: Tone;
  label: string;
  pulse?: boolean;
}> = ({ tone, label, pulse }) => (
  <span
    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${TONE_CLASSES[tone]}`}
  >
    {pulse && (
      <span
        className={`h-2 w-2 rounded-full ${
          tone === 'green'
            ? 'bg-emerald-500 animate-pulse'
            : tone === 'red'
            ? 'bg-rose-500 animate-pulse'
            : 'bg-amber-500 animate-pulse'
        }`}
      />
    )}
    {label}
  </span>
);
