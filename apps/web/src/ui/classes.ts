// Shared Tailwind class strings for the neobrutalist controls (spec §11), so every
// dialog and toolbar uses the same buttons and fields.

const FOCUS = 'focus-visible:outline-3 focus-visible:outline-offset-2';

/** A white button with a hard shadow, for the map's corners. */
export const BUTTON = `pointer-events-auto border-2 border-flag-black bg-flag-white px-4 py-2 font-bold text-flag-black shadow-[3px_3px_0_0_var(--color-flag-black)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50 disabled:shadow-none ${FOCUS} focus-visible:outline-flag-green`;

/** The main action of a toolbar: BUTTON's shape, in green. */
export const BUTTON_PRIMARY = `pointer-events-auto border-2 border-flag-black bg-flag-green px-4 py-2 font-bold text-flag-white shadow-[3px_3px_0_0_var(--color-flag-black)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:bg-flag-white disabled:text-flag-black disabled:opacity-50 disabled:shadow-none ${FOCUS} focus-visible:outline-flag-black`;

/** The main action of a form or dialog. */
export const PRIMARY = `w-full border-2 border-flag-black bg-flag-green px-4 py-3 font-bold text-flag-white shadow-[4px_4px_0_0_var(--color-flag-black)] active:translate-x-1 active:translate-y-1 active:shadow-none disabled:opacity-60 ${FOCUS} focus-visible:outline-flag-black`;

/** A secondary action in a dialog, full width like PRIMARY. */
export const SECONDARY = `w-full border-2 border-flag-black bg-flag-white px-4 py-3 font-bold text-flag-black shadow-[4px_4px_0_0_var(--color-flag-black)] active:translate-x-1 active:translate-y-1 active:shadow-none disabled:opacity-60 ${FOCUS} focus-visible:outline-flag-green`;

/** A destructive confirmation (delete), full width like PRIMARY. */
export const DANGER = `w-full border-2 border-flag-black bg-flag-black px-4 py-3 font-bold text-flag-white shadow-[4px_4px_0_0_var(--color-flag-gold)] active:translate-x-1 active:translate-y-1 active:shadow-none disabled:opacity-60 ${FOCUS} focus-visible:outline-flag-green`;

export const FIELD = `w-full border-2 border-flag-black bg-flag-white px-3 py-2 text-base text-flag-black ${FOCUS} focus-visible:outline-flag-green`;

export const LINK = `font-bold text-flag-black underline underline-offset-2 ${FOCUS} focus-visible:outline-flag-green`;

/** An error or notice inside a form; screen readers announce it. */
export const ALERT = 'border-2 border-flag-black bg-flag-gold px-3 py-2 font-bold';
