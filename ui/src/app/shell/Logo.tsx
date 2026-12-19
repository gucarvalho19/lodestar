/** Lodestar mark: a four-point star over a needle line. Drawn here, no external asset. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path d="M12 2.5 13.9 10.1 21.5 12 13.9 13.9 12 21.5 10.1 13.9 2.5 12 10.1 10.1Z" fill="currentColor" />
      <circle cx="12" cy="12" r="1.6" className="fill-background" />
    </svg>
  );
}
