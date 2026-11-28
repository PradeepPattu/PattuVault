import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useApp } from '../state/store';
import { backupToDrive, getStoredBackupKey } from './backup';

let running = false;

/** Backs up to the primary Google account's hidden app folder. Throws a readable error. */
export async function performBackup(): Promise<{ at: string; email: string }> {
  if (running) throw new Error('A backup is already running.');
  const s = useApp.getState();
  const account = s.accounts.find((a) => a.primary) ?? s.accounts[0];
  if (!account) throw new Error('Connect a Google account first.');
  if (account.needsReauth) throw new Error(`Reconnect ${account.email} first.`);
  const bk = await getStoredBackupKey();
  if (!bk) throw new Error('Set a backup password first.');
  running = true;
  try {
    const r = await backupToDrive(account, s.snapshot(), bk);
    useApp.getState().setLastBackup(r.at, account.email);
    return { at: r.at, email: account.email };
  } finally { running = false; }
}

/** Debounced automatic backup after data changes, plus when the app goes to background. */
export function useAutoBackup() {
  const revision = useApp((s) => s.revision);
  const auto = useApp((s) => s.settings.autoBackup);
  const phase = useApp((s) => s.phase);
  const doneRev = useRef(0);
  const rev = useRef(revision);
  rev.current = revision;

  useEffect(() => {
    if (!auto || phase !== 'ready' || revision === 0 || revision === doneRev.current) return;
    const t = setTimeout(() => {
      const target = rev.current;
      performBackup().then(() => { doneRev.current = target; }).catch(() => {});
    }, 45_000);
    return () => clearTimeout(t);
  }, [revision, auto, phase]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background' && auto && useApp.getState().phase === 'ready' && rev.current !== doneRev.current && rev.current > 0) {
        const target = rev.current;
        performBackup().then(() => { doneRev.current = target; }).catch(() => {});
      }
    });
    return () => sub.remove();
  }, [auto]);
}
