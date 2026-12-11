import { useId, useState, type FormEvent } from 'react';
import { ENDPOINT_LABEL_MAX, EndpointLabelSchema, roadsideLabel } from '@taxi/shared';
import { ALERT, DANGER, FIELD, PRIMARY, SECONDARY } from '../ui/classes.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { endName, type Dot, type End } from './dots.ts';

interface Props {
  dot: Dot;
  end: End;
  /** The nearest named street, for the default roadside name (§4). */
  street: string | null;
  /** A new label, or undefined to go back to the street name. */
  onRelabel: (label: string | undefined) => void;
  onDelete: () => void;
  onClose: () => void;
}

/**
 * A tap on the first or last dot (§7.2): a roadside end can be relabelled or deleted; a
 * rank end shows its rank and can be deleted.
 */
export function EndDialog({ dot, end, street, onRelabel, onDelete, onClose }: Props) {
  const ids = useId();
  const [error, setError] = useState<string | null>(null);
  const title = end === 'origin' ? 'Start of the route (A)' : 'End of the route (B)';
  const fallback = roadsideLabel(street, end);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = EndpointLabelSchema.safeParse(new FormData(event.currentTarget).get('label') ?? '');
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the name');
    onRelabel(parsed.data === fallback ? undefined : parsed.data);
  }

  return (
    <Dialog title={title} onClose={onClose}>
      {dot.rankId ? (
        <p>
          At the rank <strong>{endName(dot, end, street)}</strong>.
        </p>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${ids}-label`} className="font-bold">
              Name of this {end === 'origin' ? 'pickup' : 'drop-off'} spot
            </label>
            <input
              id={`${ids}-label`}
              name="label"
              defaultValue={dot.label ?? fallback}
              maxLength={ENDPOINT_LABEL_MAX}
              autoComplete="off"
              aria-describedby={`${ids}-hint`}
              className={FIELD}
            />
            <p id={`${ids}-hint`} className="text-sm">
              The name people use for where taxis stop here. By default it is named after the street.
            </p>
          </div>
          <p role="alert" className={error ? ALERT : 'sr-only'}>
            {error}
          </p>
          <button type="submit" className={PRIMARY}>
            Save the name
          </button>
          {dot.label && (
            <button type="button" onClick={() => onRelabel(undefined)} className={SECONDARY}>
              Use the street name
            </button>
          )}
        </form>
      )}
      <button type="button" onClick={onDelete} className={DANGER}>
        Delete this dot
      </button>
    </Dialog>
  );
}
