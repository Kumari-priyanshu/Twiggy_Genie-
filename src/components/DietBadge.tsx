import type { Diet, SpiceLevel } from '../types';

export function DietBadge({ diet, jainFriendly, showLabel = false }: { diet: Diet; jainFriendly?: boolean; showLabel?: boolean }) {
  const isJain = diet === 'jain' || jainFriendly;
  const color =
    diet === 'nonveg'
      ? 'border-red-600 text-red-600'
      : diet === 'eggetarian'
      ? 'border-amber-500 text-amber-500'
      : 'border-emerald-600 text-emerald-600';
  const dotColor =
    diet === 'nonveg' ? 'bg-red-600' : diet === 'eggetarian' ? 'bg-amber-500' : 'bg-emerald-600';

  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className={`inline-flex h-4 w-4 items-center justify-center rounded-[3px] border-[1.5px] ${color}`}
        title={diet === 'nonveg' ? 'Non-Veg' : diet === 'eggetarian' ? 'Eggetarian' : isJain ? 'Jain / Veg' : 'Vegetarian'}
      >
        <span className={`h-2 w-2 rounded-full ${dotColor}`} />
      </span>
      {showLabel && (
        <span className="text-xs font-medium text-slate-600 capitalize">
          {diet === 'nonveg' ? 'Non-Veg' : diet}
        </span>
      )}
      {isJain && (
        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 border border-emerald-200">
          Jain
        </span>
      )}
    </span>
  );
}

export function SpiceBadge({ level }: { level: SpiceLevel }) {
  const map: Record<SpiceLevel, { label: string; cls: string; flames: string }> = {
    mild: { label: 'Mild', cls: 'bg-sky-50 text-sky-700 border-sky-200', flames: '🌿' },
    medium: { label: 'Medium', cls: 'bg-amber-50 text-amber-700 border-amber-200', flames: '🌶️' },
    spicy: { label: 'Spicy', cls: 'bg-orange-50 text-orange-700 border-orange-200', flames: '🌶️🌶️' },
    extra_spicy: { label: 'Extra Spicy', cls: 'bg-red-50 text-red-700 border-red-200', flames: '🔥' },
  };
  const item = map[level] || map.mild;
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${item.cls}`}>
      <span>{item.flames}</span>
      {item.label}
    </span>
  );
}
