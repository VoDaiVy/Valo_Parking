import { useEffect, useRef, useState } from 'react';
import { Loader2, Pointer } from 'lucide-react';
import backgroundImage from '../../assets/images/Kiosk/BackgroundWelcomeKiosk.png';
import logoImage from '../../assets/images/Kiosk/LogoKiosk.png';
import ParkingFullModal from './ParkingFullModal';
import PlateMismatchModal from './PlateMismatchModal';
import { API_BASE } from '../../services/api';
import { useSocket } from '../../hooks/useSocket';
import { normalizeLicensePlate } from '../../utils/licensePlate';
import {
  captureVideoLaneBase64,
  computeDataUrlMotionSignature,
  computeLaneFrameSignature,
  hasLaneMotionChanged,
  rotateImageBase64,
} from '../../utils/cameraLaneCapture';
import { useQrScannerListener } from '../../hooks/useQrScannerListener';
import { useGateCameraConfig } from '../../hooks/useGateCameraConfig';

const SCAN_ATTEMPTS = 20;
const SCAN_RETRY_DELAY_MS = 800;
const CAMERA_WARMUP_MS = 1200;
const SCAN_TIMEOUT_MS = 11000;
const VIDEO_READY_TIMEOUT_MS = 5000;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isLikelyVietnamesePlate = (plate) => {
  const clean = normalizeLicensePlate(plate);
  return (
    /^\d{2}[A-Z]{1,2}\d{4,5}$/.test(clean) ||
    /^\d{2}[A-Z]\d\d{4,5}$/.test(clean)
  );
};

