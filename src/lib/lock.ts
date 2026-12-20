/**
 * App lock. This is a privacy screen, not encryption: it stops someone who
 * picks up an unlocked phone from opening the app. The PIN is stored only as
 * a salted SHA-256 hash.
 */
import { Capacitor } from '@capacitor/core';
import type { Repo } from '../db/repo';

const enc = new TextEncoder();

export async function hashPin(pin: string, salt: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(`${salt}:${pin}`));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export const validPin = (pin: string) => /^\d{4,6}$/.test(pin);

export async function setPin(repo: Repo, pin: string | null) {
  if (pin === null) {
    await repo.settings.set('pinHash', null);
    await repo.settings.set('biometricUnlock', false);
    return;
  }
  if (!validPin(pin)) throw new Error('PIN must be 4–6 digits');
  const salt = crypto.randomUUID();
  await repo.settings.set('pinSalt', salt);
  await repo.settings.set('pinHash', await hashPin(pin, salt));
}

export async function checkPin(repo: Repo, pin: string): Promise<boolean> {
  const s = await repo.settings.get();
  if (!s.pinHash) return true;
  return (await hashPin(pin, s.pinSalt)) === s.pinHash;
}

export async function biometricAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
    return (await NativeBiometric.isAvailable()).isAvailable;
  } catch {
    return false;
  }
}

/** Show the system fingerprint/face prompt. Resolves true on success. */
export async function biometricUnlock(): Promise<boolean> {
  try {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
    await NativeBiometric.verifyIdentity({ title: 'Unlock Expense Tracker', reason: 'Unlock your expenses', negativeButtonText: 'Use PIN' });
    return true;
  } catch {
    return false;
  }
}
