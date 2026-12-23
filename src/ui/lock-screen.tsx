import { useEffect, useState } from 'preact/hooks';
import { locked, useRepo } from '../state';
import { biometricUnlock, checkPin } from '../lib/lock';

const MAX_TRIES = 5;
const WAIT_MS = 30_000;

export function LockScreen() {
  const repo = useRepo();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const [waitUntil, setWaitUntil] = useState(0);
  const [bio, setBio] = useState(false);

  useEffect(() => {
    repo.settings.get().then(async s => {
      if (s.biometricUnlock) {
        setBio(true);
        if (await biometricUnlock()) locked.value = false;
      }
    });
  }, []);

  async function press(d: string) {
    if (Date.now() < waitUntil) return;
    const next = (pin + d).slice(0, 6);
    setPin(next);
    setError('');
    if (next.length < 4) return;
    if (await checkPin(repo, next)) {
      locked.value = false;
      return;
    }
    if (next.length === 6) {
      const t = tries + 1;
      setTries(t);
      setPin('');
      if (t >= MAX_TRIES) {
        setWaitUntil(Date.now() + WAIT_MS);
        setTries(0);
        setError('Too many attempts. Wait 30 seconds.');
      } else {
        setError('Wrong PIN');
      }
    }
  }

  /** PINs can be 4–6 digits: the OK button checks a short PIN explicitly. */
  async function submit() {
    if (pin.length < 4) return;
    if (await checkPin(repo, pin)) { locked.value = false; return; }
    const t = tries + 1;
    setTries(t);
    setPin('');
    if (t >= MAX_TRIES) { setWaitUntil(Date.now() + WAIT_MS); setTries(0); setError('Too many attempts. Wait 30 seconds.'); }
    else setError('Wrong PIN');
  }

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', bio ? 'bio' : '', '0', 'del'];
  return (
    <div class="lock" role="dialog" aria-modal="true" aria-label="App locked">
      <div class="lock-title">Enter PIN</div>
      <div class="pin-dots" aria-label={`${pin.length} digits entered`}>
        {Array.from({ length: 6 }, (_, i) => <i class={i < pin.length ? 'on' : ''} />)}
      </div>
      <div class="lock-error" role="alert">{error}</div>
      <div class="keypad">
        {keys.map(k => k === '' ? <span /> : (
          <button
            type="button"
            aria-label={k === 'del' ? 'Delete' : k === 'bio' ? 'Use fingerprint' : k}
            onClick={async () => {
              if (k === 'del') setPin(pin.slice(0, -1));
              else if (k === 'bio') { if (await biometricUnlock()) locked.value = false; }
              else press(k);
            }}
          >{k === 'del' ? '⌫' : k === 'bio' ? '☝' : k}</button>
        ))}
      </div>
      <button class="btn primary" disabled={pin.length < 4} onClick={submit}>Unlock</button>
    </div>
  );
}
