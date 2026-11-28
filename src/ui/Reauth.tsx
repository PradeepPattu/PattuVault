import React, { useCallback, useRef, useState } from 'react';
import { View } from 'react-native';
import { biometricPrompt, pinLength, verifyPin } from '../services/security';
import { useApp } from '../state/store';
import { useUI } from '../state/ui';
import { PinPad } from './Chrome';
import { Sheet } from './Sheet';
import { T } from './kit';

/** Asks for biometrics (or PIN) before revealing / copying a secret. Valid for 45 seconds. */
export function useReauth(): [() => Promise<boolean>, React.ReactNode] {
  const biometric = useApp((s) => s.settings.biometric);
  const toast = useUI((s) => s.showToast);
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [length, setLength] = useState(4);
  const [shake, setShake] = useState(0);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const until = useRef(0);

  React.useEffect(() => { pinLength().then(setLength).catch(() => setLength(4)); }, []);

  const finish = (ok: boolean) => { if (ok) until.current = Date.now() + 45_000; setOpen(false); setPin(''); resolver.current?.(ok); resolver.current = null; };

  const ask = useCallback(async () => {
    if (Date.now() < until.current) return true;
    if (biometric && (await biometricPrompt('Confirm it is you'))) { until.current = Date.now() + 45_000; return true; }
    setOpen(true);
    return new Promise<boolean>((res) => { resolver.current = res; });
  }, [biometric]);

  const check = async (v: string) => {
    setPin(v);
    if (v.length !== length) return;
    const r = await verifyPin(v);
    if (r.ok) return finish(true);
    setShake((s) => s + 1); setPin('');
    toast(r.lockedMs ? 'Too many attempts. Try later.' : 'Wrong PIN.', 'error');
  };

  const node = (
    <Sheet visible={open} onClose={() => finish(false)} title="Confirm it's you">
      <T v="small" style={{ marginBottom: 24 }}>Enter your PIN to continue.</T>
      <View style={{ alignItems: 'center', paddingBottom: 12 }}><PinPad value={pin} onChange={check} length={length} shake={shake} /></View>
    </Sheet>
  );
  return [ask, node];
}
