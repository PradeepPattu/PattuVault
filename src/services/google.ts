import { GoogleSignin, isErrorWithCode, statusCodes } from '@react-native-google-signin/google-signin';
import { KEYS, secure } from './secure';
import { withoutLock } from './security';

export const CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID ?? '';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
export const APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const DRIVE_SCOPES = [DRIVE_SCOPE, APPDATA_SCOPE];

export class ReauthError extends Error {
  accountId: string;
  constructor(accountId: string) {
    super('Google access expired for this account. Reconnect it to continue.');
    this.accountId = accountId;
  }
}

export interface GoogleIdentity { id: string; email: string; name?: string; picture?: string }

export const googleConfigured = () => CLIENT_ID.length > 10;

let nativeAuthQueue: Promise<void> = Promise.resolve();
const cache = new Map<string, { token: string; exp: number }>();
const inflight = new Map<string, Promise<string>>();
const accountGenerations = new Map<string, number>();
const disconnectedAccounts = new Set<string>();
const disconnectingAccounts = new Map<string, Promise<DisconnectResult>>();

export interface DisconnectResult {
  localCredentialsRemoved: boolean;
  remoteRevoked: boolean;
  warning?: string;
}

function generationOf(accountId: string) {
  return accountGenerations.get(accountId) ?? 0;
}

function assertConnected(accountId: string, generation?: number) {
  if (disconnectedAccounts.has(accountId) || (generation !== undefined && generationOf(accountId) !== generation)) {
    throw new ReauthError(accountId);
  }
}

export function assertAccountConnected(accountId: string) {
  assertConnected(accountId);
}

function serializeNativeAuth<T>(action: () => Promise<T>): Promise<T> {
  const result = nativeAuthQueue.then(action);
  nativeAuthQueue = result.then(() => undefined, () => undefined);
  return result;
}

function configureNativeGoogle(accountName?: string) {
  GoogleSignin.configure({ scopes: DRIVE_SCOPES, accountName });
}

function hasDriveScopes(scopes: string[]) {
  return DRIVE_SCOPES.every((scope) => scopes.includes(scope));
}

/** Opens Google's native Android account chooser. */
export async function signInWithGoogle(): Promise<GoogleIdentity | null> {
  if (!googleConfigured()) throw new Error('Google sign-in is not configured. Follow docs/SETUP.md and set EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID.');
  return serializeNativeAuth(async () => {
    configureNativeGoogle();
    return withoutLock(async () => {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      // Google Sign-In keeps one active native session. Sign out of that
      // session (without revoking OAuth grants) so Android shows the
      // account chooser and the user can add a different Google account.
      await GoogleSignin.signOut().catch(() => {});
      const result = await GoogleSignin.signIn();
      if (result.type !== 'success') return null;

      let user = result.data;
      if (!hasDriveScopes(user.scopes)) {
        const scopeResult = await GoogleSignin.addScopes({ scopes: DRIVE_SCOPES });
        if (!scopeResult || scopeResult.type !== 'success') {
          throw new Error('Google Drive permission was not granted. Sign in again and allow all requested permissions.');
        }
        user = scopeResult.data;
      }
      if (!hasDriveScopes(user.scopes)) {
        throw new Error('Google Drive permission was not granted. Sign in again and allow all requested permissions.');
      }

      const tokens = await GoogleSignin.getTokens();
      if (!tokens.accessToken) throw new Error('Google did not return an access token.');
      const { id, email, name, photo } = user.user;
      if (disconnectingAccounts.has(id)) throw new Error('This Google account is being disconnected. Try connecting it again in a moment.');
      await secure.set(KEYS.googleAccount(id), email);
      if (disconnectingAccounts.has(id)) throw new Error('This Google account is being disconnected. Try connecting it again in a moment.');
      accountGenerations.set(id, generationOf(id) + 1);
      disconnectedAccounts.delete(id);
      cache.set(id, { token: tokens.accessToken, exp: Date.now() + 50 * 60 * 1000 });
      return { id, email, name: name ?? undefined, picture: photo ?? undefined };
    });
  });
}

export async function invalidateToken(accountId: string) {
  assertConnected(accountId);
  const hit = cache.get(accountId);
  cache.delete(accountId);
  const nativeEmail = await secure.get(KEYS.googleAccount(accountId));
  if (!hit || !nativeEmail) return;
  await serializeNativeAuth(async () => {
    assertConnected(accountId);
    configureNativeGoogle(nativeEmail);
    await GoogleSignin.clearCachedAccessToken(hit.token);
  });
}

