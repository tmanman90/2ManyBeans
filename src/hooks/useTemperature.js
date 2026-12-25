import { useContext, useMemo } from 'react';
import { UserPreferencesContext } from '../contexts/UserPreferencesContext.js';
import { formatTemperature, temperatureText, temperatureUnit } from '../lib/temperatureUnit.js';

// { unit, text, format }: the user's unit, recipe text shown in it, and one
// Celsius value shown in it.
export function useTemperature() {
  const unit = temperatureUnit(useContext(UserPreferencesContext)?.preferences);
  return useMemo(() => ({
    unit,
    text: (value) => temperatureText(value, unit),
    format: (celsius) => formatTemperature(celsius, unit),
  }), [unit]);
}
