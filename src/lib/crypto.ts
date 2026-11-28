import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as ExpoCrypto from 'expo-crypto';
import { fromB64, toB64, utf8Decode, utf8Encode } from './bytes';

/** Cryptographically secure random bytes from the OS (never Math.random). */
export const randomBytes = (n: number): Uint8Array => ExpoCrypto.getRandomBytes(n);

export const newKeyB64 = () => toB64(randomBytes(32));

// JS key stretching is slow on Hermes (no JIT). 50k keeps restore to a few seconds; the derived key is
// stored once in SecureStore so normal backups never re-derive it.
export const KDF_ITERATIONS = 50_000;
export const yieldUI = () => new Promise<void>((r) => setTimeout(r, 80));

export async function deriveKey(secret: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  await yieldUI(); // let the "please wait" UI paint before the JS thread is busy
  return pbkdf2(sha256, utf8Encode(secret), salt, { c: iterations, dkLen: 32 });
}

export interface BackupKey { salt: string; it: number; key: string }

export async function makeBackupKey(passphrase: string): Promise<BackupKey> {
  const salt = randomBytes(16);
  const key = await deriveKey(passphrase, salt, KDF_ITERATIONS);
  return { salt: toB64(salt), it: KDF_ITERATIONS, key: toB64(key) };
}

export function sealWithBackupKey(data: unknown, bk: BackupKey): string {
  const nonce = randomBytes(24);
  const ct = xchacha20poly1305(fromB64(bk.key), nonce).encrypt(utf8Encode(JSON.stringify(data)));
  return JSON.stringify({ app: 'PattuVault', v: 2, kdf: 'pbkdf2-sha256', it: bk.it, salt: bk.salt, nonce: toB64(nonce), ct: toB64(ct) });
}

export class WrongPassphraseError extends Error {
  constructor() { super('Wrong backup password, or the backup file is damaged.'); }
}

export async function openWithPassphrase<T>(envelope: string, passphrase: string): Promise<{ data: T; bk: BackupKey }> {
  let env: any;
  try { env = JSON.parse(envelope); } catch { throw new Error('This is not a PattuVault backup file.'); }
  if (env?.app !== 'PattuVault' || env.v !== 2) throw new Error('Unsupported backup version.');
  const key = await deriveKey(passphrase, fromB64(env.salt), Number(env.it));
  try {
    const plain = xchacha20poly1305(key, fromB64(env.nonce)).decrypt(fromB64(env.ct));
    return { data: JSON.parse(utf8Decode(plain)) as T, bk: { salt: env.salt, it: Number(env.it), key: toB64(key) } };
  } catch { throw new WrongPassphraseError(); }
}

/** Fast at-rest encryption with the device-bound data key (kept in SecureStore). */
export function sealWithKey(data: unknown, keyB64: string): string {
  const nonce = randomBytes(24);
  const ct = xchacha20poly1305(fromB64(keyB64), nonce).encrypt(utf8Encode(JSON.stringify(data)));
  return JSON.stringify({ n: toB64(nonce), c: toB64(ct) });
}
export function openWithKey<T>(blob: string, keyB64: string): T {
  const { n, c } = JSON.parse(blob);
  return JSON.parse(utf8Decode(xchacha20poly1305(fromB64(keyB64), fromB64(n)).decrypt(fromB64(c)))) as T;
}

export const uid = (): string => toB64(randomBytes(12)).replace(/[+/=]/g, 'x');

/** Unbiased random int in [0, max). */
function randInt(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max;
  for (;;) {
    const b = randomBytes(4);
    const v = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    if (v < limit) return v % max;
  }
}

export interface PwOptions { length: number; upper: boolean; digits: boolean; symbols: boolean }
export function generatePassword(o: PwOptions): string {
  const sets = ['abcdefghijkmnopqrstuvwxyz'];
  if (o.upper) sets.push('ABCDEFGHJKLMNPQRSTUVWXYZ');
  if (o.digits) sets.push('23456789');
  if (o.symbols) sets.push('!@#$%^&*-_=+?');
  const all = sets.join('');
  const out = sets.map((s) => s[randInt(s.length)]);
  while (out.length < o.length) out.push(all[randInt(all.length)]);
  for (let i = out.length - 1; i > 0; i--) { const j = randInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join('');
}

export function passwordStrength(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/\d/.test(pw)) pool += 10;
  if (/[^A-Za-z0-9]/.test(pw)) pool += 32;
  const bits = pw.length * Math.log2(Math.max(pool, 1));
  const score = bits < 28 ? 0 : bits < 40 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  return { score: score as 0 | 1 | 2 | 3 | 4, label: ['Very weak', 'Weak', 'Okay', 'Strong', 'Excellent'][score] };
}

export { sha256 };
