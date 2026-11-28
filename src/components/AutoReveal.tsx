import { useEffect, useRef } from 'react';

/** Reveal local results near the viewport without moving keyboard focus or scroll position. */
export function AutoReveal({
  shown,
  total,
  onReveal,
}: {
  shown: number;
  total: number;
  onReveal: () => void;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  const action = useRef(onReveal);
  action.current = onReveal;
  useEffect(() => {
    const node = sentinel.current;
    if (!node || shown >= total) return;
    if (typeof IntersectionObserver === 'undefined') {
      const reveal = () => {
        if (node.getBoundingClientRect().top <= innerHeight + 600) action.current();
      };
      window.addEventListener('scroll', reveal, { passive: true });
      window.addEventListener('resize', reveal);
      reveal();
      return () => {
        window.removeEventListener('scroll', reveal);
        window.removeEventListener('resize', reveal);
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) action.current();
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [shown, total]);
  if (shown >= total) return null;
  return (
    <div ref={sentinel} className="auto-reveal" aria-label="More saved titles load automatically">
      <span className="helper">More titles load as you scroll.</span>
    </div>
  );
}
