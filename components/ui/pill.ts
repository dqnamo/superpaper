/**
 * The landing page's pill style: buttons with a top highlight and a soft
 * lift that press in when clicked, and inputs with a soft inner shadow.
 * Class strings, so links, buttons and inputs can all share them.
 */

const base =
  "inline-flex items-center justify-center gap-2 rounded-full border text-sm font-medium outline-none transition-[background-color,box-shadow,transform,opacity] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 motion-reduce:transform-none";

export const pill = {
  /** White, for secondary actions. */
  light: [
    base,
    "border-grayscale-5 bg-linear-to-b from-white to-grayscale-2 text-grayscale-12 hover:to-grayscale-1",
    "shadow-[inset_0_1px_0_rgb(255_255_255),inset_0_-1px_0_rgb(0_0_0/0.04),0_1px_2px_rgb(0_0_0/0.06),0_3px_8px_-3px_rgb(0_0_0/0.1)] active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.08)]",
    "dark:border-grayscale-6 dark:from-grayscale-4 dark:to-grayscale-3 dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.1),0_1px_2px_rgb(0_0_0/0.3)]",
  ].join(" "),
  /** Near-black, for the main action. */
  dark: [
    base,
    "border-grayscale-12 bg-linear-to-b from-grayscale-11 to-grayscale-12 text-grayscale-0 hover:from-grayscale-12",
    "shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_1px_2px_rgb(0_0_0/0.16),0_3px_8px_-3px_rgb(0_0_0/0.28)] active:shadow-[inset_0_1px_3px_rgb(0_0_0/0.3)]",
  ].join(" "),
  /** A text input to match. */
  input:
    "h-10 rounded-full border-grayscale-5 bg-grayscale-0 px-4 shadow-[inset_0_1px_2px_rgb(0_0_0/0.06)] disabled:opacity-60",
};
