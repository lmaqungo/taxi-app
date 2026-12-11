import { useId, useState } from 'react';
import { ROUTE_STATUSES, UPDATED_WITHIN_DAYS, type RouteStatus, type UpdatedWithinDays } from '@taxi/shared';
import { parseRands } from '../drawing/format.ts';
import { formatRand } from '../routes/format.ts';
import { ALERT, FIELD, PRIMARY, SECONDARY } from '../ui/classes.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { clearPanel, withStatus, type FilterState } from './filterState.ts';
import { RankPicker } from './RankPicker.tsx';

interface Props {
  filters: FilterState;
  onChange: (filters: FilterState) => void;
  onClose: () => void;
}

const STATUS_LABELS: Record<RouteStatus, string> = {
  confirmed: 'Confirmed: enough votes say it is right',
  contested: 'Contested: versions are close in a review',
  new: 'New: few votes yet',
};

/**
 * The route filters (spec §8): destination rank, operating now, maximum fare, updated in
 * the last 30 or 90 days, and status. Each change applies to the map at once. Unticking
 * "New" is the same as "Hide new routes" under the search box.
 */
export function FilterPanel({ filters, onChange, onClose }: Props) {
  const ids = useId();
  const [fareText, setFareText] = useState(filters.maxFareCents === null ? '' : formatRand(filters.maxFareCents).slice(1));
  const fareInvalid = fareText.trim() !== '' && parseRands(fareText) === null;

  function changeFare(text: string) {
    setFareText(text);
    if (text.trim() === '') onChange({ ...filters, maxFareCents: null });
    else {
      const cents = parseRands(text);
      if (cents !== null) onChange({ ...filters, maxFareCents: cents });
    }
  }

  const updatedChoices: [UpdatedWithinDays | null, string][] = [
    [null, 'Any time'],
    ...UPDATED_WITHIN_DAYS.map((d): [UpdatedWithinDays, string] => [d, `Last ${d} days`]),
  ];

  return (
    <Dialog title="Filters" onClose={onClose}>
      <form noValidate onSubmit={(e) => (e.preventDefault(), onClose())} className="flex flex-col gap-4">
        <label className="flex items-center gap-3 font-bold">
          <input
            type="checkbox"
            checked={filters.operatingNow}
            onChange={(e) => onChange({ ...filters, operatingNow: e.target.checked })}
            className="size-6 accent-flag-green"
          />
          Operating now
        </label>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-fare`} className="font-bold">
            Maximum fare (rand)
          </label>
          <input
            id={`${ids}-fare`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="Any"
            value={fareText}
            onChange={(e) => changeFare(e.target.value)}
            aria-invalid={fareInvalid}
            aria-describedby={`${ids}-fare-note`}
            className={FIELD}
          />
          <p id={`${ids}-fare-note`} className={fareInvalid ? ALERT : 'text-sm'}>
            {fareInvalid ? 'Enter a fare up to R500, like 18 or 18.50.' : 'Routes without a reported fare are hidden.'}
          </p>
        </div>

        <RankPicker
          label="Destination rank"
          value={filters.destinationRank}
          onChange={(destinationRank) => onChange({ ...filters, destinationRank })}
        />

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-bold">Status</legend>
          {ROUTE_STATUSES.map((status) => (
            <label key={status} className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={filters.statuses.includes(status)}
                onChange={(e) => onChange(withStatus(filters, status, e.target.checked))}
                className="size-5 accent-flag-green"
              />
              {STATUS_LABELS[status]}
            </label>
          ))}
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-bold">Updated</legend>
          {updatedChoices.map(([days, text]) => (
            <label key={String(days)} className="flex items-center gap-3">
              <input
                type="radio"
                name={`${ids}-updated`}
                checked={filters.updatedWithinDays === days}
                onChange={() => onChange({ ...filters, updatedWithinDays: days })}
                className="size-5 accent-flag-green"
              />
              {text}
            </label>
          ))}
        </fieldset>

        <div className="flex flex-col gap-2 border-t-2 border-flag-black pt-4">
          <button type="submit" className={PRIMARY}>
            Show routes
          </button>
          <button
            type="button"
            onClick={() => {
              setFareText('');
              onChange(clearPanel(filters));
            }}
            className={SECONDARY}
          >
            Clear filters
          </button>
        </div>
      </form>
    </Dialog>
  );
}
