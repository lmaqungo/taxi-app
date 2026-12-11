import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { SEARCH_DEBOUNCE_MS, isSearchable } from '@taxi/shared';
import { searchMap } from '../api.ts';
import { useDebounced } from '../search/useDebounced.ts';
import { FIELD } from '../ui/classes.ts';
import type { RankRef } from './filterState.ts';

interface Props {
  label: string;
  value: RankRef | null;
  onChange: (rank: RankRef | null) => void;
}

const CHOICE =
  'w-full border-b border-flag-black/20 px-3 py-2 text-left font-bold text-flag-black last:border-b-0 hover:bg-flag-gold focus-visible:bg-flag-gold focus-visible:outline-none';

/** Picks a rank by name (§8 destination rank filter), using the rank search. */
export function RankPicker({ label, value, onChange }: Props) {
  const ids = useId();
  const [text, setText] = useState('');
  const q = useDebounced(text.trim().replace(/\s+/gu, ' '), SEARCH_DEBOUNCE_MS);
  const found = useQuery({
    queryKey: ['search', q],
    queryFn: ({ signal }) => searchMap(q, fetch, signal),
    enabled: value === null && isSearchable(q),
    staleTime: 60_000,
  });

  if (value) {
    return (
      <div className="flex flex-col gap-1">
        <span className="font-bold">{label}</span>
        <div className="flex items-center justify-between gap-2 border-2 border-flag-black bg-flag-gold px-3 py-2 font-bold">
          <span className="truncate">{value.name}</span>
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label={`Remove ${value.name}`}
            className="grid size-8 shrink-0 place-items-center border-2 border-flag-black bg-flag-white font-black focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green"
          >
            ×
          </button>
        </div>
      </div>
    );
  }

  const ranks = isSearchable(q) ? (found.data?.ranks ?? []) : [];
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${ids}-input`} className="font-bold">
        {label}
      </label>
      <input
        id={`${ids}-input`}
        type="search"
        autoComplete="off"
        placeholder="Type a rank name"
        value={text}
        onChange={(e) => setText(e.target.value)}
        className={FIELD}
      />
      {ranks.length > 0 && (
        <ul aria-label="Matching ranks" className="border-2 border-flag-black">
          {ranks.map((r) => (
            <li key={r.rankId}>
              <button
                type="button"
                onClick={() => {
                  setText('');
                  onChange({ rankId: r.rankId, name: r.name });
                }}
                className={CHOICE}
              >
                {r.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {isSearchable(q) && found.isSuccess && ranks.length === 0 && <p className="text-sm">No ranks match.</p>}
    </div>
  );
}
