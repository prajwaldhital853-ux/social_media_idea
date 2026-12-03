'use client';

import { forwardRef, useEffect, useId, useRef, useState } from 'react';
import { useApp } from '@/lib/AppContext';
import { findCity, suggestCities } from '@/lib/cities';

interface CityPickerProps {
  /** Whatever is typed, held by the caller: a half-typed name is not an answer yet. */
  text: string;
  onText: (next: string) => void;
  /** A name out of the list, written the way the list writes it. The only way a city travels. */
  onPick: (name: string) => void;
  /** Places already named, so a payer is not offered a city they have chosen. */
  exclude?: string[];
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  ariaLabel?: string;
  describedBy?: string;
  invalid?: boolean;
  maxLength?: number;
  id?: string;
}

/**
 * A city box that can only be answered with a real Nepali city.
 *
 * Typing narrows a list under the box, and a name reaches the caller only through
 * that list, Enter on the highlighted row, or a spelling that turns out to be exact.
 * It exists because a promotion aimed at "Kathmandu" and one aimed at "ktm" are not
 * the same campaign written twice, they are one campaign that reaches nobody — and
 * because a member whose city is spelled their own way is invisible to every payer.
 */
const CityPicker = forwardRef<HTMLInputElement, CityPickerProps>(function CityPicker(
  { text, onText, onPick, exclude = [], placeholder, className = '', inputClassName = '',
    ariaLabel, describedBy, invalid, maxLength = 40, id },
  ref,
) {
  const { t } = useApp();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const matches = suggestCities(text, exclude);

  useEffect(() => () => { if (closing.current) clearTimeout(closing.current); }, []);

  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, []);

  // The caller owns what the box is left holding: a profile keeps the name it picked,
  // a campaign list empties the box and puts the name in its chips instead.
  const pick = (name: string) => {
    if (closing.current) clearTimeout(closing.current);
    onPick(name);
    setOpen(false);
    setAt(-1);
  };

  const show = () => {
    if (closing.current) clearTimeout(closing.current);
    setOpen(true);
    setAt(-1);
  };

  return (
    <div className={`city-pick${className ? ` ${className}` : ''}`} ref={box}>
      <input
        ref={ref}
        id={id}
        type="text"
        className={inputClassName}
        value={text}
        maxLength={maxLength}
        autoComplete="off"
        role="combobox"
        aria-expanded={open && matches.length > 0}
        aria-controls={listId}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        placeholder={placeholder}
        onChange={e => { onText(e.target.value); show(); }}
        onFocus={show}
        onBlur={() => {
          // Held open a moment past the blur so a tap on a row still arrives; a
          // finger leaves the box before its click is through.
          if (closing.current) clearTimeout(closing.current);
          closing.current = setTimeout(() => setOpen(false), 180);
          const exact = findCity(text);
          // A name that happens to be spelled right is an answer, whatever the reader
          // meant by typing it and walking away.
          if (exact && exact !== text) pick(exact);
        }}
        onKeyDown={e => {
          if (e.key === 'Escape') { setOpen(false); setAt(-1); return; }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!matches.length) return;
            e.preventDefault();
            if (closing.current) clearTimeout(closing.current);
            setOpen(true);
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setAt(prev => (prev < 0
              ? (step > 0 ? 0 : matches.length - 1)
              : (prev + step + matches.length) % matches.length));
            return;
          }
          if (e.key !== 'Enter') return;
          // A name that is already exact commits on its own; otherwise Enter takes the
          // row the reader is standing on. Either way the form is not submitted, because
          // a city nobody can find is a worse answer than a form that stays open.
          e.preventDefault();
          const named = findCity(text) || matches[Math.max(0, at)];
          if (named) pick(named);
        }}
      />
      {open && (matches.length > 0 ? (
        <ul className="city-pick-list" id={listId} role="listbox">
          {matches.map((name, i) => (
            <li
              key={name}
              role="option"
              aria-selected={i === at}
              className={i === at ? 'on' : ''}
              // A mouse is taken on the way down: it lifts the focus out of the box
              // first, and the list would be gone before the click ever landed. A finger
              // is taken on the click instead, so dragging the list scrolls it rather than
              // choosing whichever name happened to sit under the thumb.
              onPointerDown={e => {
                if (e.pointerType === 'mouse') { e.preventDefault(); pick(name); }
              }}
              onClick={() => pick(name)}
              onPointerEnter={() => setAt(i)}
            >
              {name}
            </li>
          ))}
        </ul>
      ) : text.trim() ? (
        <p className="city-pick-none" role="status">{t('cityNoMatch')}</p>
      ) : null)}
    </div>
  );
});

export default CityPicker;
