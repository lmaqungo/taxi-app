import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useId, useState, type KeyboardEvent } from 'react';
import { SEARCH_DEBOUNCE_MS, SEARCH_MAX_CHARS, isSearchable, type Rank, type RouteHit } from '@taxi/shared';
import { geocode, searchMap, type Place } from '../api.ts';
import { FIELD } from '../ui/classes.ts';
import { GROUP_LABELS, groupOptions, moveActive, searchOptions, type SearchOption } from './options.ts';
import { useDebounced } from './useDebounced.ts';

interface Props {
  /** MapTiler key, for place search. */
  apiKey: string;
  onPlace: (place: Place) => void;
  onRank: (rank: Rank) => void;
  onRoute: (route: RouteHit) => void;
}

const STALE_MS = 60_000;

/**
 * The single search box (spec §8): places (MapTiler geocoding), ranks by name, and routes
 * by end name or nickname. An ARIA combobox: arrow keys move through the results, Enter
 * picks one, Escape closes the list (or clears the box).
 */
export function SearchBox({ apiKey, onPlace, onRank, onRoute }: Props) {
  const ids = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const q = useDebounced(text.trim().replace(/\s+/gu, ' '), SEARCH_DEBOUNCE_MS);
  const enabled = isSearchable(q);

  const found = useQuery({
    queryKey: ['search', q],
    queryFn: ({ signal }) => searchMap(q, fetch, signal),
    enabled,
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
  });
  const places = useQuery({
    queryKey: ['places', q],
    queryFn: ({ signal }) => geocode(q, apiKey, fetch, signal),
    enabled,
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const options = enabled ? searchOptions(places.data ?? [], found.data?.ranks ?? [], found.data?.routes ?? []) : [];
  const expanded = open && isSearchable(text);
  const loading = found.isFetching || places.isFetching;
  const optionId = (i: number) => `${ids}-option-${i}`;

  function pick(option: SearchOption) {
    setText('');
    setOpen(false);
    setActive(-1);
    if (option.kind === 'place') onPlace(option.place);
    else if (option.kind === 'rank') onRank(option.rank);
    else onRoute(option.route);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => moveActive(a, options.length, e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter') {
      const option = options[active] ?? options[0];
      if (expanded && option) {
        e.preventDefault();
        pick(option);
      }
    } else if (e.key === 'Escape') {
      if (expanded) setOpen(false);
      else setText('');
      setActive(-1);
    }
  }

  return (
    <div className="pointer-events-auto relative min-w-0 flex-1">
      <label htmlFor={`${ids}-input`} className="sr-only">
        Search places, ranks and routes
      </label>
      <input
        id={`${ids}-input`}
        type="search"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={`${ids}-list`}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
        placeholder="Search places, ranks, routes"
        autoComplete="off"
        maxLength={SEARCH_MAX_CHARS}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className={`${FIELD} shadow-[3px_3px_0_0_var(--color-flag-black)]`}
      />
      <div
        id={`${ids}-list`}
        role="listbox"
        aria-label="Search results"
        hidden={!expanded}
        className="absolute inset-x-0 top-full z-20 mt-2 max-h-[60dvh] overflow-y-auto border-2 border-flag-black bg-flag-white shadow-[4px_4px_0_0_var(--color-flag-black)]"
      >
        {groupOptions(options).map((group) => (
          <div key={group.kind} role="group" aria-labelledby={`${ids}-${group.kind}`}>
            <p id={`${ids}-${group.kind}`} role="presentation" className="bg-flag-black px-3 py-1 text-xs font-bold tracking-wide text-flag-white uppercase">
              {GROUP_LABELS[group.kind]}
            </p>
            {group.items.map(({ option, index }) => (
              <div
                key={option.key}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                // Keep focus in the box so the list doesn't close before the click lands.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(option)}
                onMouseEnter={() => setActive(index)}
                className={`cursor-pointer border-b border-flag-black/20 px-3 py-2 text-flag-black last:border-b-0 ${index === active ? 'bg-flag-gold' : ''}`}
              >
                <span className="block font-bold">{option.label}</span>
                {option.kind === 'route' && option.detail && <span className="block text-sm">{option.detail}</span>}
              </div>
            ))}
          </div>
        ))}
        <p role="status" className={options.length > 0 && !places.isError ? 'sr-only' : 'px-3 py-2 text-sm text-flag-black'}>
          {loading && options.length === 0
            ? 'Searching…'
            : options.length === 0
              ? 'No matches.'
              : `${options.length} results.`}
          {places.isError && ' Place search is unavailable right now.'}
        </p>
      </div>
    </div>
  );
}
