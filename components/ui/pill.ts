/**
 * The landing page's pill style: flat light and blue buttons, dark buttons with a top
 * highlight and a soft lift, and inputs with a soft inner shadow.
 * Class strings, so links, buttons and inputs can all share them.
 */

const base =
  "inline-flex items-center justify-center gap-2 rounded-full text-sm font-medium outline-none transition-[background-color,box-shadow,transform,opacity] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 motion-reduce:transform-none";

export const pill = {
  /** Flat, faint grey, for secondary actions. */
  light: [base, "bg-grayscale-2 text-grayscale-12 hover:bg-grayscale-3"].join(
    " ",
  ),
  /** Flat, in the brand blue, for signing in. */
  blue: [base, "bg-accent-9 text-white hover:bg-accent-10"].join(" "),
  /** Near-black, for the main action. */
  dark: [
    base,
    "border border-grayscale-12 bg-linear-to-b from-grayscale-11 to-grayscale-12 text-grayscale-0 hover:from-grayscale-12",
    "shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_1px_2px_rgb(0_0_0/0.16),0_3px_8px_-3px_rgb(0_0_0/0.28)] active:shadow-[inset_0_1px_3px_rgb(0_0_0/0.3)]",
  ].join(" "),
  /** A text input to match. */
  input:
    "h-10 rounded-full border-grayscale-5 bg-grayscale-0 px-4 shadow-[inset_0_1px_2px_rgb(0_0_0/0.06)] disabled:opacity-60",
};