export async function getAccessToken(accountId: string): Promise<string> {
  assertConnected(accountId);
  const hit = cache.get(accountId);
  if (hit && hit.exp - Date.now() > 60_000) return hit.token;
  const pending = inflight.get(accountId);
  if (pending) return pending;
  const generation = generationOf(accountId);
  let p: Promise<string>;
  p = (async () => {
    const nativeEmail = await secure.get(KEYS.googleAccount(accountId));
    assertConnected(accountId, generation);
    if (nativeEmail) {
      const token = await serializeNativeAuth(() => withoutLock(async () => {
        assertConnected(accountId, generation);
        configureNativeGoogle(nativeEmail);
        const signedIn = await GoogleSignin.signInSilently().catch((error: unknown) => {
          if (isErrorWithCode(error) && error.code === statusCodes.SIGN_IN_REQUIRED) {
            throw new ReauthError(accountId);
          }
          throw error;
        });
        if (signedIn.type !== 'success' || signedIn.data.user.id !== accountId || !hasDriveScopes(signedIn.data.scopes)) {
          throw new ReauthError(accountId);
        }
        const tokens = await GoogleSignin.getTokens();
        if (!tokens.accessToken) throw new Error('Google did not return an access token.');
        return tokens.accessToken;
      }));
      assertConnected(accountId, generation);
      cache.set(accountId, { token, exp: Date.now() + 50 * 60 * 1000 });
      return token;
    }

    const refresh = await secure.get(KEYS.refresh(accountId));
    assertConnected(accountId, generation);
    if (!refresh) throw new ReauthError(accountId);
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `client_id=${encodeURIComponent(CLIENT_ID)}&grant_type=refresh_token&refresh_token=${encodeURIComponent(refresh)}`,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data?.error === 'invalid_grant') throw new ReauthError(accountId);
      throw new Error(data?.error_description || 'Could not refresh Google access.');
    }
    assertConnected(accountId, generation);
    cache.set(accountId, { token: data.access_token, exp: Date.now() + Number(data.expires_in ?? 3000) * 1000 });
    return data.access_token as string;
  })().finally(() => { if (inflight.get(accountId) === p) inflight.delete(accountId); });
  inflight.set(accountId, p);
  return p;
}

export function disconnectAccount(accountId: string): Promise<DisconnectResult> {
  const current = disconnectingAccounts.get(accountId);
  if (current) return current;
  disconnectedAccounts.add(accountId);
  accountGenerations.set(accountId, generationOf(accountId) + 1);
  cache.delete(accountId);
  inflight.delete(accountId);
  let pending: Promise<DisconnectResult>;
  pending = revokeAndDisconnect(accountId).finally(() => {
    if (disconnectingAccounts.get(accountId) === pending) disconnectingAccounts.delete(accountId);
  });
  disconnectingAccounts.set(accountId, pending);
  return pending;
}

async function revokeAndDisconnect(accountId: string): Promise<DisconnectResult> {
  const credentials = await serializeNativeAuth(async () => {
    const localErrors: string[] = [];
    const [refreshResult, emailResult] = await Promise.allSettled([
      secure.get(KEYS.refresh(accountId)),
      secure.get(KEYS.googleAccount(accountId)),
    ]);
    const refresh = refreshResult.status === 'fulfilled' ? refreshResult.value : null;
    const nativeEmail = emailResult.status === 'fulfilled' ? emailResult.value : null;
    if (refreshResult.status === 'rejected' || emailResult.status === 'rejected') localErrors.push('Could not read all local Google credentials.');
    const removals = await Promise.allSettled([secure.del(KEYS.refresh(accountId)), secure.del(KEYS.googleAccount(accountId))]);
    if (removals.some((result) => result.status === 'rejected')) localErrors.push('Some local Google credentials could not be removed.');
    if (!nativeEmail) return { refresh, localErrors, nativeAttempted: false, nativeSucceeded: false };
    try {
      await withoutLock(async () => {
        configureNativeGoogle(nativeEmail);
        const signedIn = await GoogleSignin.signInSilently();
        if (signedIn.type !== 'success' || signedIn.data.user.id !== accountId) {
          throw new Error('The saved Google account is not available for silent revocation.');
        }
        await GoogleSignin.revokeAccess();
      });
      return { refresh, localErrors, nativeAttempted: true, nativeSucceeded: true };
    } catch {
      return { refresh, localErrors, nativeAttempted: true, nativeSucceeded: false };
    }
  });

  const remoteErrors: string[] = [];
  if (credentials.nativeAttempted && !credentials.nativeSucceeded) {
    remoteErrors.push('Could not confirm revocation of this account through native Google Sign-In.');
  }
  let attempts = Number(credentials.nativeAttempted);
  if (credentials.refresh) {
    attempts++;
    try {
      const response = await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `token=${encodeURIComponent(credentials.refresh)}`,
      });
      if (!response.ok) remoteErrors.push('Google did not confirm revocation of the saved OAuth grant.');
    } catch {
      remoteErrors.push('Could not reach Google to revoke the saved OAuth grant.');
    }
  }
  if (!attempts) remoteErrors.push('No saved revocation credential was available.');

  const warning = [
    ...credentials.localErrors,
    ...(remoteErrors.length ? [remoteErrors.join(' ')] : []),
  ].join(' ');
  return {
    localCredentialsRemoved: credentials.localErrors.length === 0,
    remoteRevoked: attempts > 0 && remoteErrors.length === 0,
    ...(warning ? { warning } : {}),
  };
}
