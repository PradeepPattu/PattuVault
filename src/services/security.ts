import * as LocalAuthentication from 'expo-local-authentication';
import { fromB64, toB64 } from '../lib/bytes';
import { deriveKey, randomBytes } from '../lib/crypto';
import { KEYS, secure } from './secure';

// The lockout and hardware-backed SecureStore protect the low-entropy numeric PIN.
const PIN_ITERATIONS = 2_000;
export type PinLength = 4 | 6;
export const NEW_PIN_LENGTH: PinLength = 4;

export async function savePin(pin: string) {
  if (!/^(?:\d{4}|\d{6})$/.test(pin)) throw new Error('The app PIN must contain exactly four or six digits.');
  const salt = randomBytes(16);
  const hash = await deriveKey(pin, salt, PIN_ITERATIONS);
  await secure.set(KEYS.pin, JSON.stringify({ s: toB64(salt), h: toB64(hash), it: PIN_ITERATIONS, length: pin.length }));
  await secure.del(KEYS.lock);
}

export const hasPin = async () => !!(await secure.get(KEYS.pin));

export async function pinLength(): Promise<PinLength> {
  const raw = await secure.get(KEYS.pin);
  if (!raw) return NEW_PIN_LENGTH;
  try {
    const stored = JSON.parse(raw).length;
    return stored === 4 || stored === 6 ? stored : NEW_PIN_LENGTH;
  } catch {
    return NEW_PIN_LENGTH;
  }
}

type Lockout = { fails: number; until: number };
async function readLockout(): Promise<Lockout> {
  try { return JSON.parse((await secure.get(KEYS.lock)) || '') as Lockout; } catch { return { fails: 0, until: 0 }; }
}

export async function lockoutRemainingMs(): Promise<number> {
  const l = await readLockout();
  return Math.max(0, l.until - Date.now());
}

export type PinResult = { ok: true } | { ok: false; lockedMs: number; attemptsLeft: number };

export async function verifyPin(pin: string): Promise<PinResult> {
  const lock = await readLockout();
  if (lock.until > Date.now()) return { ok: false, lockedMs: lock.until - Date.now(), attemptsLeft: 0 };
  const raw = await secure.get(KEYS.pin);
  if (!raw) return { ok: false, lockedMs: 0, attemptsLeft: 0 };
  const { s, h, it } = JSON.parse(raw);
  const got = await deriveKey(pin, fromB64(s), it);
  const want = fromB64(h);
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ (want[i] ?? 0);
  if (diff === 0) {
    await secure.del(KEYS.lock);
    if (it > PIN_ITERATIONS) await savePin(pin).catch(() => {}); // upgrade hashes made with the old slow setting
    return { ok: true };
  }
  const fails = lock.fails + 1;
  // 5 free tries, then 30s, 60s, 2m, 4m ... capped at 15 minutes.
  const delay = fails >= 5 ? Math.min(30_000 * 2 ** (fails - 5), 900_000) : 0;
  await secure.set(KEYS.lock, JSON.stringify({ fails, until: delay ? Date.now() + delay : 0 }));
  return { ok: false, lockedMs: delay, attemptsLeft: Math.max(0, 5 - fails) };
}

export async function biometricAvailable(): Promise<boolean> {
  try { return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync()); }
  catch { return false; }
}

export async function biometricPrompt(reason: string): Promise<boolean> {
  try {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: reason, cancelLabel: 'Use PIN', disableDeviceFallback: true });
    return r.success;
  } catch { return false; }
}

// Opening the file picker / Google sign-in / share sheet sends the app to the background.
// Wrap those flows so they do not trigger the app lock.
let depth = 0;
export async function withoutLock<T>(fn: () => Promise<T>): Promise<T> {
  depth++;
  try { return await fn(); } finally { setTimeout(() => { depth = Math.max(0, depth - 1); }, 2000); }
}
export const isLockSuspended = () => depth > 0;
