import { useEffect, useState } from 'react';

export function usePaymentTimeLeft(expiresAt) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!expiresAt) return undefined;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  const deadline = Date.parse(expiresAt);
  if (!Number.isFinite(deadline)) return null;
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return {
    expired: seconds === 0,
    label: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
  };
}
