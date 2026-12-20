import { useEffect, useState, useRef, lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE } from '../../services/api';
import { useSocket } from '../../hooks/useSocket';
import KioskExitFlow from './KioskExitFlow';
import KioskSecurityLockScreen, { useKioskGateLock } from '../../components/kiosk/KioskSecurityLockScreen';

const LazyKioskEntryFlow = lazy(() => import('../Kiosk/KioskEntryFlow'));

export default function KioskOutFlow({ assignedGate = 'EXIT_1', basePath = '/kiosk-out', isTidalReversed = false }) {
  const navigate = useNavigate();
  const socket = useSocket();
  const { isUnlocked, checking } = useKioskGateLock();
  const [laneMode, setLaneMode] = useState('STANDARD');
  const currentModeRef = useRef('STANDARD');

  // Lắng nghe chế độ làn (Tidal Flow) nếu đây là Kiosk gốc
  useEffect(() => {
    if (isTidalReversed) return;

    const handleModeUpdate = (newMode) => {
      if (!newMode || newMode === currentModeRef.current) return;
      currentModeRef.current = newMode;
      setLaneMode(newMode);
      setTimeout(() => {
        navigate(basePath, { replace: true });
      }, 0);
    };

    const fetchLaneMode = () => {
      fetch(`${API_BASE}/iot/lane-mode`, { cache: 'no-store' })
        .then((res) => res.json())
        .then((data) => {
          if (data?.mode) handleModeUpdate(data.mode);
        })
        .catch(() => {});
    };

    fetchLaneMode();
    const pollInterval = setInterval(fetchLaneMode, 5000);

    const onLaneModeChanged = (data) => handleModeUpdate(data?.mode);
    if (socket) {
      socket.on('gate:lane_mode_changed', onLaneModeChanged);
    }

    let channel = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('valo_gate_channel');
        channel.onmessage = (e) => {
          if (e.data?.type === 'LANE_MODE_CHANGED') {
            handleModeUpdate(e.data.mode);
          }
        };
      } catch (_) {}
    }

    return () => {
      clearInterval(pollInterval);
      if (socket) socket.off('gate:lane_mode_changed', onLaneModeChanged);
      if (channel) channel.close();
    };
  }, [socket, isTidalReversed, basePath, navigate]);

  if (!isUnlocked) {
    return <KioskSecurityLockScreen checking={checking} gateLabel={`GATE ${assignedGate}`} />;
  }

  // Nếu bãi xe đang ở chế độ Cao điểm Vào (PEAK_ENTRY) hoặc Hoán đổi (SWAPPED / 1 OUT / 1 IN)
  // và màn hình này là Cổng Phải (EXIT_1 đảo chiều): tự động chuyển sang luồng Kiosk Vào gắn với EXIT_1
  if (!isTidalReversed && (laneMode === 'PEAK_ENTRY' || laneMode === 'SWAPPED')) {
    return (
      <Suspense fallback={<div className="w-screen h-screen bg-[#0a0a0a] flex items-center justify-center text-white font-bold">Loading Tidal Flow...</div>}>
        <LazyKioskEntryFlow
          assignedGate={assignedGate}
          basePath={basePath}
          isTidalReversed={true}
        />
      </Suspense>
    );
  }

  return <KioskExitFlow assignedGate={assignedGate} basePath={basePath} isTidalReversed={isTidalReversed} />;
}
