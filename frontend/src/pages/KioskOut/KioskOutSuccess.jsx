import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, ShieldCheck, AlertTriangle } from 'lucide-react';
import { useSocket } from '../../hooks/useSocket';
import { API_BASE } from '../../services/api';

export default function KioskOutSuccess({ targetGate = 'EXIT_1', basePath = '/kiosk-out', onFinish }) {
  const navigate = useNavigate();
  const socket = useSocket();
  const mountTimeRef = useRef(0);
  const hasSeenOpenRef = useRef(false);
  const isRedirectingRef = useRef(false);
  const [passageTimedOut, setPassageTimedOut] = useState(false);

  useEffect(() => {
    mountTimeRef.current = Date.now();
    const activeGate = String(targetGate || 'EXIT_1').toUpperCase();
    const activeBasePath = basePath || '/kiosk-out';

    const handleDone = () => {
      if (isRedirectingRef.current) return;
      isRedirectingRef.current = true;
      try {
        onFinish?.();
      } catch (e) {
        console.error(e);
      } finally {
        navigate(activeBasePath, { replace: true });
      }
    };

    const processGateState = (gateData) => {
      if (!gateData || (gateData.gate && gateData.gate !== activeGate)) return;
      if (gateData.open || gateData.holdOpen) {
        hasSeenOpenRef.current = true;
        return;
      }
      const closedAfterMount = Boolean(gateData.forceClose)
        && Number(gateData.timestamp || 0) >= mountTimeRef.current;
      if (hasSeenOpenRef.current || closedAfterMount) {
        // Xe đi qua cảm biến chống kẹp và barrier đóng xuống hẳn -> lập tức quay về màn hình chính
        setPassageTimedOut(false);
        handleDone();
      }
    };

    // 1. Polling trạng thái đóng của Barrier theo cổng được gán
    const checkBarrier = async () => {
      try {
        const res = await fetch(`${API_BASE}/iot/barrier-status?gate=${activeGate}&_t=${Date.now()}`, {
          cache: 'no-store'
        });
        const data = await res.json();
        if (data.success && data.data) {
          processGateState(data.data);
        }
      } catch {
        // ignore
      }
    };

    // Initial check immediately
    checkBarrier();
    const interval = setInterval(checkBarrier, 300);

    // Cảnh báo quá 3 phút (180s) nếu xe vẫn chưa qua barrier
    const overdueTimer = setTimeout(() => {
      setPassageTimedOut(true);
      if (socket) {
        socket.emit('kiosk:passage_timeout_alert', {
          gate: activeGate,
          timestamp: Date.now(),
        });
      }
    }, 180000);

    // 2. Lắng nghe qua Socket.IO (chỉ nhận sự kiện của đúng cổng)
    const handleBarrierControl = (data) => {
      processGateState(data);
    };

    if (socket) {
      socket.on('gate:barrier_control', handleBarrierControl);
    }

    return () => {
      clearInterval(interval);
      clearTimeout(overdueTimer);
      if (socket) {
        socket.off('gate:barrier_control', handleBarrierControl);
      }
    };
  }, [onFinish, socket, targetGate, basePath, navigate]);

  return (
    <div className="w-full h-full flex flex-col items-center justify-center bg-black relative overflow-hidden">
      {/* Celebration background elements */}
      <div className="absolute inset-0 bg-yellow-500/10" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-yellow-500/20 blur-[100px] rounded-full" />
      
      <div className="z-10 flex flex-col items-center animate-float">
        <div className="w-32 h-32 bg-gradient-to-br from-yellow-400 to-yellow-600 rounded-full flex items-center justify-center mb-8 shadow-[0_0_50px_rgba(234,179,8,0.5)]">
          <CheckCircle2 size={80} className="text-black" />
        </div>
        
        <h1 className="text-5xl font-black text-white mb-4 tracking-wider text-center drop-shadow-lg">
          PAYMENT SUCCESSFUL
        </h1>
        
        <p className="text-xl text-yellow-400 font-semibold mb-8 flex items-center gap-2">
          <ShieldCheck /> BARRIER OPEN
        </p>

        <p className="text-gray-400 text-lg">
          Please proceed through the gate. Have a safe journey!
        </p>
      </div>
      {passageTimedOut && (
        <div className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-6 select-none">
          <div className="max-w-lg w-full bg-[#111827] border-2 border-amber-500 rounded-3xl p-8 text-center shadow-2xl">
            <div className="w-16 h-16 mx-auto mb-5 rounded-full bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
              <AlertTriangle size={32} />
            </div>
            <h2 className="text-2xl font-black text-amber-400 uppercase tracking-wide mb-3">
              Passage Time Exceeded
            </h2>
            <p className="text-white text-base font-semibold leading-relaxed mb-2">
              Please drive forward and clear the barrier zone immediately.
            </p>
            <p className="text-gray-400 text-sm">
              Do not tap the screen. The kiosk will automatically reset once your vehicle has passed and the barrier closes.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

