/**
 * The pill every button is made from: flat, light grey on white. Class
 * strings, so links, buttons and inputs can all share them.
 */

const base =
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium outline-none transition-[background-color,color,transform,opacity] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 motion-reduce:transform-none";

export const pill = {
  /** Light grey, for most actions. */
  light: `${base} bg-grayscale-2 text-grayscale-12 hover:bg-grayscale-3`,
  /** No background until hovered, for the quieter action beside another. */
  quiet: `${base} text-grayscale-10 hover:bg-grayscale-3 hover:text-grayscale-12`,
  /** Light red, for actions that delete. */
  danger: `${base} bg-red-3 text-red-11 hover:bg-red-4`,
  /** A text input to match. */
  input: "h-10 rounded-full px-4 disabled:opacity-60",
};
