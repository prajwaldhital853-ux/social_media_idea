'use client';

import { useState } from 'react';
import { useApp } from '@/lib/AppContext';
import { IC } from '@/lib/icons';
import { findCity } from '@/lib/cities';
import CityPicker from './CityPicker';

const LIMIT = 12;

interface CityTargetsProps {
  cities: string[];
  onChange: (next: string[]) => void;
}

/**
 * The cities a campaign is aimed at. Naming any of them makes this a hard filter —
 * people outside the list are never shown the card — so a half-typed name must never
 * be stored as if it were an answer. Nothing enters the list that the city book does
 * not know, and the list stays visible so a payer can see what they actually locked in.
 */
export default function CityTargets({ cities, onChange }: CityTargetsProps) {
  const { t } = useApp();
  const [text, setText] = useState('');
  const full = cities.length >= LIMIT;

  const add = (name: string) => {
    const city = findCity(name);
    setText('');
    if (!city || full) return;
    if (cities.some(c => c.toLowerCase() === city.toLowerCase())) return;
    onChange([...cities, city]);
  };

  return (
    <div className="promote-cities">
      <div className="promote-city-add">
        <CityPicker
          text={text}
          onText={setText}
          onPick={add}
          exclude={cities}
          placeholder={t('cityAdd')}
          ariaLabel={t('cities')}
          maxLength={40}
        />
        <button type="button" className="wallet-button" onClick={() => add(text)} disabled={!findCity(text) || full}>
          {t('addCity')}
        </button>
      </div>
      {cities.length > 0 && (
        <ul className="promote-city-list">
          {cities.map(name => (
            <li key={name.toLowerCase()}>
              <span>{name}</span>
              <button
                type="button"
                aria-label={`${t('remove')} ${name}`}
                onClick={() => onChange(cities.filter(c => c !== name))}
              >
                {IC.x}
              </button>
            </li>
          ))}
        </ul>
      )}
      <small className="promote-city-note">{cities.length ? t('citiesOnly') : t('cityMax', { n: LIMIT })}</small>
    </div>
  );
}
