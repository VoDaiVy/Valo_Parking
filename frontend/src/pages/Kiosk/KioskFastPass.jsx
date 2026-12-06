import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import ParkingMapViewer from '../../components/ParkingMapViewer';
import { API_BASE } from '../../services/api';
import { useSocket } from '../../hooks/useSocket';
import { formatLicensePlateDisplay, normalizeLicensePlate } from '../../utils/licensePlate';
import { isDistinctTailgatingPlate } from '../../utils/tailgatingUtils';

const resolveZoneLabel = (slotRecord, slotCode) => {
  const rawZoneName = slotRecord?.zoneID?.zoneName;
  if (typeof rawZoneName === 'string' && rawZoneName.trim()) {
    const normalized = rawZoneName.trim();
    if (/^zone\b/i.test(normalized)) return normalized;
    if (/^[A-Z]$/i.test(normalized)) return `Zone ${normalized.toUpperCase()}`;
    return normalized;
  }

  const zoneMatch = String(slotCode || '').trim().match(/^[A-Z]+/i);
  if (zoneMatch) {
    return `Zone ${zoneMatch[0].toUpperCase()}`;
  }

  return '--';
};

export default function KioskFastPass({ formData, isMonthly, onAutoCheckIn, onComplete, successSession, targetGate = 'ENTRY_1', basePath = '/kiosk' }) {
  const navigate = useNavigate();
  const socket = useSocket();
  const [issuedSession, setIssuedSession] = useState(successSession);
  const [status, setStatus] = useState(successSession ? 'ready' : 'checking-in');
  const [errorMessage, setErrorMessage] = useState('');
  const [floors, setFloors] = useState([]);
  const [dbSlots, setDbSlots] = useState([]);
  const [activeSessions, setActiveSessions] = useState([]);
  const [availableSlots, setAvailableSlots] = useState(null);
  const [activeHolds, setActiveHolds] = useState([]);
  const [passageTimedOut, setPassageTimedOut] = useState(false);
  const [vipRedirectInfo, setVipRedirectInfo] = useState(null);
  const [currentSlot, setCurrentSlot] = useState(successSession?.parkingSlot || formData.selectedSlot);
  const hasStartedRef = useRef(false);
  const mountTimeRef = useRef(0);
  const hasSeenOpenRef = useRef(false);
  const isRedirectingRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  const liveFrameRef = useRef(null);
  const tailgatingCandidateRef = useRef({ plate: '', count: 0 });
  const tailgatingTriggeredRef = useRef(false);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const returnToStart = useCallback(() => {
    if (isRedirectingRef.current) return;
    isRedirectingRef.current = true;

    try {
      onCompleteRef.current?.();
    } catch (e) {
      console.error(e);
    } finally {
      navigate(basePath || '/kiosk', { replace: true });
    }
  }, [basePath, navigate]);

  // Màn hình tự động quay trở lại màn hình chính khi xe đi qua barrier hoặc staff đóng cổng
  useEffect(() => {
    mountTimeRef.current = Date.now();

    const target = targetGate || 'ENTRY_1';
    const processGateState = (gateData) => {
      if (!gateData || (gateData.gate && gateData.gate !== target)) return;
      if (gateData.open || gateData.holdOpen) {
        hasSeenOpenRef.current = true;
        return;
      }
      const closedAfterMount = Boolean(gateData.forceClose)
        && Number(gateData.timestamp || 0) >= mountTimeRef.current;
      if (hasSeenOpenRef.current || closedAfterMount) {
        // Xe đã qua cảm biến chống kẹp và barrier đã đóng xuống hẳn -> lập tức quay về màn hình chính
        setPassageTimedOut(false);
        returnToStart();
      }
    };

    // 1. Kiểm tra trạng thái đóng của Barrier qua Polling
    const checkBarrier = async () => {
      try {
        const res = await fetch(`${API_BASE}/iot/barrier-status?gate=${target}&_t=${Date.now()}`, {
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
    const interval = setInterval(checkBarrier, 1000);

    // Cảnh báo quá 3 phút (180s) nếu xe vẫn chưa đi qua barrier (không tự thoát mù)
    const overdueTimer = setTimeout(() => {
      setPassageTimedOut(true);
      if (socket) {
        socket.emit('kiosk:passage_timeout_alert', {
          gate: target,
          licensePlate: formData?.licensePlate || '',
          timestamp: Date.now(),
        });
      }
    }, 180000);

    // 2. Lắng nghe real-time qua Socket.IO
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
  }, [socket, returnToStart, targetGate]);

  // Anti-Tailgating Monitor: Quét nhanh khi đang hướng dẫn Xe A vào bãi, nếu phát hiện Xe B khác biệt nối đuôi -> đóng barrier (Cách A) & chuyển luồng ngay sang Xe B
  useEffect(() => {
    if (!socket || status !== 'ready') return undefined;
    const normGate = String(targetGate || 'ENTRY_1').toUpperCase();
    const cameraLane = normGate === 'EXIT_1' ? 'exit' : 'entry';
    const currentPlate = normalizeLicensePlate(issuedSession?.licensePlate || formData?.licensePlate || '');
    if (!currentPlate) return undefined;

    const handleLiveFrame = (data) => {
      const dataGate = String(data?.gate || '').toUpperCase();
      if ((dataGate === normGate || (!dataGate && data?.lane === cameraLane)) && data?.frameBase64) {
        liveFrameRef.current = data.frameBase64;
      }
    };
    socket.on('gate:live_frame', handleLiveFrame);

    let scanning = false;
    const scanTimer = setInterval(async () => {
      if (scanning || tailgatingTriggeredRef.current || isRedirectingRef.current) return;
      const frame = liveFrameRef.current;
      if (!frame) return;

      scanning = true;
      try {
        const res = await fetch(`${API_BASE}/ai/scan-plate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: frame, lane: cameraLane, gate: normGate }),
        });
        const data = await res.json();
        const raw = data?.plate || data?.licensePlate || data?.data?.licensePlate || data?.data?.plate;
        const detected = normalizeLicensePlate(raw || '');

        if (detected && isDistinctTailgatingPlate(currentPlate, detected)) {
          if (tailgatingCandidateRef.current.plate === detected) {
            tailgatingCandidateRef.current.count += 1;
          } else {
            tailgatingCandidateRef.current = { plate: detected, count: 1 };
          }

          if (tailgatingCandidateRef.current.count >= 2) {
            // Xác thực Xe B trước khi chuyển luồng; nếu không hợp lệ (đọc nhiễu) thì giữ nguyên màn hình chào đón chờ cảm biến xe qua cổng
            const verifyRes = await fetch(`${API_BASE}/sessions/verify-plate`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ licensePlate: detected, gate: normGate }),
            });
            const verifyJson = await verifyRes.json().catch(() => ({}));
            const verifyData = verifyJson?.success ? verifyJson.data : null;

            if (verifyData && !verifyData.isActive) {
              tailgatingTriggeredRef.current = true;
              isRedirectingRef.current = true;

              // 1. Đóng barrier an toàn (Cách A) + báo Staff
              await fetch(`${API_BASE}/iot/tailgating-handoff`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ gate: normGate, previousPlate: currentPlate, newPlate: detected }),
              }).catch(() => {});

              // 2. Chuyển ngay màn hình Kiosk sang xử lý Xe B (không hiển thị chữ "bám đuôi" cho khách)
              window.dispatchEvent(new CustomEvent('valo:kiosk_tailgating_entry', {
                detail: {
                  gate: normGate,
                  licensePlate: formatLicensePlateDisplay(detected) || detected,
                  verifyData,
                  entryImageBase64: frame,
                },
              }));
            } else {
              tailgatingCandidateRef.current = { plate: '', count: 0 };
            }
          }
        } else {
          tailgatingCandidateRef.current = { plate: '', count: 0 };
        }
      } catch {
        // ignore transient AI scan error
      } finally {
        scanning = false;
      }
    }, 1200);

    return () => {
      clearInterval(scanTimer);
      socket.off('gate:live_frame', handleLiveFrame);
    };
  }, [socket, status, targetGate, issuedSession?.licensePlate, formData?.licensePlate, returnToStart]);

  useEffect(() => {
    if (successSession) {
      const timerId = window.setTimeout(() => setStatus('ready'), 0);
      return () => window.clearTimeout(timerId);
    }

    if (hasStartedRef.current) return undefined;
    hasStartedRef.current = true;
    let ignore = false;

    const runFastPassEntry = async () => {
      try {
        setStatus('checking-in');
        const resData = await onAutoCheckIn();
        if (ignore) return;

        if (resData.vipRedirected) {
          setVipRedirectInfo({ message: resData.message });
          setCurrentSlot(resData.newSlot);
        }
        setIssuedSession({ ...resData.data, pass: resData.pass });
        setStatus('ready');
      } catch (error) {
        if (ignore) return;
        setStatus('error');
        setErrorMessage(error.message || 'Fast-pass check-in failed.');
      }
    };

    runFastPassEntry();

    return () => {
      ignore = true;
    };
  }, [onAutoCheckIn, successSession]);

  useEffect(() => {
    if (!formData.floorId) return undefined;
    let ignore = false;

    const fetchMapData = async () => {
      try {
        const effectiveHours = Number(formData.durationHours || 1);
        const startTimeStr = new Date().toISOString();
        const endTimeStr = new Date(Date.now() + effectiveHours * 60 * 60 * 1000).toISOString();

        const [floorsRes, slotsRes, sessionsRes, availableRes, holdsRes] = await Promise.all([
          fetch(`${API_BASE}/parking-floors`),
          fetch(`${API_BASE}/parking-floors/${formData.floorId}/slots`),
          fetch(`${API_BASE}/sessions/active-status`),
          fetch(`${API_BASE}/bookings/available-slots?startTime=${startTimeStr}&endTime=${endTimeStr}`, {
            headers: { 'Authorization': `Bearer ${sessionStorage.getItem('accessToken')}` }
          }),
          fetch(`${API_BASE}/bookings/active-holds`, {
            headers: { 'Authorization': `Bearer ${sessionStorage.getItem('accessToken')}` }
          })
        ]);

        const [floorsData, slotsData, sessionsData] = await Promise.all([floorsRes.json(), slotsRes.json(), sessionsRes.json()]);

        let availableData = { success: false };
        let holdsData = { success: false };
        if (availableRes.ok) availableData = await availableRes.json();
        if (holdsRes.ok) holdsData = await holdsRes.json();

        if (ignore) return;

        if (floorsData.success) setFloors(floorsData.data || []);
        if (slotsData.success) setDbSlots(slotsData.data || []);
        if (sessionsData.success) setActiveSessions(sessionsData.data || []);
        if (availableData.success && availableData.data?.slots) setAvailableSlots(availableData.data.slots);
        if (holdsData.success) setActiveHolds(holdsData.data || []);
      } catch (error) {
        console.error('Failed to load fast-pass map data', error);
      }
    };

    fetchMapData();
    return () => {
      ignore = true;
    };
  }, [formData.floorId, formData.durationHours]);

  const isSubscriptionFlow = Boolean(isMonthly);
  const floorRecord = floors.find((floor) => floor._id === formData.floorId);
  const selectedSlotRecord = dbSlots.find((slot) => slot.slotNumber === currentSlot);
  const zoneLabel = resolveZoneLabel(selectedSlotRecord, currentSlot);
  const floorLabel = floorRecord?.name || formData.bookingFloorName || (isSubscriptionFlow ? 'Member floor' : 'Reserved floor');
  const ticketSession = successSession || issuedSession;
  const qrCodeValue = ticketSession?.pass?.payload || ticketSession?.exitQrPayload || null;
  const displayPlate = formatLicensePlateDisplay(ticketSession?.licensePlate || formData.licensePlate) || '--';
  const sessionTypeLabel = ticketSession?.type === 'SUBSCRIPTION' || isSubscriptionFlow
    ? 'VIP Member'
    : ticketSession?.type === 'BOOKING'
      ? 'Pre-Booked'
      : 'Walk-in Pass';
  const checkInTimeLabel = ticketSession?.checkInTime
    ? new Date(ticketSession.checkInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div className="flex flex-col flex-1 min-h-0 items-center overflow-hidden">
      <div className="w-full max-w-[1040px] flex flex-col gap-3 flex-1 min-h-0">
        {(formData.slotAutoReallocated || vipRedirectInfo) && (
          <div className="bg-amber-50 border-2 border-amber-400 text-amber-900 rounded-[18px] shadow-sm px-4 py-2.5 flex items-center gap-3 animate-fade-in shrink-0">
            <div className="w-9 h-9 rounded-full bg-amber-100 border border-amber-200 flex items-center justify-center shrink-0">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <div>
              <h3 className="font-black text-sm uppercase tracking-tight text-amber-800">
                {formData.slotAutoReallocated ? 'Slot Automatically Reassigned' : 'VIP Slot Notice'}
              </h3>
              <p className="font-semibold text-xs leading-tight text-amber-700">
                {formData.reallocationReason || vipRedirectInfo?.message || 'A replacement slot has been assigned at no extra charge.'}
              </p>
            </div>
          </div>
        )}

        <div className="bg-white rounded-[22px] border border-gray-100 shadow-[0_14px_30px_rgba(15,23,42,0.07)] px-4 py-3 shrink-0">
          <div className="flex items-center justify-between gap-3 mb-2">
            <div className="text-[10px] font-bold uppercase tracking-[0.26em] text-cyan-600">
              Parking Access
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {formData.isPausedResume && (
                <span className="rounded-full bg-amber-100 border border-amber-300 px-2.5 py-0.5 text-[10px] font-black uppercase text-amber-800">
                  Resumed · {formData.remainingHours || 0}h {formData.remainingMinutes || 0}m left
                </span>
              )}
              {checkInTimeLabel && (
                <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-[10px] font-bold text-gray-600">
                  In at {checkInTimeLabel}
                </span>
              )}
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                  status === 'ready'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : status === 'error'
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : 'bg-cyan-50 border-cyan-200 text-cyan-700'
                }`}
              >
                {status === 'ready' ? `${sessionTypeLabel} · Ready` : status === 'error' ? 'Check-in Error' : 'Checking in...'}
              </span>
            </div>
          </div>

          <div className="flex items-stretch justify-between gap-3 min-w-0">
            <div className="grid min-w-0 flex-1 grid-cols-2 2xl:grid-cols-4 gap-2">
              <SummaryItem
                label="License Plate"
                value={displayPlate}
                valueClassName="text-[15px] md:text-[16px]"
              />
              <SummaryItem label="Slot" value={currentSlot || '--'} valueClassName="text-[15px] md:text-[16px]" />
              <SummaryItem label="Zone" value={zoneLabel} valueClassName="text-[14px] md:text-[15px]" />
              <SummaryItem label="Floor" value={floorLabel} valueClassName="text-[14px] md:text-[15px]" />
            </div>

            {/* Mã QR dành cho khách chụp lại để check-out */}
            {status === 'ready' && qrCodeValue && (
              <div className="flex items-center gap-2.5 bg-gray-50 border border-gray-200 rounded-[16px] px-3 py-2 shrink-0">
                <div className="bg-white p-1 rounded-lg border border-gray-100 shadow-xs shrink-0">
                  <QRCodeSVG value={qrCodeValue} size={64} level="M" title="Parking ticket for checkout" />
                </div>
                <div className="flex flex-col justify-center min-w-[84px]">
                  <span className="text-[9px] font-extrabold uppercase tracking-wider text-cyan-700">
                    Exit QR Code
                  </span>
                  <span className="text-[11px] font-bold text-[#0f172a] leading-tight mt-0.5">
                    Scan at exit
                  </span>
                  <span className="text-[9px] font-medium text-gray-500 leading-snug mt-0.5">
                    Save or snap
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {status === 'error' ? (
          <div className="w-full max-w-[1040px] bg-red-50 border border-red-200 rounded-[24px] px-8 py-7 text-center text-red-600 font-semibold">
            {errorMessage}
          </div>
        ) : (
          <div className="w-full bg-white rounded-[24px] border border-gray-100 shadow-[0_16px_36px_rgba(15,23,42,0.08)] p-3.5 flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="flex items-center justify-between gap-4 mb-2 shrink-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.26em] text-cyan-600">
                Parking Layout
              </div>
              <div className="rounded-full bg-gray-50 border border-gray-200 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-gray-700 shrink-0">
                {floorLabel} · {zoneLabel} · Slot {currentSlot || formData.selectedSlot || '--'}
              </div>
            </div>

            <div className="rounded-[20px] overflow-hidden border border-[#0b0e16] shadow-sm bg-[#0b0e16] flex-1 min-h-0 relative">
              <ParkingMapViewer
                floors={floors.filter((floor) => floor._id === formData.floorId)}
                currentFloorId={formData.floorId}
                onFloorSelect={() => { }}
                activeSessions={activeSessions}
                dbSlots={dbSlots}
                availableSlots={availableSlots}
                activeHolds={activeHolds}
                selectedSlotId={currentSlot}
                onSelectSlot={null}
                is2DMode={true}
                hideUI={true}
                theme="dark"
                initialZoom={0.58}
                staticFit={true}
              />
            </div>
          </div>
        )}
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

function SummaryItem({ label, value, valueClassName = 'text-[15px] md:text-[16px]' }) {
  return (
    <div className="rounded-[14px] border border-gray-200 bg-gray-50 px-3 py-1.5 min-w-0 flex flex-col justify-center">
      <div className="text-[9px] font-bold uppercase tracking-widest text-gray-400 leading-none mb-0.5">{label}</div>
      <div className={`${valueClassName} font-black text-[#0f172a] leading-tight whitespace-nowrap`}>{value}</div>
    </div>
  );
}
