const link =
  "inline-flex items-center rounded-xs outline-offset-4 transition-opacity duration-150 ease-[ease] hover:opacity-70 focus-visible:outline-2";

/** Who makes Superpaper, set as on designengineer.world: dqnamo × Interface. */
export function Signature() {
  return (
    <div className="flex items-center gap-2 font-medium">
      <a
        href="https://dqnamo.com"
        target="_blank"
        rel="noreferrer"
        // dqnamo's own wordmark.
        className={`${link} font-['Pirata_One'] text-xl font-normal leading-none`}
      >
        dqnamo
      </a>
      <span aria-hidden="true" className="text-[11px] text-grayscale-10">
        ×
      </span>
      <a
        href="https://interface.london"
        target="_blank"
        rel="noreferrer"
        className={`${link} gap-1.5`}
      >
        <svg
          viewBox="0 0 390 390"
          fill="currentColor"
          aria-hidden="true"
          className="size-5 shrink-0"
        >
          <path d="M390 260H263V390H0V0H390V260ZM390 390H268.646C274.065 362.814 284.682 331.358 305.5 312.5C338.96 282.189 375.829 267.065 390 262.002V390ZM263 78C263 78 263 169 220.5 207.5C178 246 130 260 130 260H263V78Z" />
        </svg>
        <span className="text-[11px] leading-[1.05] tracking-[-0.01em]">
          The Interface Company
          <br />
          of London.
        </span>
      </a>
    </div>
  );
}
