import { useId, useRef, useState } from 'react';
import { categoryKey, categoryLabel } from '../core/catalog-genres';
import './category-picker.css';

// Curated starting points, not a claim about provider popularity. Only categories
// actually supplied by the caller are shown; unknown provider labels remain available.
const COMMON_CATEGORIES = [
  'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Science Fiction',
  'Mystery', 'Romance', 'Thriller', 'Animation', 'Anime', 'Family',
  'Crime', 'Documentary', 'Horror', 'Action & Adventure', 'Sci-Fi & Fantasy',
];

export interface CategoryPickerProps {
  options: readonly string[];
  selected: readonly string[];
  match: 'any' | 'all';
  onChange: (selected: string[]) => void;
  onMatchChange: (match: 'any' | 'all') => void;
  label: string;
  collapsible?: boolean;
}

export function CategoryPicker({
  options, selected, match, onChange, onMatchChange, label, collapsible = false,
}: CategoryPickerProps) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(false);
  const disclosure = useRef<HTMLButtonElement>(null);
  const expansionButton = useRef<HTMLButtonElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const available = new Map<string, string>();
  for (const value of [...options, ...selected]) {
    if (value.trim() && !available.has(categoryKey(value))) available.set(categoryKey(value), value);
  }
  const selectedKeys = new Set(selected.map(categoryKey));
  const ordered = [...available.values()].sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b)));
  const commonKeys = COMMON_CATEGORIES.map(categoryKey);
  const ranked = [...ordered].sort((a, b) => {
    const rankA = commonKeys.indexOf(categoryKey(a));
    const rankB = commonKeys.indexOf(categoryKey(b));
    return (rankA < 0 ? commonKeys.length : rankA) - (rankB < 0 ? commonKeys.length : rankB)
      || categoryLabel(a).localeCompare(categoryLabel(b));
  });
  const starters = ranked.slice(0, 10);
  const starterKeys = new Set(starters.map(categoryKey));
  const extras = ordered.filter(value => !starterKeys.has(categoryKey(value)));
  const selectedExtras = extras.filter(value => selectedKeys.has(categoryKey(value)));
  const hiddenCount = extras.length - selectedExtras.length;
  const checkbox = (value: string) => {
    const key = categoryKey(value);
    const checked = selectedKeys.has(key);
    return <label className={`category-choice${checked ? ' is-selected' : ''}`} key={key}>
      <input type="checkbox" checked={checked} onChange={() => {
        onChange(checked ? selected.filter(item => categoryKey(item) !== key) : [...selected, value]);
        if (checked && !expanded && !starterKeys.has(key)) {
          // Removing a selected extra also removes its checkbox from the collapsed
          // list. Keep keyboard focus in the picker instead of dropping to body.
          requestAnimationFrame(() => (expansionButton.current ?? clearButton.current)?.focus());
        }
      }} />
      <span>{categoryLabel(value)}</span>
    </label>;
  };
  const picker = <fieldset className="category-picker" aria-describedby={`${id}-count`}>
    <legend>{label}</legend>
    <div className="category-picker-heading">
      <span className="category-picker-caption">Common categories</span>
      <span id={`${id}-count`} className="category-picker-count" aria-live="polite">
        {selectedKeys.size ? `${selectedKeys.size} selected` : 'All categories'}
      </span>
    </div>
    {!ordered.length && <p className="helper">No categories in this source yet.</p>}
    <div className="category-choices">{starters.map(checkbox)}</div>
    <div id={`${id}-extra`}>
      {expanded ? <div className="category-choices category-extra">{extras.map(checkbox)}</div>
        : !!selectedExtras.length && <div className="category-extra">
          <span className="category-picker-caption">Also selected</span>
          <div className="category-choices">{selectedExtras.map(checkbox)}</div>
        </div>}
    </div>
    <div className="category-picker-actions">
      {!!extras.length && <button ref={expansionButton} type="button" className="text-button"
        aria-expanded={expanded} aria-controls={`${id}-extra`} onClick={() => setExpanded(value => !value)}>
        {expanded ? 'Show fewer categories' : hiddenCount ? `Show more categories (${hiddenCount})` : 'Show all categories'}
      </button>}
      <button ref={clearButton} type="button" className="text-button" aria-disabled={!selectedKeys.size}
        onClick={() => { if (selectedKeys.size) onChange([]); }}>Clear categories</button>
      <label className="category-match-label">
        Match
        <select aria-label={`${label} matching`} value={match}
          onChange={event => onMatchChange(event.target.value as 'any' | 'all')}>
          <option value="any">Match any</option>
          <option value="all">Match all</option>
        </select>
      </label>
      <details className="category-matching-help">
        <summary>How matching works</summary>
        <p>Match any accepts any selected genre; Match all requires every selected genre. Show types match separately using the same rule. When both are selected, a title must match the genres and the show types.</p>
      </details>
    </div>
  </fieldset>;
  if (!collapsible) return picker;
  return <div className="catalog-category-filter">
    <div className="category-filter-bar">
      <button ref={disclosure} className="button secondary small" type="button" aria-expanded={open}
        aria-controls={`${id}-picker`} onClick={() => setOpen(value => !value)}>
        Categories{selectedKeys.size ? ` · ${selectedKeys.size} selected` : ''}
      </button>
      {!open && !!selectedKeys.size && <>
        <span className="category-picker-caption">{match === 'all' ? 'Match all' : 'Match any'}</span>
        {selected.slice(0, 3).map(value => <button type="button" className="category-selected-chip" key={categoryKey(value)}
          aria-label={`Remove category ${categoryLabel(value)}`} onClick={() => {
            onChange(selected.filter(item => categoryKey(item) !== categoryKey(value)));
            requestAnimationFrame(() => disclosure.current?.focus());
          }}><span>{categoryLabel(value)}</span><span aria-hidden="true">×</span></button>)}
        {selected.length > 3 && <button type="button" className="text-button" onClick={() => {
          setOpen(true); requestAnimationFrame(() => disclosure.current?.focus());
        }}>{selected.length - 3} more selected</button>}
      </>}
    </div>
    <div id={`${id}-picker`} hidden={!open}>{picker}</div>
  </div>;
}
