/** Dark or light, kept on the device. */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type Scheme = 'dark' | 'light';

export type Colors = {
  bg: string;
  panel: string;
  text: string;
  sub: string;
  row: string;
  rowPressed: string;
  border: string;
  bar: string;
};

const DARK: Colors = {
  bg: '#000000', panel: '#0B0B0B', text: '#F4F4F5', sub: '#8E8E93',
  row: '#1C1C1E', rowPressed: '#232326', border: '#26262A', bar: '#1C1C1E',
};

const LIGHT: Colors = {
  bg: '#F2F2F7', panel: '#FFFFFF', text: '#111114', sub: '#6B6B70',
  row: '#FFFFFF', rowPressed: '#E9E9EE', border: '#D8D8DE', bar: '#FFFFFF',
};

const KEY = 'zen.theme.v1';

type ThemeState = { scheme: Scheme; setScheme: (next: Scheme) => void; c: Colors };

const ThemeContext = createContext<ThemeState | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [scheme, setSchemeState] = useState<Scheme>('dark');

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then(value => { if (value === 'light' || value === 'dark') setSchemeState(value); })
      .catch(() => undefined);
  }, []);

  const setScheme = useCallback((next: Scheme) => {
    setSchemeState(next);
    AsyncStorage.setItem(KEY, next).catch(() => undefined);
  }, []);

  const value = useMemo<ThemeState>(() => ({ scheme, setScheme, c: scheme === 'light' ? LIGHT : DARK }), [scheme, setScheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used inside ThemeProvider');
  return value;
}