const plateFingerprint = (plate) => {
  const clean = normalizeLicensePlate(plate);
  if (!clean) return '';
  if (clean.length <= 6) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(-4)}`;
};

export default function KioskWelcome({ syncedEarlyArrival = null, onSyncedEarlyArrivalHandled, onStart, updateFormData, onDirectFastPass, targetGate = 'ENTRY_1', basePath = '/kiosk' }) {
  const socket = useSocket();
  const { cameraConfig } = useGateCameraConfig();
  const cameraConfigRef = useRef(cameraConfig);
  const targetGateRef = useRef(targetGate);
  const [remoteFrame, setRemoteFrame] = useState(null);
  const remoteFrameRef = useRef(null);
  const [isScanning, setIsScanning] = useState(false);
  const isParkingFullRef = useRef(false);
  const [isParkingFull, setIsParkingFull] = useState(false);
  const [, setScanMessage] = useState('Scanning Plate...');
  const [showFullModal, setShowFullModal] = useState(false);
  const [showAlreadyInsideModal, setShowAlreadyInsideModal] = useState(false);
  const [blockingTimedOut, setBlockingTimedOut] = useState(false);
  const blockedStartAtRef = useRef(null);
  const blockedPlateRef = useRef('');
  const [inlineNotice, setInlineNotice] = useState(null);
  const [mismatchData, setMismatchData] = useState(null);
  const [earlyArrivalModal, setEarlyArrivalModal] = useState(null);
  const [vipVehicleModal, setVipVehicleModal] = useState(null);
  const [isConfirmingEarly, setIsConfirmingEarly] = useState(false);
  const cancelledEarlyPlateRef = useRef({ plate: '', until: 0 });
  useEffect(() => {
    cameraConfigRef.current = cameraConfig;
  }, [cameraConfig]);

  useEffect(() => {
    targetGateRef.current = targetGate;
  }, [targetGate]);

  useEffect(() => {
    if (!syncedEarlyArrival?.verifyData?.upcomingBookingTooEarly?.requiresConfirmation) return;
    onSyncedEarlyArrivalHandled?.();
    const plate = normalizeLicensePlate(syncedEarlyArrival.licensePlate);
    if (cancelledEarlyPlateRef.current.plate === plate && Date.now() < cancelledEarlyPlateRef.current.until) return;
    setEarlyArrivalModal({
      plate: syncedEarlyArrival.licensePlate,
      phone: syncedEarlyArrival.verifyData.phone || '',
      imageBase64: syncedEarlyArrival.entryImageBase64 || null,
      qrPayload: syncedEarlyArrival.qrPayload || null,
      verifyData: syncedEarlyArrival.verifyData,
      earlyContext: syncedEarlyArrival.verifyData.upcomingBookingTooEarly,
    });
  }, [syncedEarlyArrival, onSyncedEarlyArrivalHandled]);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const fastPassKeyRef = useRef({ plate: '', key: '' });
  const isUnmountedRef = useRef(false);

  useEffect(() => {
    isUnmountedRef.current = false;
    return () => {
      isUnmountedRef.current = true;
    };
  }, []);

  const getFastPassKey = (plate) => {
    if (fastPassKeyRef.current.plate !== plate) {
      const randomPart = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      fastPassKeyRef.current = { plate, key: `kiosk-entry:${plate}:${randomPart}` };
    }
    return fastPassKeyRef.current.key;
  };


  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };
  const openCameraStream = async () => {
    const cameraOptions = [
      {
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          aspectRatio: { ideal: 16 / 9 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      },
      {
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          aspectRatio: { ideal: 16 / 9 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      },
      {
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      },
      { video: true, audio: false },
    ];

    let lastError;
    for (const constraints of cameraOptions) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraints);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  };

  const configureCameraTrack = async (stream) => {
    const track = stream.getVideoTracks()[0];
    if (!track?.applyConstraints) return;

    const capabilities = track.getCapabilities?.() || {};
    const advanced = [];

    if (capabilities.focusMode?.includes?.('continuous')) {
      advanced.push({ focusMode: 'continuous' });
    }
    if (capabilities.exposureMode?.includes?.('continuous')) {
      advanced.push({ exposureMode: 'continuous' });
    }
    if (capabilities.whiteBalanceMode?.includes?.('continuous')) {
      advanced.push({ whiteBalanceMode: 'continuous' });
    }
    if (capabilities.zoom?.max && capabilities.zoom.max >= 1) {
      advanced.push({ zoom: Math.min(1.1, capabilities.zoom.max) });
    }
    if (capabilities.torch) {
      advanced.push({ torch: false });
    }

    if (!advanced.length) return;

    try {
      await track.applyConstraints({ advanced });
      console.info('[Kiosk scan] Camera track tuned', track.getSettings?.());
    } catch (error) {
      console.info('[Kiosk scan] Camera track tuning skipped', error?.message || error);
    }
  };

  useEffect(() => {
    let isSubscribed = true;
    const checkFullStatus = async () => {
      try {
        const res = await fetch(`${API_BASE}/sessions/check-full`);
        const fullData = await res.json();
        const isFull = Boolean(fullData.success && fullData.data && fullData.data.isFull);
        if (isSubscribed) {
          isParkingFullRef.current = isFull;
          setIsParkingFull(isFull);
        }
      } catch (e) {
        console.warn('Failed to check full status:', e);
      }
    };

    checkFullStatus();
    const interval = setInterval(checkFullStatus, 4000);
    return () => {
      isSubscribed = false;
      clearInterval(interval);
    };
  }, []);

  const lastAiScanAtRef = useRef(0);
  const isScanningRef = useRef(false);

  // Lắng nghe luồng ảnh trực tiếp từ đúng trạm camera của Staff qua Socket
  // Ghép nối 1:1 chính xác theo targetGate ('ENTRY_1' hoặc 'EXIT_1')
  useEffect(() => {
    if (!socket) return;
    const normTargetGate = String(targetGate || 'ENTRY_1').toUpperCase();
    const handleRemoteFrame = (data) => {
      // Ưu tiên khớp chính xác theo gate vật lý
      const dataGate = String(data?.gate || '').toUpperCase();
      const isMatchingGate = dataGate === normTargetGate;
      const isFallbackLane = !dataGate && (
        normTargetGate === 'EXIT_1' ? data?.lane === 'exit' : data?.lane === 'entry'
      );

      if ((isMatchingGate || isFallbackLane) && data?.frameBase64) {
        setRemoteFrame(data.frameBase64);
        remoteFrameRef.current = data.frameBase64;
      }
    };
    socket.on('gate:live_frame', handleRemoteFrame);
    return () => {
      socket.off('gate:live_frame', handleRemoteFrame);
      remoteFrameRef.current = null;
      setRemoteFrame(null);
    };
  }, [socket, targetGate]);

  useEffect(() => {
    let isMounted = true;
    const initCam = async () => {
      try {
        if (!streamRef.current) {
          const stream = await openCameraStream();
          if (!isMounted) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = stream;
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            await videoRef.current.play().catch(() => { });
            await configureCameraTrack(stream);
          }
        }
      } catch (e) {
        console.warn('[KioskWelcome] Background camera warmup skipped:', e?.message);
      }
    };
    initCam();
    return () => {
      isMounted = false;
      stopCamera();
    };
  }, []);

  const waitForVideoFrame = async (video) => {
    const startedAt = Date.now();
    while (Date.now() - startedAt < VIDEO_READY_TIMEOUT_MS) {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight) {
        return true;
      }
      await wait(100);
    }
    return false;
  };

  const buildScanImageBase64 = async () => {
    const cameraLane = targetGate === 'EXIT_1' ? 'exit' : 'entry';
    return captureVideoLaneBase64(videoRef.current, canvasRef.current, cameraLane, cameraConfigRef.current, 'entry');
  };

  const formatVietnamesePlate = (plate) => {
    if (!plate) return null;
    const clean = plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
    let province, series, numbers;
    if (clean.length === 9) {
      if (/^\d{2}[A-Z]\d\d{5}$/.test(clean)) { province = clean.slice(0, 2); series = clean.slice(2, 4); numbers = clean.slice(4); }
      else if (/^\d{2}[A-Z]{2}\d{5}$/.test(clean)) { province = clean.slice(0, 2); series = clean.slice(2, 4); numbers = clean.slice(4); }
    } else if (clean.length === 8) {
      if (/^\d{2}[A-Z]\d{5}$/.test(clean)) { province = clean.slice(0, 2); series = clean.slice(2, 3); numbers = clean.slice(3); }
      else if (/^\d{2}[A-Z]\d\d{4}$/.test(clean)) { province = clean.slice(0, 2); series = clean.slice(2, 4); numbers = clean.slice(4); }
      else if (/^\d{2}[A-Z]{2}\d{4}$/.test(clean)) { province = clean.slice(0, 2); series = clean.slice(2, 4); numbers = clean.slice(4); }
    } else if (clean.length === 7) {
      if (/^\d{2}[A-Z]\d{4}$/.test(clean)) { province = clean.slice(0, 2); series = clean.slice(2, 3); numbers = clean.slice(3); }
    }
    if (province && series && numbers) {
      let formattedNumbers = numbers;
      if (numbers.length === 5) formattedNumbers = `${numbers.slice(0, 3)}.${numbers.slice(3)}`;
      const isMotorbike = /\d/.test(series);
      return isMotorbike ? `${province}-${series} ${formattedNumbers}` : `${province}${series} - ${formattedNumbers}`;
    }
    return clean; // Fallback to raw string
  };

  const captureAndAnalyze = async () => {
    if (!videoRef.current) return null;
    if (!videoRef.current.videoWidth || !videoRef.current.videoHeight) return null;
    const imageBase64 = await buildScanImageBase64();
    if (!imageBase64) return null;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), SCAN_TIMEOUT_MS);

    try {
      const response = await fetch(`${API_BASE}/ai/scan-plate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: imageBase64 }),
        signal: controller.signal,
      });

      const data = await response.json();
      if (response.status === 429) {
        return {
          rateLimited: true,
          retryAfterSeconds: data.retryAfterSeconds || null,
          message: data.message || 'AI plate scanning is temporarily unavailable.',
        };
      }
      const plateVal = data.plate || data.licensePlate || data.data?.licensePlate || data.data?.plate || '';
      const normalizedPlate = normalizeLicensePlate(plateVal);
      if (response.ok && data.success && isLikelyVietnamesePlate(normalizedPlate)) {
        return { plate: normalizedPlate, imageBase64 };
      }
      console.info('[Kiosk scan] AI did not return a valid plate', {
        status: response.status,
        plate: data.plate,
        message: data.message,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    return null;
  };

  const verifyScannedPlate = async ({ plate, imageBase64 }) => {
    const formatted = formatVietnamesePlate(plate);
    if (!formatted) return false;

    // Broadcast directly to staff tab with 0ms latency
    try {
      const ch = new BroadcastChannel('valo_gate_channel');
      ch.postMessage({
        type: 'VEHICLE_DETECTED',
        payload: {
          gate: targetGate || 'ENTRY_1',
          mode: 'entry',
          licensePlate: formatted,
          entryImageBase64: imageBase64,
          vehicleModelInfo: 'Vehicle at Entry Gate',
          timestamp: Date.now(),
        },
      });
      ch.close();
    } catch (_) { }

    // Notify staff gate spotlight immediately via IoT
    fetch(`${API_BASE}/iot/vehicle-detected`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gate: targetGate || 'ENTRY_1',
        mode: 'entry',
        licensePlate: formatted,
        entryImageBase64: imageBase64,
        vehicleModelInfo: 'Vehicle at Entry Gate',
      }),
    }).catch(() => { });

    setScanMessage('Checking registration...');

    const response = await fetch(`${API_BASE}/sessions/verify-plate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licensePlate: formatted, gate: targetGate || 'ENTRY_1' }),
    });
    if (isUnmountedRef.current) return true;
    const data = await response.json();
    if (isUnmountedRef.current) return true;
    const verifyData = data.data || {};

    if (!data.success) {
      updateFormData({ licensePlate: formatted, entryImageBase64: imageBase64 });
      onStart(2);
      return true;
    }

    const triggerAlreadyInsideNotice = (plateKey = '') => {
      const cleanKey = String(plateKey || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
      if (!blockedStartAtRef.current || (cleanKey && blockedPlateRef.current && blockedPlateRef.current !== cleanKey)) {
        blockedStartAtRef.current = Date.now();
        blockedPlateRef.current = cleanKey;
      }
      if (Date.now() - blockedStartAtRef.current >= 180000) {
        setShowAlreadyInsideModal(false);
        setBlockingTimedOut(true);
        if (socket) {
          socket.emit('kiosk:passage_timeout_alert', {
            gate: String(targetGate || 'ENTRY_1').toUpperCase(),
            licensePlate: formatted,
            timestamp: Date.now(),
          });
        }
      } else {
        setShowAlreadyInsideModal(true);
      }
    };

    if (verifyData.isActive) {
      triggerAlreadyInsideNotice(formatted);
      updateFormData({ licensePlate: formatted, entryImageBase64: imageBase64 });
      return true;
    }

    if (verifyData.isMonthly || verifyData.hasPreBooking) {
      const needsReallocation = Boolean(verifyData.requiresSlotReallocation);
      const canFastPassNow = Boolean(verifyData.assignedSlot && !needsReallocation);
      const isPausedResume = Boolean(verifyData.isPausedResume);
      const isAutoReallocated = Boolean(verifyData.slotAutoReallocated);

      updateFormData({
        step3Mode: canFastPassNow ? 'fastpass' : 'policy',
        isMonthly: Boolean(verifyData.isMonthly),
        membershipType: verifyData.membershipType || null,
        hasPreBooking: Boolean(verifyData.hasPreBooking),
        isPausedResume,
        slotAutoReallocated: isAutoReallocated,
        reallocationReason: verifyData.reallocationReason || null,
        remainingHours: verifyData.remainingHours,
        remainingMinutes: verifyData.remainingMinutes,
        bookingEnd: verifyData.bookingEnd || null,
        isVipReallocation: Boolean(verifyData.vipSlotOccupiedByOther),
        requiresVipSlotSelection: Boolean(verifyData.requiresVipSlotSelection),
        vipAvailableSlots: verifyData.vipAvailableSlots || [],
        isBookingReallocation: Boolean(verifyData.isBookingReallocation),
        quotaExhausted: Boolean(verifyData.quotaExhausted),
        originalSlot: verifyData.originalSlot || null,
        selectedSlot: needsReallocation ? null : (verifyData.assignedSlot || null),
        floorId: needsReallocation ? null : (verifyData.assignedFloorId || null),
        bookingId: verifyData.bookingId || null,
        bookingFloorName: verifyData.assignedFloorName || null,
        durationHours: verifyData.bookingDurationHours || 1,
        licensePlate: formatted,
        phone: verifyData.phone || '',
        ticketPackageId: verifyData.bookingTicketPackageId || null,
        entryImageBase64: imageBase64,
        bookingMode: verifyData.bookingMode || 'hourly',
      });

      if (canFastPassNow) {
        if (isPausedResume) {
          if (isAutoReallocated) {
            setScanMessage(`Welcome back! Slot reassigned to ${verifyData.assignedSlot}. Opening barrier...`);
          } else {
            setScanMessage(`Welcome back! Resuming slot ${verifyData.assignedSlot}. Opening barrier...`);
          }
        } else {
          setScanMessage('Opening Barrier & Assigning Slot...');
        }

        try {
          const entryPayload = {
            licensePlate: formatted,
            phone: verifyData.phone || '',
            parkingSlot: verifyData.assignedSlot,
            floorId: verifyData.assignedFloorId,
            durationHours: verifyData.bookingDurationHours || 1,
            entryImageBase64: imageBase64,
            ticketPackageId: verifyData.bookingTicketPackageId || null,
            bookingMode: verifyData.bookingMode || 'hourly',
            bookingId: verifyData.bookingId || null,
            bookingHoldId: null,
            isAutoReallocated,
            entryGate: targetGate || 'ENTRY_1',
          };

          const entryRes = await fetch(`${API_BASE}/sessions/kiosk-entry`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': getFastPassKey(formatted),
            },
            body: JSON.stringify(entryPayload),
          });
          if (isUnmountedRef.current) return true;
          const entryData = await entryRes.json();
          if (isUnmountedRef.current) return true;

          if (entryData.success) {
            onDirectFastPass?.({ ...entryData.data, pass: entryData.pass }, {
              licensePlate: formatted,
              phone: verifyData.phone || '',
              selectedSlot: verifyData.assignedSlot,
              floorId: verifyData.assignedFloorId,
              step3Mode: 'fastpass',
              isMonthly: verifyData.isMonthly,
              hasPreBooking: verifyData.hasPreBooking,
              isPausedResume,
              slotAutoReallocated: isAutoReallocated,
              reallocationReason: verifyData.reallocationReason || null,
              remainingHours: verifyData.remainingHours,
              remainingMinutes: verifyData.remainingMinutes,
              bookingEnd: verifyData.bookingEnd || null,
              entryImageBase64: imageBase64,
            });
            return true;
          }

          const slotConflictCodes = ['EARLY_OCCUPIED', 'SLOT_OCCUPIED', 'SLOT_LOCK_FAILED', 'SLOT_BOOKED', 'SLOT_NO_LONGER_AVAILABLE'];
          if (!slotConflictCodes.includes(entryData?.code)) {
            if (String(entryData?.message || '').includes('lịch sử') || String(entryData?.message || '').toLowerCase().includes('active')) {
              triggerAlreadyInsideNotice(formatted);
            } else {
              setInlineNotice({
                title: 'Check-in Notice',
                message: entryData?.message || 'Unable to auto check-in. Please contact staff or retry.',
              });
            }
            return true;
          }
        } catch (entryErr) {
          if (isUnmountedRef.current) return true;
          console.error('Direct fast pass check-in error:', entryErr);
          setInlineNotice({
            title: 'Check-in Connection Error',
            message: 'Unable to check in automatically. Please try again or contact staff.',
          });
          return true;
        }
      }

      if (isUnmountedRef.current) return true;
      onStart(2);
      return true;
    }

    if (verifyData.upcomingBookingTooEarly?.requiresConfirmation) {
      const cleanEarlyPlate = normalizeLicensePlate(formatted);
      if (
        cancelledEarlyPlateRef.current.plate === cleanEarlyPlate &&
        Date.now() < cancelledEarlyPlateRef.current.until
      ) {
        return true;
      }
      if (cancelledEarlyPlateRef.current.plate && cancelledEarlyPlateRef.current.plate !== cleanEarlyPlate) {
        cancelledEarlyPlateRef.current = { plate: '', until: 0 };
      }
      setEarlyArrivalModal({
        plate: formatted,
        phone: verifyData.phone || '',
        imageBase64,
        qrPayload: null,
        verifyData,
        earlyContext: verifyData.upcomingBookingTooEarly,
      });
      return true;
    }

    const hasReservedSlot = Boolean(
      verifyData.hasPreBooking ||
      verifyData.isVIP ||
      verifyData.isMonthly ||
      verifyData.assignedSlot ||
      verifyData.suggestedSlot
    );

    if (!hasReservedSlot && (isParkingFullRef.current || verifyData.isFull)) {
      setShowFullModal(true);
      updateFormData({ licensePlate: '', phone: '', entryImageBase64: null, isParkingFull: false });
      return true;
    }

    if (verifyData.isRegisteredVehicle || verifyData.isVIP || verifyData.quotaExhausted) {
      updateFormData({
        step3Mode: 'policy',
        licensePlate: formatted,
        entryImageBase64: imageBase64,
        phone: verifyData.phone || '',
        isVIP: !!verifyData.isVIP,
        isRegisteredVehicle: !!verifyData.isRegisteredVehicle,
        quotaExhausted: !!verifyData.quotaExhausted,
        upcomingBookingTooEarly: verifyData.upcomingBookingTooEarly || null,
        suggestedSlot: verifyData.suggestedSlot || null,
        suggestedFloorId: verifyData.suggestedFloorId || null,
        suggestedFloorName: verifyData.suggestedFloorName || null,
        membershipType: verifyData.membershipType || null,
        pricingPackage: verifyData.pricingPackage || null,
        pricingSource: verifyData.pricingSource || 'default',
        ticketPackageId: verifyData.pricingPackage?._id || null,
        bookingMode: 'hourly',
        selectedSlot: null,
        floorId: null,
        bookingFloorName: null,
      });
      onStart(2);
      return true;
    }

    updateFormData({
      step3Mode: 'policy',
      licensePlate: formatted,
      entryImageBase64: imageBase64,
      phone: verifyData.phone || '',
      upcomingBookingTooEarly: verifyData.upcomingBookingTooEarly || null,
      pricingPackage: verifyData.pricingPackage || null,
      pricingSource: verifyData.pricingSource || 'default',
      ticketPackageId: verifyData.pricingPackage?._id || null,
      bookingMode: 'hourly',
      membershipType: verifyData.membershipType || null,
    });
    // Chỉ nhảy thẳng sang Step 2 nếu hệ thống đã có sẵn SĐT của xe; nếu chưa có SĐT thì vào Step 1 để nhập SĐT trước
    onStart(verifyData.phone ? 2 : 1);
    return true;
  };

  const manualRequestedRef = useRef(false);

  const handleStart = async (isAuto = false) => {
    const isAutoScan = isAuto === true;
    if (!isAutoScan) {
      if (qrProcessingRef.current) return;
      manualRequestedRef.current = true;
      setIsScanning(true);
      setScanMessage('Scanning Plate...');
    }
    if (isScanningRef.current) return;
    isScanningRef.current = true;

    try {
      const checkFullPromise = fetch(`${API_BASE}/sessions/check-full`)
        .then((res) => res.json())
        .then((fullData) => {
          isParkingFullRef.current = Boolean(fullData.success && fullData.data && fullData.data.isFull);
        })
        .catch((e) => {
          console.warn('Failed to check full status:', e);
          isParkingFullRef.current = false;
        });

      // 1. Quét trực tiếp từ ảnh camera C270 máy chủ (live frame truyền qua Socket)
      let candidateFrame = remoteFrameRef.current || remoteFrame;

      // Chờ tối đa 2 giây để nhận frame mới nhất từ Camera C270 máy chủ nếu chưa có
      if (!candidateFrame) {
        for (let w = 0; w < 20; w++) {
          await wait(100);
          candidateFrame = remoteFrameRef.current || remoteFrame;
          if (candidateFrame) break;
        }
      }

      // Fallback sang camera local nếu máy chủ chưa stream frame (ví dụ test trực tiếp trên deploy)
      if (!candidateFrame && videoRef.current?.videoWidth) {
        try {
          candidateFrame = await buildScanImageBase64();
        } catch (_) {}
      }

      if (candidateFrame) {
        const cameraLane = targetGate === 'EXIT_1' ? 'exit' : 'entry';
        const usingRemoteStream = Boolean(remoteFrameRef.current);
        // Quét ngầm: 1 lần/nhịp (kèm burst 2 frame để AI chọn ảnh nét nhất); Bấm thủ công: quét tới 3 lần
        for (let attempt = 0; attempt < (isAutoScan && !manualRequestedRef.current ? 1 : 3); attempt++) {
          const frameToScan = remoteFrameRef.current || candidateFrame;
          let burstFrames;
          if (isAutoScan && !manualRequestedRef.current) {
            await wait(120);
            const secondFrame = remoteFrameRef.current || (videoRef.current?.videoWidth ? await buildScanImageBase64().catch(() => null) : null);
            if (secondFrame && secondFrame !== frameToScan) {
              burstFrames = [secondFrame];
            }
          }
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), SCAN_TIMEOUT_MS);
            const response = await fetch(`${API_BASE}/ai/scan-plate`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                image: frameToScan,
                ...(burstFrames ? { frames: burstFrames } : {}),
                upright: usingRemoteStream,
                autoScan: isAutoScan && !manualRequestedRef.current,
                lane: cameraLane,
                gate: targetGate || 'ENTRY_1',
              }),
              signal: controller.signal,
            });
            clearTimeout(timeoutId);
            const data = await response.json();
            const rawPlate = data?.data?.licensePlate || data?.data?.plate || data?.plate;
            const usedFrame = frameToScan;

            if (rawPlate) {
              if (isUnmountedRef.current) return;
              const normalized = normalizeLicensePlate(rawPlate);
              const handled = await verifyScannedPlate({ plate: normalized, imageBase64: usedFrame });
              if (handled || isUnmountedRef.current) return;
              await checkFullPromise;
              if (isUnmountedRef.current) return;
              if (isParkingFullRef.current) {
                setShowFullModal(true);
                return;
              }
              onStart(1);
              return;
            }
          } catch (err) {
            console.warn(`[Kiosk scan] Remote frame AI scan error (attempt ${attempt + 1}):`, err?.message);
          }
          await wait(250);
        }
      }

      // Xe đã lùi ra khỏi khung hình (không còn biển số) -> xóa trạng thái kẹt 3 phút & cooldown hủy early check-in
      blockedStartAtRef.current = null;
      blockedPlateRef.current = '';
      setBlockingTimedOut(false);
      cancelledEarlyPlateRef.current = { plate: '', until: 0 };

      // Nếu sau 3 lần quét vẫn chưa đọc được biển số, chỉ chuyển sang Step 1 nếu khách chủ động bấm
      await checkFullPromise;
      if (isParkingFullRef.current) {
        setShowFullModal(true);
        return;
      }
      if (!isAutoScan || manualRequestedRef.current) {
        onStart(1);
      }
    } finally {
      manualRequestedRef.current = false;
      isScanningRef.current = false;
      setIsScanning(false);
    }
  };

  const modalOpenRef = useRef(false);
  const resumeCooldownUntilRef = useRef(Date.now() + 1200);

  useEffect(() => {
    if (!socket) return undefined;
    socket.emit('kiosk:returned_home', {
      gate: String(targetGate || 'ENTRY_1').toUpperCase(),
      timestamp: Date.now(),
    });
    return undefined;
  }, [socket, targetGate]);

  useEffect(() => {
    modalOpenRef.current = Boolean(showFullModal || showAlreadyInsideModal || inlineNotice || mismatchData || earlyArrivalModal || vipVehicleModal);
  }, [showFullModal, showAlreadyInsideModal, inlineNotice, mismatchData, earlyArrivalModal, vipVehicleModal]);

  const motionSigRef = useRef(null);
  const lastAutoScanAtRef = useRef(0);
  const motionProbeBusyRef = useRef(false);

  // Instant Motion Trigger + nhẹ CPU: chỉ gọi AI ngay khi có xe/chuyển động vào cổng,
  // lúc cổng trống AI nghỉ gần như 100% (heartbeat dự phòng 8s).
  useEffect(() => {
    const interval = setInterval(async () => {
      const now = Date.now();
      if (now < resumeCooldownUntilRef.current) return;
      if (isScanningRef.current || qrProcessingRef.current || modalOpenRef.current || motionProbeBusyRef.current) return;

      const remote = remoteFrameRef.current;
      const hasLocal = Boolean(videoRef.current?.videoWidth);
      if (!remote && !hasLocal) return;

      motionProbeBusyRef.current = true;
      const localLane = targetGateRef.current === 'EXIT_1' ? 'exit' : 'entry';
      try {
        const sig = remote
          ? await computeDataUrlMotionSignature(remote)
          : computeLaneFrameSignature(videoRef.current, localLane, cameraConfigRef.current);

        if (!sig) return;

        const changed = motionSigRef.current
          ? hasLaneMotionChanged(motionSigRef.current, sig, 6.5)
          : true;
        const heartbeatDue = now - lastAutoScanAtRef.current >= 8000;

        if (!changed && !heartbeatDue) return;
        if (changed && now - lastAutoScanAtRef.current < 900) return;

        if (changed) {
          // Chờ ngắn 220ms để tay đặt xe mô hình rút ra hoặc xe tiến vào vùng nét nhất
          await wait(220);
          if (isScanningRef.current || qrProcessingRef.current || modalOpenRef.current) return;
          const settledRemote = remoteFrameRef.current;
          const settledSig = settledRemote
            ? await computeDataUrlMotionSignature(settledRemote)
            : (videoRef.current?.videoWidth ? computeLaneFrameSignature(videoRef.current, localLane, cameraConfigRef.current) : null);
          motionSigRef.current = settledSig || sig;
        } else {
          motionSigRef.current = sig;
        }

        lastAutoScanAtRef.current = Date.now();
        handleStart(true);
      } finally {
        motionProbeBusyRef.current = false;
      }
    }, 160);
    return () => clearInterval(interval);
  }, []);

  const qrProcessingRef = useRef(false);

  // Quét mã QR trực tiếp từ mắt đọc GM65 (USB / UART) ngay tại màn hình Welcome
  const handleHardwareQrScan = async (qrPayload, selectedPlateOverride = null) => {
    if (!qrPayload || qrProcessingRef.current) return;
    qrProcessingRef.current = true;
    isScanningRef.current = true;
    setIsScanning(true);
    setScanMessage('Verifying QR Code & License Plate...');

    try {
      // 1. Ưu tiên lấy frame mới nhất từ camera máy chủ (Socket) hoặc camera local
      let entryImage = remoteFrameRef.current || remoteFrame || null;
      if (!entryImage) {
        try {
          if (!videoRef.current?.videoWidth && !streamRef.current) {
            const stream = await openCameraStream();
            streamRef.current = stream;
            if (videoRef.current) {
              videoRef.current.srcObject = stream;
              await videoRef.current.play().catch(() => { });
            }
            await wait(300);
          }
          if (videoRef.current && videoRef.current.videoWidth) {
            entryImage = await buildScanImageBase64();
          }
        } catch (e) {
          console.warn('Camera snapshot error:', e);
        }
      }

      // 2. Xác thực mã QR và đối chiếu biển số xe thực tế qua API Backend
      const response = await fetch(`${API_BASE}/sessions/kiosk-verify-qr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          qrPayload,
          entryImageBase64: entryImage,
          gate: targetGate || 'ENTRY_1',
          ...(selectedPlateOverride ? { licensePlate: selectedPlateOverride } : {}),
        }),
      });
      const qrData = await response.json();

      if (!qrData.success) {
        setIsScanning(false);
        setScanMessage('Scanning Plate...');
        setInlineNotice({
          title: 'QR Verification Failed',
          message: qrData.message || 'Invalid QR code!',
        });
        return;
      }

      if (qrData.requiresVehicleSelection && Array.isArray(qrData.availableVehicles) && qrData.availableVehicles.length > 0) {
        setIsScanning(false);
        setScanMessage('Scanning Plate...');
        setVipVehicleModal({
          qrPayload,
          entryImage,
          vehicles: qrData.availableVehicles,
        });
        return;
      }

      if (
        String(qrPayload).trim().startsWith('VALO_SESSION_EXIT:') ||
        (Array.isArray(qrData.allowedActions) && qrData.allowedActions.includes('CHECK_OUT') && !qrData.allowedActions.includes('CHECK_IN'))
      ) {
        setIsScanning(false);
        setScanMessage('Scanning Plate...');
        setShowAlreadyInsideModal(true);
        return;
      }

      // 3. KIỂM TRA ĐỐI CHIẾU BIỂN SỐ THỰC TẾ VS MÃ QR (ANTI-FRAUD CHECK)
      if (qrData.isPlateMatched === false) {
        setIsScanning(false);
        setScanMessage('Scanning Plate...');
        setMismatchData({
          qrPlate: qrData.licensePlate,
          detectedPlate: qrData.detectedPlate,
          reason: qrData.mismatchReason,
          entryImageBase64: entryImage,
        });
        return;
      }

      const cleanPlate = (qrData.licensePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
      const phone = qrData.phone || '';

      // 4. Kiểm tra thông tin xe / đặt chỗ / VIP
      const verifyRes = await fetch(`${API_BASE}/sessions/verify-plate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licensePlate: cleanPlate, gate: targetGate || 'ENTRY_1' }),
      });
      const verifyJson = await verifyRes.json();
      const verifyData = verifyJson.success ? verifyJson.data : null;

      if (verifyData?.isActive) {
        setIsScanning(false);
        setScanMessage('Scanning Plate...');
        setShowAlreadyInsideModal(true);
        return;
      }

      const earlyQrContext = verifyData?.upcomingBookingTooEarly || qrData.upcomingBookingTooEarly;
      if (earlyQrContext?.requiresConfirmation) {
        cancelledEarlyPlateRef.current = { plate: '', until: 0 };
        setIsScanning(false);
        setScanMessage('Scanning Plate...');
        setEarlyArrivalModal({
          plate: cleanPlate,
          phone: phone || verifyData?.phone || '',
          imageBase64: entryImage,
          qrPayload,
          verifyData: verifyData || {},
          earlyContext: earlyQrContext,
        });
        return;
      }

      // 5. Nếu là Khách VIP hoặc Đặt trước -> Tự động tạo phiên check-in & Mở barrier & Chuyển thẳng đến màn hình chỉ ô đỗ
      if (verifyData && (verifyData.hasPreBooking || verifyData.isMonthly) && !verifyData.requiresSlotReallocation && verifyData.assignedSlot) {
        const isPausedResume = Boolean(verifyData.isPausedResume);
        const isAutoReallocated = Boolean(verifyData.slotAutoReallocated);

        if (isPausedResume) {
          if (isAutoReallocated) {
            setScanMessage(`Welcome back! Slot reassigned to ${verifyData.assignedSlot}. Opening barrier...`);
          } else {
            setScanMessage(`Welcome back! Resuming slot ${verifyData.assignedSlot}. Opening barrier...`);
          }
        } else {
          setScanMessage('Opening Barrier & Assigning Slot...');
        }

        const entryPayload = {
          qrPayload,
          licensePlate: cleanPlate,
          phone: phone || verifyData.phone || '',
          parkingSlot: verifyData.assignedSlot,
          floorId: verifyData.assignedFloorId,
          durationHours: verifyData.bookingDurationHours || 1,
          entryImageBase64: entryImage,
          ticketPackageId: verifyData.pricingPackage?._id || null,
          bookingMode: verifyData.bookingMode || 'hourly',
          bookingId: verifyData.bookingId || null,
          bookingHoldId: null,
          isAutoReallocated,
          entryGate: targetGate || 'ENTRY_1',
        };

        const entryRes = await fetch(`${API_BASE}/sessions/kiosk-entry`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': getFastPassKey(cleanPlate),
          },
          body: JSON.stringify(entryPayload),
        });
        if (isUnmountedRef.current) return;
        const entryData = await entryRes.json();
        if (isUnmountedRef.current) return;

        if (entryData.success) {
          stopCamera();
          setIsScanning(false);
          onDirectFastPass?.({ ...entryData.data, pass: entryData.pass }, {
            qrPayload,
            licensePlate: cleanPlate,
            phone: phone || verifyData.phone || '',
            selectedSlot: verifyData.assignedSlot,
            floorId: verifyData.assignedFloorId,
            step3Mode: 'fastpass',
            isMonthly: verifyData.isMonthly,
            hasPreBooking: verifyData.hasPreBooking,
            isPausedResume,
            slotAutoReallocated: isAutoReallocated,
            reallocationReason: verifyData.reallocationReason || null,
            remainingHours: verifyData.remainingHours,
            remainingMinutes: verifyData.remainingMinutes,
            bookingEnd: verifyData.bookingEnd || null,
            entryImageBase64: entryImage,
          });
          return;
        }

        const qrSlotConflictCodes = ['EARLY_OCCUPIED', 'SLOT_OCCUPIED', 'SLOT_LOCK_FAILED', 'SLOT_BOOKED', 'SLOT_NO_LONGER_AVAILABLE'];
        if (!qrSlotConflictCodes.includes(entryData?.code)) {
          stopCamera();
          setIsScanning(false);
          setInlineNotice({
            title: 'Check-in Notice',
            message: entryData?.message || 'Unable to check in automatically. Please contact staff.',
          });
          return;
        }
      }

      if (!verifyData?.isMonthly && !verifyData?.hasPreBooking && (isParkingFullRef.current || verifyData?.isFull)) {
        stopCamera();
        setIsScanning(false);
        setShowFullModal(true);
        return;
      }

      // 6. Nếu xe cần chọn ô đỗ mới hoặc cần duyệt lại
      const needsReallocation = Boolean(verifyData?.requiresSlotReallocation);
      updateFormData({
        qrPayload,
        licensePlate: cleanPlate,
        phone: phone || verifyData?.phone || '',
        entryImageBase64: entryImage,
        step3Mode: 'policy',
        isMonthly: verifyData?.isMonthly || false,
        isVIP: Boolean(verifyData?.isVIP),
        membershipType: verifyData?.membershipType || null,
        hasPreBooking: verifyData?.hasPreBooking || false,
        isPausedResume: Boolean(verifyData?.isPausedResume),
        reallocationReason: verifyData?.reallocationReason || null,
        remainingHours: verifyData?.remainingHours,
        remainingMinutes: verifyData?.remainingMinutes,
        bookingEnd: verifyData?.bookingEnd || null,
        isVipReallocation: Boolean(verifyData?.vipSlotOccupiedByOther),
        requiresVipSlotSelection: Boolean(verifyData?.requiresVipSlotSelection),
        vipAvailableSlots: verifyData?.vipAvailableSlots || [],
        isBookingReallocation: Boolean(verifyData?.isBookingReallocation),
        quotaExhausted: Boolean(verifyData?.quotaExhausted),
        originalSlot: verifyData?.originalSlot || null,
        upcomingBookingTooEarly: verifyData?.upcomingBookingTooEarly || null,
        selectedSlot: needsReallocation ? null : (verifyData?.assignedSlot || null),
        floorId: needsReallocation ? null : (verifyData?.assignedFloorId || null),
        bookingFloorName: verifyData?.assignedFloorName || null,
        bookingId: verifyData?.bookingId || null,
        ticketPackageId: verifyData?.bookingTicketPackageId || null,
        bookingMode: verifyData?.bookingMode || 'hourly',
        durationHours: verifyData?.bookingDurationHours || 1,
      });

      stopCamera();
      setIsScanning(false);
      onStart(2);

    } catch (err) {
      console.error('Error during QR hardware scan:', err);
      setIsScanning(false);
      setInlineNotice({
        title: 'Scanner Error',
        message: 'Error processing QR code from hardware scanner!',
      });
    } finally {
      qrProcessingRef.current = false;
      isScanningRef.current = false;
      setIsScanning(false);
    }
  };

  useQrScannerListener(handleHardwareQrScan, !showFullModal && !showAlreadyInsideModal && !inlineNotice && !mismatchData && !earlyArrivalModal && !vipVehicleModal);

  // Nhận lệnh điều phối từ Shared GM65 Smart Router (cắm ở máy Staff)
  const handleHardwareQrScanRef = useRef(handleHardwareQrScan);
  useEffect(() => {
    handleHardwareQrScanRef.current = handleHardwareQrScan;
  });
  useEffect(() => {
    if (!socket) return undefined;
    const normGate = String(targetGate || 'ENTRY_1').toUpperCase();
    const onGm65Routed = (data) => {
      if (!data?.qrPayload || data.direction !== 'CHECK_IN') return;
      if (String(data.gate || '').toUpperCase() !== normGate) return;
      if (data.imageBase64) {
        remoteFrameRef.current = data.imageBase64;
      }
      handleHardwareQrScanRef.current?.(data.qrPayload);
    };
    socket.on('kiosk:gm65_routed', onGm65Routed);
    return () => socket.off('kiosk:gm65_routed', onGm65Routed);
  }, [socket, targetGate]);

  const handleCancelEarlyArrival = () => {
    if (earlyArrivalModal?.plate) {
      cancelledEarlyPlateRef.current = {
        plate: normalizeLicensePlate(earlyArrivalModal.plate),
        until: Date.now() + 30000,
      };
    }
    setEarlyArrivalModal(null);
  };

  const handleConfirmEarlyArrival = async () => {
    if (!earlyArrivalModal || isConfirmingEarly) return;
    const ctx = earlyArrivalModal.earlyContext || {};
    const canUseBookedSlot = Boolean(ctx.bookedSlotAvailableNow);
    const bookedSlotCode = ctx.parkingSlot || ctx.slotCode;

    if (!canUseBookedSlot) {
      const fallbackMode = ctx.canSwapFullWindow ? 'SWAP_BOOKING_SLOT' : 'TEMP_SLOT_MOVE';
      updateFormData({
        step3Mode: 'policy',
        qrPayload: earlyArrivalModal.qrPayload || null,
        licensePlate: earlyArrivalModal.plate,
        phone: earlyArrivalModal.phone || '',
        entryImageBase64: earlyArrivalModal.imageBase64 || null,
        bookingId: ctx.bookingId || null,
        upcomingBookingTooEarly: ctx,
        earlyCheckInAccepted: true,
        earlyCheckInMode: fallbackMode,
        pricingPackage: earlyArrivalModal.verifyData?.pricingPackage || null,
        pricingSource: earlyArrivalModal.verifyData?.pricingSource || 'default',
        ticketPackageId: ctx.ticketPackageId || earlyArrivalModal.verifyData?.pricingPackage?._id || null,
        bookingMode: 'hourly',
        selectedSlot: null,
        floorId: null,
        bookingFloorName: null,
      });
      setEarlyArrivalModal(null);
      onStart(2);
      return;
    }

    setIsConfirmingEarly(true);
    try {
      const entryRes = await fetch(`${API_BASE}/sessions/kiosk-entry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': getFastPassKey(`${earlyArrivalModal.plate}-early-${ctx.bookingId || 'bk'}`),
        },
        body: JSON.stringify({
          qrPayload: earlyArrivalModal.qrPayload || null,
          licensePlate: earlyArrivalModal.plate,
          phone: earlyArrivalModal.phone || '',
          parkingSlot: bookedSlotCode,
          floorId: ctx.floorId,
          durationHours: 1,
          entryImageBase64: earlyArrivalModal.imageBase64 || null,
          ticketPackageId: ctx.ticketPackageId || earlyArrivalModal.verifyData?.pricingPackage?._id || null,
          bookingMode: 'hourly',
          bookingId: ctx.bookingId,
          bookingHoldId: null,
          earlyCheckInAccepted: true,
          earlyCheckInMode: 'BOOKED_SLOT',
          entryGate: targetGate || 'ENTRY_1',
        }),
      });
      if (isUnmountedRef.current) return;
      const entryData = await entryRes.json();
      if (entryData.success) {
        stopCamera();
        setEarlyArrivalModal(null);
        onDirectFastPass?.({ ...entryData.data, pass: entryData.pass }, {
          qrPayload: earlyArrivalModal.qrPayload || null,
          licensePlate: earlyArrivalModal.plate,
          phone: earlyArrivalModal.phone || '',
          selectedSlot: bookedSlotCode,
          floorId: ctx.floorId,
          step3Mode: 'fastpass',
          hasPreBooking: true,
          bookingId: ctx.bookingId,
          upcomingBookingTooEarly: ctx,
          earlyCheckInAccepted: true,
          earlyCheckInMode: 'BOOKED_SLOT',
          bookingEnd: ctx.scheduledEnd || null,
          entryImageBase64: earlyArrivalModal.imageBase64 || null,
        });
        return;
      }
      // A failed entry request does not prove that the booked slot is occupied.
      // Keep the confirmation visible and show the actual backend failure.
      setInlineNotice({
        title: 'Check-in Error',
        message: entryData.message || 'Unable to check in. Please try again or contact staff.',
      });
    } catch (err) {
      console.error('Early check-in confirm error:', err);
      setInlineNotice({
        title: 'Check-in Error',
        message: 'Unable to complete early check-in. Please try again or contact staff.',
      });
      setEarlyArrivalModal(null);
    } finally {
      setIsConfirmingEarly(false);
    }
  };

  return (
    <div className="kiosk-welcome relative w-full h-full flex items-center justify-center bg-gray-900 overflow-hidden font-sans">
      {/* Background Image */}
      <div
        className="absolute inset-0 z-0 bg-cover bg-center blur-sm scale-105 opacity-90"
        style={{ backgroundImage: `url(${backgroundImage})` }}
      ></div>

      {/* Main Card */}
      <div className="relative z-10 bg-white/95 backdrop-blur-md w-[calc(100%-2rem)] sm:w-[85%] max-w-[1000px] rounded-[32px] shadow-[0_30px_60px_rgba(0,0,0,0.3)] p-5 sm:p-8 lg:p-16 flex flex-col items-center">

        <div className="relative self-end w-28 mb-2 sm:mb-0 sm:absolute sm:top-5 sm:right-0 sm:w-44">
          <img src={logoImage} alt="Valo Parking" className="w-full h-auto object-contain" />
        </div>

        <div className="w-full text-left mt-2 sm:mt-8 mb-6 sm:mb-10">
          <h2 className="text-2xl sm:text-4xl font-extrabold text-[#0f172a] tracking-tight mb-2">WELCOME TO</h2>
          <h1
            className="text-[clamp(2.5rem,8vw,100px)] font-black tracking-tight leading-none text-[#FFEB00]"
            style={{ textShadow: '2px 4px 10px rgba(0,0,0,0.3), 1px 1px 0px #0f172a' }}
          >
            VALO PARKING
          </h1>
          <p className="text-base sm:text-2xl font-bold text-gray-600 mt-6 tracking-wide">
            Fast, Secure, and Fully Automated Experience
          </p>
        </div>

        <button
          onClick={() => handleStart(false)}
          disabled={isScanning}
          className="mt-6 sm:mt-12 bg-[#FFEB00] hover:bg-[#FFE000] text-[#0f172a] font-black text-xl sm:text-3xl px-5 sm:px-16 py-4 sm:py-6 rounded-full flex items-center gap-4 transition-all shadow-[0_15px_30px_rgba(255,235,0,0.4)] border border-[#F2D600] group w-full min-w-0 sm:w-auto sm:min-w-[400px] max-w-full justify-center hover:shadow-[0_20px_40px_rgba(255,235,0,0.6)] active:scale-95 active:shadow-md cursor-pointer"
        >
          {isScanning ? 'Scanning...' : 'Click to start'}
          {isScanning ? (
            <Loader2 size={36} className="animate-spin" strokeWidth={2.5} />
          ) : (
            <Pointer size={36} className="transform -rotate-12 group-hover:scale-110 transition-transform" strokeWidth={2.5} />
          )}
        </button>

      </div>

      <video
        ref={videoRef}
        className="absolute h-px w-px opacity-0 pointer-events-none"
        playsInline
        muted
        aria-hidden="true"
      />
      <canvas
        ref={canvasRef}
        className="absolute h-px w-px opacity-0 pointer-events-none"
        aria-hidden="true"
      />

      <ParkingFullModal
        isOpen={showFullModal}
        onClose={() => {
          setShowFullModal(false);
          window.location.replace(basePath);
        }}
      />

      <ParkingFullModal
        isOpen={showAlreadyInsideModal}
        title="ALREADY INSIDE"
        message="This vehicle is already inside the parking lot! Please reverse and clear the lane."
        onClose={() => {
          setShowAlreadyInsideModal(false);
        }}
      />

      {blockingTimedOut && (
        <div className="fixed inset-0 z-[1050] bg-black/85 backdrop-blur-sm flex items-center justify-center p-6 select-none">
          <div className="max-w-lg w-full bg-[#111827] border-2 border-red-500 rounded-3xl p-8 text-center shadow-2xl">
            <h2 className="text-2xl font-black text-red-400 uppercase tracking-wide mb-3">
              Entry Lane Blocked (3+ Min)
            </h2>
            <p className="text-white text-base font-semibold leading-relaxed mb-2">
              This vehicle is already checked into the parking lot. Please reverse and clear the entry lane immediately.
            </p>
            <p className="text-gray-400 text-sm">
              Do not tap the screen. This alert clears automatically once the vehicle leaves the camera zone.
            </p>
          </div>
        </div>
      )}

      <ParkingFullModal
        isOpen={!!inlineNotice}
        title={inlineNotice?.title || 'NOTICE'}
        message={inlineNotice?.message || ''}
        onClose={() => {
          setInlineNotice(null);
        }}
      />

      {/* Plate Mismatch & Anti-Fraud Alert Modal */}
      <PlateMismatchModal
        isOpen={!!mismatchData}
        qrPlate={mismatchData?.qrPlate || ''}
        detectedPlate={mismatchData?.detectedPlate || ''}
        entryImageBase64={mismatchData?.entryImageBase64 || null}
        reason={mismatchData?.reason || ''}
        onClose={() => {
          setMismatchData(null);
        }}
      />

      {/* VIP Multi-Vehicle Selection Modal */}
      {vipVehicleModal && (
        <div className="fixed inset-0 z-[1065] bg-black/80 backdrop-blur-sm flex items-center justify-center p-6 select-none">
          <div className="max-w-lg w-full bg-[#0f172a] border-2 border-purple-400 rounded-3xl p-7 shadow-2xl text-white">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-purple-400/15 border border-purple-400/40 text-purple-300 text-xs font-extrabold uppercase tracking-wider mb-3">
              VIP Membership • Select Vehicle
            </div>
            <h2 className="text-2xl font-black text-white mb-2">Which vehicle are you driving?</h2>
            <p className="text-slate-300 text-sm mb-4">
              Your VIP account has multiple registered vehicles. Tap your vehicle below to continue.
            </p>
            <div className="space-y-2.5 max-h-64 overflow-y-auto mb-5">
              {vipVehicleModal.vehicles.map((veh) => (
                <button
                  key={veh._id || veh.licensePlate}
                  type="button"
                  disabled={veh.isActiveInside}
                  onClick={() => {
                    const { qrPayload: savedQr } = vipVehicleModal;
                    setVipVehicleModal(null);
                    handleHardwareQrScan(savedQr, veh.licensePlate);
                  }}
                  className="w-full flex items-center justify-between p-4 rounded-2xl border border-slate-700 bg-slate-800/80 hover:border-purple-400 hover:bg-purple-500/15 transition text-left cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <div>
                    <div className="text-lg font-black text-white tracking-wide">{veh.licensePlate}</div>
                    {(veh.brand || veh.model || veh.color) && (
                      <div className="text-xs text-slate-400">
                        {[veh.brand, veh.model, veh.color].filter(Boolean).join(' • ')}
                      </div>
                    )}
                  </div>
                  <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                    veh.isActiveInside
                      ? 'bg-red-500/20 text-red-300'
                      : 'bg-purple-500/20 text-purple-300'
                  }`}>
                    {veh.isActiveInside ? 'Inside Lot' : 'Select'}
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setVipVehicleModal(null)}
              className="w-full py-3.5 rounded-2xl border border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-base cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Early Check-in Confirmation Modal */}
      {earlyArrivalModal && (() => {
        const ctx = earlyArrivalModal.earlyContext || {};
        const startTimeStr = ctx.scheduledStart
          ? new Date(ctx.scheduledStart).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
          : '--:--';
        const graceTimeStr = ctx.graceEntryTime
          ? new Date(ctx.graceEntryTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
          : '--:--';
        const feeFormatted = Number(ctx.earlyFeeAmount || 0).toLocaleString('vi-VN');
        const canUseBookedSlot = Boolean(ctx.bookedSlotAvailableNow);
        const bookedSlotCode = ctx.parkingSlot || ctx.slotCode;

        return (
          <div className="fixed inset-0 z-[1060] bg-black/80 backdrop-blur-sm flex items-center justify-center p-6 select-none">
            <div className={`max-w-lg w-full bg-[#0f172a] border-2 rounded-3xl p-7 shadow-2xl text-white ${canUseBookedSlot ? 'border-emerald-400' : 'border-orange-500'}`}>
              <div className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wider mb-3 border ${
                canUseBookedSlot
                  ? 'bg-emerald-400/15 border-emerald-400/40 text-emerald-300'
                  : 'bg-orange-500/15 border-orange-500/40 text-orange-300'
              }`}>
                {canUseBookedSlot
                  ? `Early Check-in • ${ctx.earlyMinutes} min early`
                  : `Slot ${bookedSlotCode} Busy • ${ctx.earlyMinutes} min early`}
              </div>

              <h2 className="text-2xl font-black text-white mb-4">
                {canUseBookedSlot
                  ? `Park in Booked Slot ${bookedSlotCode}?`
                  : 'Choose Another Slot for Early Entry'}
              </h2>

              <div className="rounded-2xl bg-slate-800/80 border border-slate-700 p-4 mb-4 space-y-2.5 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Vehicle / Booking</span>
                  <span className="font-bold text-white">{earlyArrivalModal.plate} • {startTimeStr}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Booked Slot</span>
                  <span className={`font-black ${canUseBookedSlot ? 'text-emerald-300' : 'text-orange-400'}`}>
                    {bookedSlotCode} ({canUseBookedSlot ? 'Available Now' : 'Occupied'})
                  </span>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-slate-700/80">
                  <span className="text-slate-400">Early Surcharge (at checkout)</span>
                  <span className="font-black text-amber-300 text-base">
                    {feeFormatted} VND {ctx.feeType !== 'fixed' && `(${ctx.surchargePercent}%)`}
                  </span>
                </div>
              </div>

              <p className="text-slate-300 text-xs leading-relaxed mb-5">
                {canUseBookedSlot
                  ? `You can enter and park directly in your booked slot ${bookedSlotCode} now.`
                  : ctx.canSwapFullWindow
                    ? `Slot ${bookedSlotCode} is currently occupied. Please select another slot for your booking.`
                    : `Slot ${bookedSlotCode} is occupied. Pick a temporary slot now and move to ${bookedSlotCode} at ${graceTimeStr}.`}
              </p>

              <div className="grid grid-cols-2 gap-4">
                <button
                  type="button"
                  disabled={isConfirmingEarly}
                  onClick={handleCancelEarlyArrival}
                  className="py-3.5 px-5 rounded-2xl border border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-base transition-colors cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isConfirmingEarly}
                  onClick={handleConfirmEarlyArrival}
                  className={`py-3.5 px-5 rounded-2xl font-black text-base transition-colors cursor-pointer disabled:opacity-50 ${
                    canUseBookedSlot
                      ? 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
                      : 'bg-orange-400 hover:bg-orange-300 text-slate-950'
                  }`}
                >
                  {isConfirmingEarly
                    ? 'Processing...'
                    : canUseBookedSlot
                      ? `Park in ${bookedSlotCode}`
                      : 'Choose Another Slot'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
