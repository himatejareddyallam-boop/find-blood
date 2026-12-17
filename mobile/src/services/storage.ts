import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { AnonymousSession } from '../core/types';

const SESSION_KEY = 'find_blood_anon_session_v1';
const THEME_KEY = 'find_blood_theme_v1';

let memoryFallback: string | null = null;
let themeMemoryFallback: string | null = null;

export type ThemeMode = 'light' | 'dark';

export async function saveThemeMode(mode: ThemeMode): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.setItem(THEME_KEY, mode);
    } catch {
      themeMemoryFallback = mode;
    }
    return;
  }
  await SecureStore.setItemAsync(THEME_KEY, mode);
}

export async function loadThemeMode(): Promise<ThemeMode | null> {
  let raw: string | null = null;
  if (Platform.OS === 'web') {
    try {
      raw = globalThis.localStorage?.getItem(THEME_KEY) ?? themeMemoryFallback;
    } catch {
      raw = themeMemoryFallback;
    }
  } else {
    raw = await SecureStore.getItemAsync(THEME_KEY);
  }
  return raw === 'dark' || raw === 'light' ? raw : null;
}

export async function saveAnonymousSession(session: AnonymousSession): Promise<void> {
  const payload = JSON.stringify(session);
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.setItem(SESSION_KEY, payload);
    } catch {
      memoryFallback = payload;
    }
    return;
  }
  await SecureStore.setItemAsync(SESSION_KEY, payload);
}

export async function loadAnonymousSession(): Promise<AnonymousSession | null> {
  let raw: string | null = null;
  if (Platform.OS === 'web') {
    try {
      raw = globalThis.localStorage?.getItem(SESSION_KEY) ?? memoryFallback;
    } catch {
      raw = memoryFallback;
    }
  } else {
    raw = await SecureStore.getItemAsync(SESSION_KEY);
  }

  if (!raw) return null;
  try {
    return JSON.parse(raw) as AnonymousSession;
  } catch {
    return null;
  }
}

export async function clearAnonymousSession(): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.removeItem(SESSION_KEY);
    } catch {
      memoryFallback = null;
    }
    return;
  }
  await SecureStore.deleteItemAsync(SESSION_KEY);
}
