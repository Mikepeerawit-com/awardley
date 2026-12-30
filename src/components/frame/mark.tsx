/** Awardley's mark: a tick on the accent. Always beside a word, so never announced itself. */
export function Mark({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={`shrink-0 ${className}`}>
      <rect width="16" height="16" rx="4.5" fill="var(--brand)" />
      <path
        d="M4.6 8.3l2.2 2.2 4.6-4.9"
        stroke="var(--on-brand)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
