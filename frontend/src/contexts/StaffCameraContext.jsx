import { createContext, useContext, useRef, useState, useEffect, useCallback, useMemo } from 'react';
import toast from 'react-hot-toast';
import { apiFetch } from '../services/api';
import { useSocket } from '../hooks/useSocket';
import { useQrScannerListener } from '../hooks/useQrScannerListener';
import { getStoredUser } from '../services/authStorage';
import { captureVideoLaneBase64, computeLaneFrameSignature, hasLaneMotionChanged } from '../utils/cameraLaneCapture';
import { normalizeLicensePlate, formatLicensePlateDisplay } from '../utils/licensePlate';

const isLikelyVietnamesePlate = (plate = '') => {
  const clean = normalizeLicensePlate(plate);
  return (
    /^\d{2}[A-Z]\d{4,5}$/.test(clean) ||
    /^\d{2}[A-Z]{2}\d{4,5}$/.test(clean) ||
    /^\d{2}[A-Z]\d\d{4,5}$/.test(clean) ||
    /^\d{2}[A-Z]\d{5,6}$/.test(clean)
  );
};

const StaffCameraContext = createContext(null);
const StaffLotStateContext = createContext(null);

export function StaffCameraProvider({ children }) {
  const socket = useSocket();
  const [isBackgroundStreaming, setIsBackgroundStreaming] = useState(false);
  const [hasLiveCameras, setHasLiveCameras] = useState(false);

  // Global Parking Lot Surveillance Camera & 8s Auto-Scan state (persists across Staff/Admin route changes)
  const [lotModalOpen, setLotModalOpen] = useState(false);
  const [lotFloorId, setLotFloorId] = useState(null);
  const [lotFloors, setLotFloors] = useState([]);
  const [lotActiveSessions, setLotActiveSessions] = useState([]);
  const [lotDbSlots, setLotDbSlots] = useState([]);
  const [lotActiveBookings, setLotActiveBookings] = useState([]);
  const [lotActiveHolds, setLotActiveHolds] = useState([]);
  const [lotFloorAiStatusesMap, setLotFloorAiStatusesMap] = useState({});
  const [lotCheckoutRequest, setLotCheckoutRequest] = useState(null);
  const [lotBackgroundAlert, setLotBackgroundAlert] = useState(null);
  const [lotAutoScanEnabled, setLotAutoScanEnabled] = useState(() => {
    try {
      return localStorage.getItem('valo_parking_lot_auto_scan') === 'true';
    } catch {
      return false;
    }
  });
  const lotCaptureSnapshotRef = useRef(null);

  const openLotCameraModal = useCallback((floorId) => {
    if (floorId !== undefined) setLotFloorId(floorId);
    setLotModalOpen(true);
    setLotAutoScanEnabled((prev) => {
      if (!prev) {
        try {
          localStorage.setItem('valo_parking_lot_auto_scan', 'true');
        } catch {
          // ignore storage error
        }
      }
      return true;
    });
  }, []);

  const closeLotCameraModal = useCallback(() => {
    setLotModalOpen(false);
  }, []);

  const updateLotAutoScan = useCallback((enabled) => {
    const next = Boolean(enabled);
    setLotAutoScanEnabled(next);
    try {
      localStorage.setItem('valo_parking_lot_auto_scan', String(next));
    } catch {
      // ignore storage error
    }
    if (!next) {
      setLotBackgroundAlert(null);
    }
  }, []);

  const toggleLotCamera = useCallback(() => {
    setLotAutoScanEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('valo_parking_lot_auto_scan', String(next));
      } catch {
        // ignore storage error
      }
      if (next) {
        toast.success('Parking Lot Camera ON • Smart Auto-Scan (8s) enabled', { id: 'lot-cam-toggle' });
      } else {
        setLotBackgroundAlert(null);
        toast('Parking Lot Camera OFF', { id: 'lot-cam-toggle' });
      }
      return next;
    });
  }, []);

  const setLotContextData = useCallback(({ floors, activeSessions, currentFloorId, dbSlots, activeBookings, activeHolds } = {}) => {
    if (Array.isArray(floors)) {
      setLotFloors((prev) => (prev === floors || (prev.length === 0 && floors.length === 0) ? prev : floors));
    }
    if (Array.isArray(activeSessions)) {
      setLotActiveSessions((prev) => (prev === activeSessions || (prev.length === 0 && activeSessions.length === 0) ? prev : activeSessions));
    }
    if (Array.isArray(dbSlots)) {
      setLotDbSlots((prev) => (prev === dbSlots || (prev.length === 0 && dbSlots.length === 0) ? prev : dbSlots));
    }
    if (Array.isArray(activeBookings)) {
      setLotActiveBookings((prev) => (prev === activeBookings || (prev.length === 0 && activeBookings.length === 0) ? prev : activeBookings));
    }
    if (Array.isArray(activeHolds)) {
      setLotActiveHolds((prev) => (prev === activeHolds || (prev.length === 0 && activeHolds.length === 0) ? prev : activeHolds));
    }
    if (currentFloorId !== undefined) {
      setLotFloorId((prev) => (prev === currentFloorId ? prev : currentFloorId));
    }
  }, []);

  const updateLotFloorCalibration = useCallback((updatedFloor) => {
    if (!updatedFloor?._id) return;
    setLotFloors((prev) =>
      prev.map((f) => (String(f._id) === String(updatedFloor._id) ? updatedFloor : f))
    );
  }, []);

  const updateLotScanResults = useCallback((results, floorId) => {
    if (!floorId || !Array.isArray(results)) return;
    setLotFloorAiStatusesMap((prev) => {
      const currentPlates = new Set(
        results
          .filter((r) => r.occupied && (r.plate || r.detectedPlate))
          .map((r) => (r.plate || r.detectedPlate).replace(/[^A-Z0-9]/gi, '').toUpperCase())
      );

      const updated = {};
      Object.entries(prev).forEach(([fId, fSlots]) => {
        if (fId === floorId) return;
        updated[fId] = fSlots.filter((s) => {
          const p = (s.plate || s.detectedPlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
          return !p || !currentPlates.has(p);
        });
      });
      updated[floorId] = results;
      return updated;
    });
  }, []);

  const clearLotScanSlot = useCallback((targetCodesSet, targetPlateUpper) => {
    setLotFloorAiStatusesMap((prev) => {
      const updated = {};
      Object.entries(prev).forEach(([fId, slots]) => {
        updated[fId] = slots.filter((s) => {
          const sCode = String(s.slotCode || '').trim().toUpperCase();
          const sPlate = String(s.plate || s.detectedPlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
          if (targetCodesSet && targetCodesSet.has(sCode)) return false;
          if (targetPlateUpper && sPlate === targetPlateUpper) return false;
          return true;
        });
      });
      return updated;
    });
  }, []);

  const resetLotScanResults = useCallback(() => {
    setLotFloorAiStatusesMap({});
  }, []);

  const streamsRef = useRef({ entry: null, exit: null });
  const configRef = useRef(null);
  const rolesRef = useRef({ leftRole: 'ENTRY', rightRole: 'EXIT' });
  const devicesRef = useRef({ entryDeviceId: null, exitDeviceId: null });
  const bgActiveRef = useRef(false);
  const foregroundToggleRef = useRef(null);
  const foregroundCaptureRef = useRef(null);
  const gm65RoutingRef = useRef(false);
  const bgScanLockRef = useRef({ ENTRY_1: false, EXIT_1: false });
  const bgMotionSigRef = useRef({ ENTRY_1: null, EXIT_1: null });
  const bgLastPlateRef = useRef({ ENTRY_1: { plate: '', at: 0 }, EXIT_1: { plate: '', at: 0 } });
  const persistedGateLanesRef = useRef({ ENTRY_1: null, EXIT_1: null });
  const activeKioskGatesRef = useRef({ ENTRY_1: false, EXIT_1: false });

  const saveGateLaneState = useCallback((gateKey, state) => {
    const norm = String(gateKey || 'ENTRY_1').toUpperCase();
    persistedGateLanesRef.current[norm] = state && state.plate ? state : null;
  }, []);

  const getGateLaneState = useCallback((gateKey) => {
    const norm = String(gateKey || 'ENTRY_1').toUpperCase();
    return persistedGateLanesRef.current[norm] || null;
  }, []);

  const clearGateLaneState = useCallback((gateKey) => {
    const norm = String(gateKey || 'ENTRY_1').toUpperCase();
    persistedGateLanesRef.current[norm] = null;
    activeKioskGatesRef.current[norm] = false;
  }, []);

  const isGateBusyAtKiosk = useCallback((gateKey) => {
    const norm = String(gateKey || 'ENTRY_1').toUpperCase();
    return Boolean(activeKioskGatesRef.current[norm] || persistedGateLanesRef.current[norm]?.plate);
  }, []);

  const bgEntryVideoRef = useRef(null);
  const bgExitVideoRef = useRef(null);
  const bgEntryCanvasRef = useRef(null);
  const bgExitCanvasRef = useRef(null);

  const isStreamLive = (stream) =>
    Boolean(stream && stream.getVideoTracks?.().some((t) => t.readyState === 'live'));

  const emitHeartbeat = useCallback(() => {
    if (!socket) return;
    const user = getStoredUser();
    const role = String(user?.role || '').toLowerCase();
    const userId = user?._id || user?.id;
    if (!userId || !['staff', 'admin'].includes(role)) return;
    socket.emit('staff:camera_heartbeat', { userId, role });
  }, [socket]);

  const registerGateMeta = useCallback(({ entryDeviceId, exitDeviceId, cameraConfig, leftRole, rightRole, onForegroundToggle, onCaptureFrames }) => {
    if (entryDeviceId !== undefined) devicesRef.current.entryDeviceId = entryDeviceId;
    if (exitDeviceId !== undefined) devicesRef.current.exitDeviceId = exitDeviceId;
    if (cameraConfig !== undefined) configRef.current = cameraConfig;
    if (leftRole || rightRole) {
      rolesRef.current = { leftRole: leftRole || 'ENTRY', rightRole: rightRole || 'EXIT' };
    }
    if (onForegroundToggle !== undefined) {
      foregroundToggleRef.current = onForegroundToggle;
    }
    if (onCaptureFrames !== undefined) {
      foregroundCaptureRef.current = onCaptureFrames;
    }
  }, []);

  const handoffToBackground = useCallback(({ entryStream, exitStream, cameraConfig, leftRole, rightRole }) => {
    foregroundToggleRef.current = null;
    foregroundCaptureRef.current = null;
    const liveEntry = isStreamLive(entryStream) ? entryStream : null;
    const liveExit = isStreamLive(exitStream) ? exitStream : null;
    streamsRef.current = { entry: liveEntry, exit: liveExit };
    configRef.current = cameraConfig || null;
    rolesRef.current = { leftRole: leftRole || 'ENTRY', rightRole: rightRole || 'EXIT' };

    const anyLive = Boolean(liveEntry || liveExit);
    bgActiveRef.current = anyLive;
    bgMotionSigRef.current = { ENTRY_1: null, EXIT_1: null };
    setIsBackgroundStreaming(anyLive);
    setHasLiveCameras(anyLive);

    if (anyLive) {
      emitHeartbeat();
    }
  }, [emitHeartbeat]);

  // Attach MediaStream to hidden background <video> elements AFTER they mount in the DOM
  useEffect(() => {
    if (!isBackgroundStreaming) return undefined;
    const { entry, exit } = streamsRef.current;
    if (bgEntryVideoRef.current && entry) {
      if (bgEntryVideoRef.current.srcObject !== entry) {
        bgEntryVideoRef.current.srcObject = entry;
      }
      bgEntryVideoRef.current.play?.()?.catch?.(() => {});
    }
    if (bgExitVideoRef.current && exit) {
      if (bgExitVideoRef.current.srcObject !== exit) {
        bgExitVideoRef.current.srcObject = exit;
      }
      bgExitVideoRef.current.play?.()?.catch?.(() => {});
    }
    return undefined;
  }, [isBackgroundStreaming]);

  const claimFromBackground = useCallback(() => {
    bgActiveRef.current = false;
    setIsBackgroundStreaming(false);
    const { entry, exit } = streamsRef.current;
    return {
      entryStream: isStreamLive(entry) ? entry : null,
      exitStream: isStreamLive(exit) ? exit : null,
    };
  }, []);

  const markForegroundActive = useCallback((active) => {
    setHasLiveCameras(Boolean(active));
    if (active) {
      emitHeartbeat();
    }
  }, [emitHeartbeat]);

  const stopGateCameras = useCallback(() => {
    bgActiveRef.current = false;
    setIsBackgroundStreaming(false);
    setHasLiveCameras(false);
    const { entry, exit } = streamsRef.current;
    [entry, exit].forEach((s) => {
      s?.getTracks?.().forEach((t) => t.stop());
    });
    streamsRef.current = { entry: null, exit: null };
    if (socket) {
      socket.emit('staff:camera_stopped');
    }
  }, [socket]);

  const stopAllCameras = useCallback(() => {
    stopGateCameras();
    setLotModalOpen(false);
    setLotAutoScanEnabled(false);
    setLotBackgroundAlert(null);
  }, [stopGateCameras]);

  const enableGateSmartAutoScan = useCallback(() => {
    try {
      localStorage.setItem('valo_auto_scan', 'true');
    } catch {
      // ignore storage error
    }
    if (socket) {
      socket.emit('gate:auto_scan_changed', { enabled: true });
    }
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel('valo_gate_channel');
        ch.postMessage({ type: 'AUTO_SCAN_CHANGED', payload: { enabled: true } });
        ch.close();
      } catch {
        // ignore channel error
      }
    }
    window.dispatchEvent(new CustomEvent('valo:gate_auto_scan_changed', { detail: { enabled: true } }));
  }, [socket]);

  const startBackgroundCameras = useCallback(async () => {
    enableGateSmartAutoScan();
    if (foregroundToggleRef.current) {
      await foregroundToggleRef.current(true);
      toast.success('Gate Camera ON • Smart Auto-Scan enabled', { id: 'gate-cam-toggle' });
      return;
    }

    // Hydrate saved device selection & config if GateControl hasn't mounted yet in this session
    let savedEntryId = devicesRef.current.entryDeviceId || '';
    let savedExitId = devicesRef.current.exitDeviceId || '';
    let savedConfig = configRef.current;
    try {
      if (!savedEntryId) savedEntryId = localStorage.getItem('valo_entry_cam') || '';
      if (!savedExitId) savedExitId = localStorage.getItem('valo_exit_cam') || '';
      if (!savedConfig) {
        const rawCfg = localStorage.getItem('valo_gate_camera_config');
        if (rawCfg) savedConfig = JSON.parse(rawCfg);
      }
      if (!savedEntryId && navigator.mediaDevices?.enumerateDevices) {
        const allDevs = await navigator.mediaDevices.enumerateDevices();
        const videoDevs = allDevs.filter((d) => d.kind === 'videoinput');
        const savedLotId = localStorage.getItem('valo_parking_lot_camera_id') || '';
        const nonLotExternal = videoDevs.find(
          (d) =>
            d.deviceId !== savedLotId &&
            !/facetime|built-in|integrated|continuity|iphone|ipad|obs|virtual/i.test(d.label || '')
        );
        const fallbackDev = nonLotExternal || videoDevs.find((d) => d.deviceId !== savedLotId) || videoDevs[0];
        if (fallbackDev?.deviceId) savedEntryId = fallbackDev.deviceId;
      }
    } catch {
      // ignore device enumeration error
    }

    const acquireStream = async (deviceId) => {
      const target = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } };
      try {
        return await navigator.mediaDevices.getUserMedia({ video: { ...target, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch {
        return navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { ideal: deviceId } } : true, audio: false });
      }
    };
    try {
      const entryStream = await acquireStream(savedEntryId);
      const exitStream = (savedExitId && savedExitId !== savedEntryId)
        ? await acquireStream(savedExitId).catch(() => entryStream)
        : entryStream;
      handoffToBackground({
        entryStream,
        exitStream,
        cameraConfig: savedConfig,
        leftRole: rolesRef.current.leftRole,
        rightRole: rolesRef.current.rightRole,
      });
      toast.success('Gate Camera ON • Smart Auto-Scan enabled', { id: 'gate-cam-toggle' });
    } catch (err) {
      console.warn('Unable to restart gate cameras from header toggle:', err);
      toast.error('Unable to start Gate Camera. Check browser camera permissions.', { id: 'gate-cam-toggle' });
    }
  }, [handoffToBackground, enableGateSmartAutoScan]);

  const toggleGateCameras = useCallback(async () => {
    if (hasLiveCameras) {
      if (foregroundToggleRef.current) {
        await foregroundToggleRef.current(false);
      } else {
        stopGateCameras();
      }
      toast('Gate Camera OFF', { id: 'gate-cam-toggle' });
    } else {
      await startBackgroundCameras();
    }
  }, [hasLiveCameras, stopGateCameras, startBackgroundCameras]);

  const captureBothGateFrames = useCallback(() => {
    if (foregroundCaptureRef.current) {
      return foregroundCaptureRef.current();
    }
    const { leftRole, rightRole } = rolesRef.current;
    const entryFrame = (bgEntryVideoRef.current && bgEntryVideoRef.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
      ? captureVideoLaneBase64(bgEntryVideoRef.current, bgEntryCanvasRef.current, 'entry', configRef.current, leftRole)
      : null;
    const exitFrame = (bgExitVideoRef.current && bgExitVideoRef.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
      ? captureVideoLaneBase64(bgExitVideoRef.current, bgExitCanvasRef.current, 'exit', configRef.current, rightRole)
      : null;
    return { ENTRY_1: entryFrame, EXIT_1: exitFrame };
  }, []);

  const handleSharedGm65Scan = useCallback(async (qrPayload) => {
    const user = getStoredUser();
    const role = String(user?.role || '').toLowerCase();
    if (!['staff', 'admin'].includes(role) || gm65RoutingRef.current) return;

    gm65RoutingRef.current = true;
    const toastId = toast.loading('Routing GM65 QR scan...');
    try {
      const frames = captureBothGateFrames();
      const token = localStorage.getItem('accessToken');
      const res = await apiFetch('/iot/gm65-smart-route', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: JSON.stringify({ qrPayload, frames }),
      });
      const data = res.data || {};
      if (!res.ok || !data.success) {
        toast.error(data.message || 'Invalid Valo Parking QR code.', { id: toastId });
        return;
      }
      const gateLabel = data.targetGate === 'EXIT_1' ? 'Right Gate (EXIT_1)' : 'Left Gate (ENTRY_1)';
      const actionLabel = data.direction === 'CHECK_OUT' ? 'Check-Out' : 'Check-In';
      toast.success(`GM65 → ${actionLabel} at ${gateLabel}${data.licensePlate ? ` (${data.licensePlate})` : ''}`, { id: toastId });

      if (data.ambiguousDualLane) {
        toast('AI offline in 2-lane mode — Staff please verify lane and open barrier manually.', {
          id: `gm65-dual-ambiguous-${Date.now()}`,
          icon: '⚠️',
          duration: 5000,
        });
        return;
      }

      const targetGate = data.targetGate || (data.direction === 'CHECK_OUT' ? 'EXIT_1' : 'ENTRY_1');
      const capturedImg = frames[targetGate] || null;

      // Kiểm tra trạng thái IoT Bridge/ESP32: nếu IoT hoạt động thì tự động xử lý dự phòng khi Kiosk tắt (kể cả khi AI lỗi),
      // còn nếu IoT offline thì giữ nguyên để Staff tự xử lý trên Gate Control / Mobile.
      if (data.direction === 'CHECK_IN') {
        setTimeout(async () => {
          try {
            if (activeKioskGatesRef.current[targetGate]) return;
            const [barrierRes, qrVerifyRes] = await Promise.all([
              apiFetch(`/iot/barrier-status?gate=${targetGate}`),
              apiFetch('/sessions/kiosk-verify-qr', {
                method: 'POST',
                body: JSON.stringify({ qrPayload, entryImageBase64: capturedImg, gate: targetGate }),
              }),
            ]);
            const espStatus = barrierRes.data?.espStatus || {};
            const isIotActive = Boolean(espStatus.espOnline || espStatus.bridgeOnline);
            if (!isIotActive) {
              toast(`IoT Barrier offline — Staff please check in ${data.licensePlate || 'vehicle'} manually.`, {
                id: `gm65-iot-offline-${data.licensePlate || 'in'}`,
                icon: '⚠️',
              });
              return;
            }

            const qrData = qrVerifyRes.data || {};
            if (!qrVerifyRes.ok || !qrData.success) return;
            if (qrData.requiresVehicleSelection) {
              toast('VIP QR has multiple vehicles & AI offline — Staff please select vehicle on Gate Control.', {
                id: `gm65-vip-multi-${targetGate}`,
                icon: '🚗',
                duration: 5000,
              });
              return;
            }
            if (qrData.isPlateMatched === false) return;

            const plateToCheck = qrData.licensePlate || data.licensePlate;
            if (!plateToCheck) return;

            const verifyRes = await apiFetch('/sessions/verify-plate', {
              method: 'POST',
              body: JSON.stringify({ licensePlate: plateToCheck, gate: targetGate }),
            });
            const v = verifyRes.data?.data;
            if (!verifyRes.ok || !v || v.isActive) return;

            if (v.upcomingBookingTooEarly?.requiresConfirmation) {
              toast(
                `Xe ${plateToCheck} đến sớm ${v.upcomingBookingTooEarly.earlyMinutes}p (Booking ${v.upcomingBookingTooEarly.parkingSlot}) — Staff vui lòng xác nhận vào sớm trên Gate Control.`,
                { id: `gm65-early-${plateToCheck}`, icon: '⏳' }
              );
              return;
            }

            const resolvedSlot = v.assignedSlot || v.vipAvailableSlots?.[0]?.slotCode || null;
            const resolvedFloorId = v.assignedFloorId || v.vipAvailableSlots?.[0]?.floorId || null;
            if ((v.hasPreBooking || v.isMonthly) && resolvedSlot && resolvedFloorId && !v.requiresSlotReallocation) {
              const entryRes = await apiFetch('/sessions/kiosk-entry', {
                method: 'POST',
                headers: {
                  ...(token ? { Authorization: `Bearer ${token}` } : {}),
                  'Idempotency-Key': `gm65-fallback:${targetGate}:${plateToCheck}:${Math.floor(Date.now() / 10000)}`,
                },
                body: JSON.stringify({
                  qrPayload,
                  licensePlate: plateToCheck,
                  phone: v.phone || qrData.phone || '',
                  parkingSlot: resolvedSlot,
                  floorId: resolvedFloorId,
                  durationHours: v.bookingDurationHours || 1,
                  bookingId: v.bookingId || qrData.bookingId || null,
                  bookingMode: v.bookingMode || 'hourly',
                  ticketPackageId: v.bookingTicketPackageId || v.pricingPackage?._id || null,
                  isAutoReallocated: Boolean(v.slotAutoReallocated),
                  aiFallbackMode: Boolean(qrData.aiFallbackMode),
                  entrySource: qrData.aiFallbackMode ? 'GM65_QR_AI_FALLBACK' : 'GM65_QR',
                  entryGate: targetGate,
                  entryImageBase64: capturedImg,
                }),
              });
              if (entryRes.ok && entryRes.data?.success) {
                toast.success(`GM65 Auto Check-in: ${plateToCheck} → Slot ${resolvedSlot} (${gateLabel} opened)`, {
                  id: `gm65-checkin-${plateToCheck}`,
                });
              }
            }
          } catch {
            // ignore fallback error
          }
        }, 1200);
      } else if (data.direction === 'CHECK_OUT') {
        setTimeout(async () => {
          try {
            if (activeKioskGatesRef.current[targetGate]) return;
            const barrierRes = await apiFetch(`/iot/barrier-status?gate=${targetGate}`);
            const espStatus = barrierRes.data?.espStatus || {};
            const isIotActive = Boolean(espStatus.espOnline || espStatus.bridgeOnline);
            if (!isIotActive) {
              toast(`IoT Barrier offline — Staff please check out ${data.licensePlate || 'vehicle'} manually.`, {
                id: `gm65-iot-offline-out-${data.licensePlate || 'out'}`,
                icon: '⚠️',
              });
              return;
            }

            const exitScanRes = await apiFetch('/sessions/kiosk-exit-scan', {
              method: 'POST',
              body: JSON.stringify({
                qrPayload,
                exitImageBase64: capturedImg,
                gate: targetGate,
              }),
            });
            const scanPayload = exitScanRes.data?.data;
            if (!exitScanRes.ok || !exitScanRes.data?.success || !scanPayload?.sessionId) return;

            const amountToPay = Number(scanPayload.amountToPay ?? scanPayload.totalAmount ?? 0);
            const canAutoPay = Boolean(scanPayload.canAutoPay);

            if (amountToPay === 0 || (canAutoPay && scanPayload.checkoutToken)) {
              const checkoutRes = await apiFetch('/sessions/kiosk-checkout', {
                method: 'POST',
                headers: token ? { Authorization: `Bearer ${token}` } : {},
                body: JSON.stringify({
                  sessionId: scanPayload.sessionId,
                  checkoutToken: scanPayload.checkoutToken,
                  paymentMethod: amountToPay > 0 && canAutoPay ? 'WALLET' : 'FREE',
                  exitImageBase64: capturedImg,
                  exitGate: targetGate,
                }),
              });
              if (checkoutRes.ok && checkoutRes.data?.success) {
                toast.success(`GM65 Auto Check-out: ${scanPayload.licensePlate || data.licensePlate} (${gateLabel} opened)`, {
                  id: `gm65-checkout-${scanPayload.sessionId}`,
                });
              }
            } else {
              toast(
                `Xe ${scanPayload.licensePlate || data.licensePlate} cần thanh toán ${amountToPay.toLocaleString('vi-VN')} VND — Kiosk Out đang tắt, Staff vui lòng thu tiền & mở cổng ra.`,
                { id: `gm65-checkout-pay-${scanPayload.sessionId}`, icon: '💳', duration: 6000 }
              );
            }
          } catch {
            // ignore checkout fallback error
          }
        }, 1200);
      }
    } catch (err) {
      toast.error(err?.message || 'Unable to route GM65 QR scan.', { id: toastId });
    } finally {
      gm65RoutingRef.current = false;
    }
  }, [captureBothGateFrames]);

  const storedRole = String(getStoredUser()?.role || '').toLowerCase();
  useQrScannerListener(handleSharedGm65Scan, ['staff', 'admin'].includes(storedRole));

  // Keep heartbeat alive while cameras are active (either in GateControl or background)
  useEffect(() => {
    if (!socket || !hasLiveCameras) return undefined;
    emitHeartbeat();
    const hbInterval = setInterval(emitHeartbeat, 4000);
    return () => clearInterval(hbInterval);
  }, [socket, hasLiveCameras, emitHeartbeat]);

  // Background frame streaming when Staff navigates away from Gate Control
  useEffect(() => {
    if (!socket || !isBackgroundStreaming) return undefined;
    const interval = setInterval(() => {
      if (!bgActiveRef.current) return;
      const { leftRole, rightRole } = rolesRef.current;

      const entryVideo = bgEntryVideoRef.current;
      const entryCanvas = bgEntryCanvasRef.current;
      if (entryVideo && entryVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const frame = captureVideoLaneBase64(entryVideo, entryCanvas, 'entry', configRef.current, leftRole);
        if (frame) {
          socket.emit('gate:stream_frame', {
            lane: 'entry',
            gate: 'ENTRY_1',
            role: leftRole,
            frameBase64: frame,
          });
          window.dispatchEvent(new CustomEvent('valo:staff_live_frame', {
            detail: { gate: 'ENTRY_1', lane: 'entry', frameBase64: frame },
          }));
        }
      }

      const exitVideo = bgExitVideoRef.current;
      const exitCanvas = bgExitCanvasRef.current;
      if (exitVideo && exitVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const frame = captureVideoLaneBase64(exitVideo, exitCanvas, 'exit', configRef.current, rightRole);
        if (frame) {
          socket.emit('gate:stream_frame', {
            lane: 'exit',
            gate: 'EXIT_1',
            role: rightRole,
            frameBase64: frame,
          });
          window.dispatchEvent(new CustomEvent('valo:staff_live_frame', {
            detail: { gate: 'EXIT_1', lane: 'exit', frameBase64: frame },
          }));
        }
      }
    }, 400);

    return () => clearInterval(interval);
  }, [socket, isBackgroundStreaming]);

  // Track active vehicle processing at Kiosk so Staff GateControl never re-scans over in-progress gates
  useEffect(() => {
    if (!socket) return undefined;
    const markBusy = (gate) => {
      const norm = String(gate || 'ENTRY_1').toUpperCase();
      activeKioskGatesRef.current[norm] = true;
    };
    const markIdle = (gate) => {
      const norm = String(gate || 'ENTRY_1').toUpperCase();
      activeKioskGatesRef.current[norm] = false;
      persistedGateLanesRef.current[norm] = null;
    };

    const onDetected = (d) => {
      if (!d?.licensePlate) return;
      const gateKey = String(d.gate || (d.mode === 'exit' ? 'EXIT_1' : 'ENTRY_1')).toUpperCase();
      // Nếu xe bị từ chối (đã ở trong bãi / không có session), không khóa cứng cổng để camera trống tự dọn được
      if (d.errorMessage || d.hasSession === false) {
        activeKioskGatesRef.current[gateKey] = false;
      } else {
        markBusy(gateKey);
      }
      if (!persistedGateLanesRef.current[gateKey]?.plate) {
        persistedGateLanesRef.current[gateKey] = {
          role: d.mode === 'exit' ? 'exit' : 'entry',
          plate: d.licensePlate,
          phone: d.phone || '',
          slotCode: d.assignedSlot || '',
          snapshot: d.entryImageBase64 || d.exitImageBase64 || null,
          needsVerify: true,
        };
      }

      // Unified single notification across all non-GateControl Staff tabs
      if (window.location.pathname !== '/staff/gate') {
        const flowLabel = d.mode === 'exit' ? 'Check-out' : 'Check-in';
        const formattedPlate = formatLicensePlateDisplay(d.licensePlate);
        const statusSummary = d.errorMessage
          ? d.errorMessage
          : d.isPreBooked
            ? `Pre-booked${d.assignedSlot ? ` (Slot ${d.assignedSlot})` : ''}`
            : d.isRegisteredVehicle
              ? `Member${d.assignedSlot ? ` (Slot ${d.assignedSlot})` : ''}`
              : d.hasSession === false
                ? 'No active session'
                : d.mode === 'exit'
                  ? 'Active session ready for checkout'
                  : `Walk-in guest${d.assignedSlot ? ` (Slot ${d.assignedSlot})` : ''}`;

        if (d.errorMessage || d.hasSession === false) {
          toast.error(`[${gateKey} • ${flowLabel}] ${formattedPlate} — ${statusSummary}`, { id: `gate-event-${gateKey}`, duration: 4500 });
        } else {
          toast.success(`[${gateKey} • ${flowLabel}] ${formattedPlate} — ${statusSummary}`, { id: `gate-event-${gateKey}`, duration: 4500 });
        }
      }
    };
    const onEntrySync = (d) => {
      if (!d?.licensePlate) return;
      const gateKey = String(d.gate || 'ENTRY_1').toUpperCase();
      markBusy(gateKey);
      persistedGateLanesRef.current[gateKey] = {
        role: 'entry',
        plate: d.licensePlate,
        phone: d.verifyData?.phone || '',
        slotCode: d.verifyData?.assignedSlot || '',
        verifyData: d.verifyData || null,
        snapshot: d.entryImageBase64 || null,
      };
    };
    const onExitSync = (d) => {
      if (!d?.invoiceData) return;
      const gateKey = String(d.gate || 'EXIT_1').toUpperCase();
      markBusy(gateKey);
      persistedGateLanesRef.current[gateKey] = {
        role: 'exit',
        plate: d.invoiceData?.session?.licensePlate || d.invoiceData?.licensePlate || '',
        invoiceData: d.invoiceData,
        snapshot: d.exitImageBase64 || null,
      };
    };
    const onReturnedHome = (d) => markIdle(d?.gate || 'ENTRY_1');
    const onBarrierControl = (d) => {
      if (d?.open === false && !d?.holdOpen) markIdle(d?.gate || 'ENTRY_1');
    };
    const onTailgatingAlert = (d) => {
      const gateKey = String(d?.gate || 'ENTRY_1').toUpperCase();
      toast.error(
        `[TAILGATING ALERT • ${gateKey}] Vehicle ${d?.newPlate || 'Unknown'} detected following ${d?.previousPlate || ''}! Barrier closed safely.`,
        { id: `gate-event-${gateKey}`, duration: 7000 }
      );
    };

    const onLaneModeChanged = (d) => {
      const mode = String(d?.mode || '').toUpperCase();
      if (!mode) return;
      rolesRef.current = {
        leftRole: (mode === 'PEAK_EXIT' || mode === 'SWAPPED') ? 'exit' : 'entry',
        rightRole: (mode === 'PEAK_ENTRY' || mode === 'SWAPPED') ? 'entry' : 'exit',
      };
      bgMotionSigRef.current = { ENTRY_1: null, EXIT_1: null };
      bgLastPlateRef.current = { ENTRY_1: { plate: '', at: 0 }, EXIT_1: { plate: '', at: 0 } };
    };

    socket.on('gate:vehicle_detected', onDetected);
    socket.on('kiosk:entry_plate_synced', onEntrySync);
    socket.on('kiosk:exit_plate_synced', onExitSync);
    socket.on('kiosk:returned_home', onReturnedHome);
    socket.on('gate:barrier_control', onBarrierControl);
    socket.on('gate:tailgating_alert', onTailgatingAlert);
    socket.on('gate:lane_mode_changed', onLaneModeChanged);

    return () => {
      socket.off('gate:vehicle_detected', onDetected);
      socket.off('kiosk:entry_plate_synced', onEntrySync);
      socket.off('kiosk:exit_plate_synced', onExitSync);
      socket.off('kiosk:returned_home', onReturnedHome);
      socket.off('gate:barrier_control', onBarrierControl);
      socket.off('gate:tailgating_alert', onTailgatingAlert);
      socket.off('gate:lane_mode_changed', onLaneModeChanged);
    };
  }, [socket]);

  // Background Auto-Scan AI when Staff is on other tabs (outside Gate Control)
  useEffect(() => {
    if (!socket || !isBackgroundStreaming) return undefined;

    const scanBackgroundLane = async (gateKey, videoEl, canvasEl, laneType, roleType) => {
      if (!videoEl || videoEl.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      if (bgScanLockRef.current[gateKey]) return;
      if (activeKioskGatesRef.current[gateKey] || persistedGateLanesRef.current[gateKey]?.plate) return;

      const sig = computeLaneFrameSignature(videoEl, laneType, configRef.current);
      const prev = bgLastPlateRef.current[gateKey];
      const hasRecentPlate = Boolean(prev?.plate && Date.now() - prev.at < 4500);
      if (hasRecentPlate && bgMotionSigRef.current[gateKey] && !hasLaneMotionChanged(bgMotionSigRef.current[gateKey], sig)) {
        return;
      }
      bgMotionSigRef.current[gateKey] = sig;

      const normalizedRole = String(roleType || (laneType === 'exit' ? 'exit' : 'entry')).toLowerCase();
      const frame = captureVideoLaneBase64(videoEl, canvasEl, laneType, configRef.current, normalizedRole);
      if (!frame) return;

      bgScanLockRef.current[gateKey] = true;
      try {
        const aiRes = await apiFetch('/ai/scan-plate', {
          method: 'POST',
          body: JSON.stringify({ image: frame, lane: laneType, gate: gateKey, upright: true, autoScan: true }),
        });
        const aiData = await aiRes.json();
        const rawPlate = aiData?.plate || aiData?.licensePlate || aiData?.data?.licensePlate || aiData?.data?.plate;
        const clean = normalizeLicensePlate(rawPlate);
        if (!aiRes.ok || !aiData?.success || !isLikelyVietnamesePlate(clean)) return;

        const prev = bgLastPlateRef.current[gateKey];
        if (prev && prev.plate === clean && Date.now() - prev.at < 4500) return;
        bgLastPlateRef.current[gateKey] = { plate: clean, at: Date.now() };

        if (String(roleType).toLowerCase() === 'exit') {
          await apiFetch('/sessions/kiosk-exit-scan', {
            method: 'POST',
            body: JSON.stringify({
              licensePlate: clean,
              detectedPlate: clean,
              exitImageBase64: frame,
              gate: gateKey,
              lane: laneType,
            }),
          }).catch(() => {});
        } else {
          await apiFetch('/sessions/verify-plate', {
            method: 'POST',
            body: JSON.stringify({
              licensePlate: clean,
              gate: gateKey,
              entryImageBase64: frame,
            }),
          }).catch(() => {});
        }
      } catch {
        // ignore background scan errors
      } finally {
        bgScanLockRef.current[gateKey] = false;
      }
    };

    const autoTimer = setInterval(() => {
      if (!bgActiveRef.current) return;
      if (localStorage.getItem('valo_auto_scan') === 'false') return;
      const { leftRole, rightRole } = rolesRef.current;

      scanBackgroundLane('ENTRY_1', bgEntryVideoRef.current, bgEntryCanvasRef.current, 'entry', leftRole);
      scanBackgroundLane('EXIT_1', bgExitVideoRef.current, bgExitCanvasRef.current, 'exit', rightRole);
    }, 1500);

    return () => clearInterval(autoTimer);
  }, [socket, isBackgroundStreaming]);

  const contextValue = useMemo(() => ({
    isBackgroundStreaming,
    hasLiveCameras,
    registerGateMeta,
    handoffToBackground,
    claimFromBackground,
    markForegroundActive,
    stopGateCameras,
    stopAllCameras,
    toggleGateCameras,
    toggleLotCamera,
    emitHeartbeat,
    saveGateLaneState,
    getGateLaneState,
    clearGateLaneState,
    isGateBusyAtKiosk,
    setLotAutoScanEnabled: updateLotAutoScan,
    lotCaptureSnapshotRef,
    setLotCheckoutRequest,
    setLotBackgroundAlert,
    openLotCameraModal,
    closeLotCameraModal,
    setLotContextData,
    updateLotFloorCalibration,
    updateLotScanResults,
    clearLotScanSlot,
    resetLotScanResults,
  }), [
    isBackgroundStreaming,
    hasLiveCameras,
    registerGateMeta,
    handoffToBackground,
    claimFromBackground,
    markForegroundActive,
    stopGateCameras,
    stopAllCameras,
    toggleGateCameras,
    toggleLotCamera,
    updateLotAutoScan,
    emitHeartbeat,
    saveGateLaneState,
    getGateLaneState,
    clearGateLaneState,
    isGateBusyAtKiosk,
    openLotCameraModal,
    closeLotCameraModal,
    setLotContextData,
    updateLotFloorCalibration,
    updateLotScanResults,
    clearLotScanSlot,
    resetLotScanResults,
  ]);

  const lotStateValue = useMemo(() => ({
    lotModalOpen,
    lotFloorId,
    lotFloors,
    lotActiveSessions,
    lotDbSlots,
    lotActiveBookings,
    lotActiveHolds,
    lotFloorAiStatusesMap,
    lotAutoScanEnabled,
    lotCheckoutRequest,
    lotBackgroundAlert,
  }), [
    lotModalOpen,
    lotFloorId,
    lotFloors,
    lotActiveSessions,
    lotDbSlots,
    lotActiveBookings,
    lotActiveHolds,
    lotFloorAiStatusesMap,
    lotAutoScanEnabled,
    lotCheckoutRequest,
    lotBackgroundAlert,
  ]);

  return (
    <StaffCameraContext.Provider value={contextValue}>
      <StaffLotStateContext.Provider value={lotStateValue}>
        {children}
      {isBackgroundStreaming && (
        <div
          aria-hidden="true"
          style={{ position: 'fixed', width: 1, height: 1, opacity: 0, pointerEvents: 'none', overflow: 'hidden', left: -9999 }}
        >
          <video ref={bgEntryVideoRef} muted playsInline autoPlay />
          <video ref={bgExitVideoRef} muted playsInline autoPlay />
          <canvas ref={bgEntryCanvasRef} />
          <canvas ref={bgExitCanvasRef} />
        </div>
      )}
      </StaffLotStateContext.Provider>
    </StaffCameraContext.Provider>
  );
}

export function useStaffCamera() {
  return useContext(StaffCameraContext);
}

export function useStaffLotState() {
  return useContext(StaffLotStateContext);
}
