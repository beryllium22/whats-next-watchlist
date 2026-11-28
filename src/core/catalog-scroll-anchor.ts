/** Find a visible poster without measuring every earlier row in a long catalog. */
export function visibleCatalogCard(
  grid: HTMLElement,
  cards: readonly HTMLElement[],
): HTMLElement | undefined {
  const bounds = grid.getBoundingClientRect();
  if (bounds.width > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight) {
    const x = Math.min(
      window.innerWidth - 1,
      Math.max(0, bounds.left + Math.min(24, bounds.width / 2)),
    );
    const start = Math.max(0, bounds.top);
    const end = Math.min(window.innerHeight - 1, bounds.bottom);
    for (let y = start + 4; y <= end; y += 48) {
      const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-media-id]');
      if (hit && grid.contains(hit)) return hit;
    }
  }
  // Gaps, overlays, or an offscreen grid can defeat hit testing. Preserve the
  // original geometric fallback instead of losing the pending scroll anchor.
  return cards.find((element) => element.getBoundingClientRect().bottom > 0);
}
