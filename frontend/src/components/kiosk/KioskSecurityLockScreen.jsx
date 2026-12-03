import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { API_BASE } from '../../services/api';
import { useSocket } from '../../hooks/useSocket';
import logoFullImg from '../../assets/images/logo-full.png';

/**
 * Màn hình khóa bảo mật Kiosk:
 * Chỉ mở khóa Kiosk In & Kiosk Out khi có ít nhất 1 Staff đã đăng nhập
 * và đang bật Camera Gate Control (hoặc đang chạy nền trong phiên Staff).
 */
export function useKioskGateLock() {
  const socket = useSocket();
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;

    fetch(`${API_BASE}/iot/kiosk-lock-status`)
      .then((res) => res.json())
      .then((data) => {
        if (active && typeof data?.unlocked === 'boolean') {
          setIsUnlocked(data.unlocked);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setChecking(false);
      });

    if (socket) {
      const handleGateStatus = (data) => {
        if (typeof data?.unlocked === 'boolean') {
          setIsUnlocked(data.unlocked);
          setChecking(false);
        }
      };
      socket.on('kiosk:gate_status', handleGateStatus);
      return () => {
        active = false;
        socket.off('kiosk:gate_status', handleGateStatus);
      };
    }

    return () => {
      active = false;
    };
  }, [socket]);

  return { isUnlocked, checking };
}

export default function KioskSecurityLockScreen({ checking = false }) {
  return (
    <div className="fixed inset-0 z-[9999] bg-[#070b12] flex flex-col items-center justify-center p-8 text-center select-none font-sans">
      <div className="max-w-md w-full bg-[#0f1623] border border-white/10 rounded-3xl p-10 shadow-2xl flex flex-col items-center">
        <img
          src={logoFullImg}
          alt="ValoParking"
          className="h-24 w-auto object-contain mb-6 select-none"
        />

        <div className="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-5">
          <Lock size={30} />
        </div>

        <h1 className="text-2xl font-black text-white tracking-tight mb-3">
          {checking ? 'Checking Gate Status...' : 'Kiosk Temporarily Unavailable'}
        </h1>

        <p className="text-slate-400 text-sm leading-relaxed mb-6">
          This kiosk terminal is currently locked. Please wait until the gate system is activated.
        </p>

        <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
          <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
          <span>Waiting for gate activation...</span>
        </div>
      </div>
    </div>
  );
}
