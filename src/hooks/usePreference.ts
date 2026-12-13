import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';

export function usePreference<T>(name: string, fallback: T) {
  const { user } = useAuth();
  const key = `flow:${user?.id}:${name}`;
  const [value, setValue] = useState<T>(() => {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; }
    catch { return fallback; }
  });
  function save(next: T) {
    setValue(next);
    localStorage.setItem(key, JSON.stringify(next));
  }
  return [value, save] as const;
}
