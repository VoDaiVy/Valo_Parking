import { useState, useEffect, useRef, useCallback } from 'react';
import toast from 'react-hot-toast';
import { entryAssignment, activeEntryAssignment, acceptEntrySync } from '../../../utils/gateEntryAssignment';
import { API_BASE } from '../../../services/api';
import { getFloorSlots } from '../../../services/parkingFloorService';
import {
  createBookingHold,
  getActiveHolds,
  getActiveMapBookings,
  releaseBookingHold,
} from '../../../services/bookingService';
import { normalizeLicensePlate, formatLicensePlateDisplay } from '../../../utils/licensePlate';
import { cropImageDataUrlForLane } from '../../../utils/cameraLaneCapture';
import { normalizeSlotCodeLocal, formatGateCurrency } from './gateControlUtils';

/**
 * Reusable controller hook for an Entry-role lane (used by ENTRY_1 normally, and by EXIT_1 when PEAK_ENTRY is active).
 */
export function useEntryLaneController({
  gate = 'ENTRY_1',
  cameraLane = 'entry',
  snapshot,
  setSnapshot,
  floors,
  activeSessionsList,
  captureFrame,
  cameraConfigRef,
  triggerBarrier,
  refreshFloorsAndSessions,
  emitKioskEntrySync,
}) {
  const [plate, setPlate] = useState('');
  const [phone, setPhone] = useState('');
  const [vehicleType] = useState('car');
  const [floorId, setFloorId] = useState('');
  const [slotCode, setSlotCode] = useState('');
  const [floorSlotsData, setFloorSlotsData] = useState([]);
  const [activeHoldsList, setActiveHoldsList] = useState([]);
  const [activeMapBookings, setActiveMapBookings] = useState([]);
  const [isLoadingFloorSlots, setIsLoadingFloorSlots] = useState(false);
  const [slotPickerOpen, setSlotPickerOpen] = useState(false);
  const [slotFilterMode, setSlotFilterMode] = useState('available');
  const [verifyData, setVerifyData] = useState(null);
  const [isScanning, setIsScanning] = useState(false);
  const [isCheckingIn, setIsCheckingIn] = useState(false);
  const [dismissSameOwnerBooking, setDismissSameOwnerBooking] = useState(false);

  const scanLockRef = useRef(false);
  const snapshotRef = useRef(snapshot);
  const plateRef = useRef(plate);
  const phoneRef = useRef(phone);
  const otherSelectedSlotKeyRef = useRef('');
  const lastVerifiedPlateRef = useRef('');
  const verificationSequence = useRef(0);
  const entrySyncRef = useRef(null);
  const syncedHoldRef = useRef(null);
  const lastScannedPlateRef = useRef('');
  const justCompletedPlateRef = useRef('');
  const emptyFramesCountRef = useRef(0);

  const setOtherSelectedSlotKey = useCallback((key) => {
    otherSelectedSlotKeyRef.current = key || '';
  }, []);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    plateRef.current = plate;
  }, [plate]);

  useEffect(() => {
    phoneRef.current = phone;
  }, [phone]);

  const reset = useCallback(() => {
    verificationSequence.current++;
    entrySyncRef.current = { at: Date.now() };
    syncedHoldRef.current = null;
    scanLockRef.current = false;
    setIsScanning(false);
    emptyFramesCountRef.current = 0;
    lastScannedPlateRef.current = '';
    justCompletedPlateRef.current = '';
    lastVerifiedPlateRef.current = '';
    toast.dismiss(`entry-verify-${gate}`);
    toast.dismiss(`gate-scan-${gate}`);
    toast.dismiss(`remote-detect-${gate}`);
    setPlate('');
    setPhone('');
    setSlotCode('');
    setVerifyData(null);
    setSnapshot(null);
    setSlotPickerOpen(false);
    setDismissSameOwnerBooking(false);
  }, [gate, setSnapshot]);

  const applySyncedEntry = useCallback((payload) => {
    const accepted = acceptEntrySync(entrySyncRef.current, payload, gate);
    if (!accepted) return false;
    entrySyncRef.current = accepted;
    if (accepted.committed || payload.entryStage === 'held') verificationSequence.current++;
    const data = accepted.committed ? { ...payload.session, isActive: true } : payload.verifyData;
    setPlate(formatLicensePlateDisplay(accepted.plate));
    lastVerifiedPlateRef.current = accepted.plate;
    const samePlate = normalizeLicensePlate(plateRef.current) === accepted.plate;
    plateRef.current = accepted.plate;
    syncedHoldRef.current = payload.entryStage === 'held' ? payload.hold : null;
    setVerifyData(current => payload.entryStage === 'held' && samePlate ? { ...current, ...data } : data);
    setSlotCode(accepted.slotCode);
    setFloorId(accepted.floorId);
    setPhone(current => data.phone || data.registeredVehicleInfo?.phone || (payload.entryStage === 'held' && samePlate ? current : ''));
    if (payload.entryImageBase64) setSnapshot(payload.entryImageBase64);
    return true;
  }, [gate, setSnapshot]);

  const effectiveFloorId = floorId || floors[0]?._id || '';
  useEffect(() => {
    const assigned = activeEntryAssignment(plate, activeSessionsList);
    if (!assigned?.slotCode || !assigned.floorId) return;
    const timer = setTimeout(() => {
      verificationSequence.current++;
      entrySyncRef.current = { ...entrySyncRef.current, at: Date.now(), plate: normalizeLicensePlate(plate), committed: true };
      syncedHoldRef.current = null;
      setFloorId(assigned.floorId);
      setSlotCode(assigned.slotCode);
      setVerifyData(current => ({ ...current, isActive: true, parkingSlot: assigned.slotCode, floorId: assigned.floorId }));
    }, 0);
    return () => clearTimeout(timer);
  }, [plate, activeSessionsList]);

  const fetchFloorSlotOptions = useCallback(async (targetFloorId) => {
    if (!targetFloorId) {
      setFloorSlotsData([]);
      return;
    }
    setIsLoadingFloorSlots(true);
    try {
      const [slotsRes, holdsRes, bookingsRes] = await Promise.all([
        getFloorSlots(targetFloorId),
        getActiveHolds().catch(() => ({ ok: false })),
        getActiveMapBookings().catch(() => ({ ok: false })),
      ]);
      if (slotsRes?.ok && Array.isArray(slotsRes.data?.data)) {
        setFloorSlotsData(slotsRes.data.data);
      }
      if (holdsRes?.ok && Array.isArray(holdsRes.data?.data)) {
        setActiveHoldsList(holdsRes.data.data);
      }
      if (bookingsRes?.ok && Array.isArray(bookingsRes.data?.data)) {
        setActiveMapBookings(bookingsRes.data.data);
      }
    } catch (e) {
      console.error(`[${gate}] Error fetching floor slots:`, e);
    } finally {
      setIsLoadingFloorSlots(false);
    }
  }, [gate]);

  useEffect(() => {
    if (!effectiveFloorId) return undefined;
    const timer = setTimeout(() => {
      fetchFloorSlotOptions(effectiveFloorId);
    }, 0);
    return () => clearTimeout(timer);
  }, [effectiveFloorId, fetchFloorSlotOptions]);

  const handlePlateChange = useCallback((nextVal) => {
    verificationSequence.current++;
    const upper = String(nextVal || '').toUpperCase();
    if (normalizeLicensePlate(upper) !== normalizeLicensePlate(plateRef.current)) {
      entrySyncRef.current = { at: Date.now() };
      syncedHoldRef.current = null;
      lastVerifiedPlateRef.current = '';
      setVerifyData(null);
      setPhone('');
      phoneRef.current = '';
      setSlotCode('');
    }
    plateRef.current = upper;
    setPlate(upper);
    setDismissSameOwnerBooking(false);
  }, []);

  const verifyPlate = useCallback(async (plateToCheck, imageOverride = null, isSilent = false, phoneToCheck = null) => {
    const cleanPlate = normalizeLicensePlate(plateToCheck || plate);
    if (!cleanPlate) return;
    const sequence = ++verificationSequence.current;

    try {
      const activePhone = phoneToCheck !== null ? phoneToCheck : phoneRef.current;
      const res = await fetch(`${API_BASE}/sessions/verify-plate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('accessToken')}`,
        },
        body: JSON.stringify({
          licensePlate: cleanPlate,
          phone: activePhone || undefined,
          gate,
        }),
      });
      const data = await res.json();
      if (sequence !== verificationSequence.current) return;
      if (data.success && data.data) {
        const v = data.data;
        const synced = entrySyncRef.current;
        if (v.verifiedAt && v.verifiedAt < (synced?.at || 0)) return;
        if (synced?.plate === cleanPlate && !v.isActive && (synced.committed
          || (synced.stage === 'held' && synced.holdExpiresAt > Date.now()))) return;
        const accepted = acceptEntrySync(synced, { gate, licensePlate: cleanPlate, verifyData: v,
          assignmentAt: v.verifiedAt || Date.now() }, gate);
        if (accepted) entrySyncRef.current = accepted;
        const isNewPlate = lastVerifiedPlateRef.current !== cleanPlate;
        lastVerifiedPlateRef.current = cleanPlate;
        setVerifyData(v);

        const earlyCtx = v.upcomingBookingTooEarly?.requiresConfirmation ? v.upcomingBookingTooEarly : null;
        const resolvedPhone = v.phone || v.registeredVehicleInfo?.phone || '';
        const assigned = entryAssignment(v);
        const autoSlot = assigned.slotCode;
        const autoFloorId = assigned.floorId;

        if (isNewPlate || v.isActive) {
          if (resolvedPhone) {
            setPhone(resolvedPhone);
          } else if (phoneToCheck === null && !activePhone) {
            setPhone('');
          }
          setSlotCode(autoSlot);
          if (autoFloorId) setFloorId(autoFloorId);
        } else {
          if (resolvedPhone) setPhone(resolvedPhone);
          if (autoSlot) setSlotCode(autoSlot);
          if (autoFloorId) setFloorId(autoFloorId);
        }

        if (!v.isActive) {
          // Đồng bộ sang Tablet Kiosk In cho TẤT CẢ các loại xe (VIP, Đặt trước, và cả Xe vãng lai)
          emitKioskEntrySync?.({
            gate,
            mode: 'verified',
            licensePlate: cleanPlate,
            verifyData: v,
            entryImageBase64: imageOverride || snapshotRef.current || null,
          });
        }

        const formattedPlate = formatLicensePlateDisplay(cleanPlate);
        const toastId = `gate-event-${gate}`;
        if (v.isActive) {
          toast.error(`[${gate} • Check-in] ${formattedPlate} — Already inside the parking lot.`, { id: toastId, duration: 4500 });
        } else if (v.isPausedResume) {
          if (v.slotAutoReallocated) {
            toast.success(`[${gate} • Check-in] ${formattedPlate} — Paused booking resumed (Slot ${v.assignedSlot} auto-assigned).`, { id: toastId, duration: 4500 });
          } else {
            toast.success(`[${gate} • Check-in] ${formattedPlate} — Paused booking resumed (Slot ${v.assignedSlot} retained).`, { id: toastId, duration: 4500 });
          }
        } else if (v.isMonthly) {
          toast.success(`[${gate} • Check-in] ${formattedPlate} — VIP Member (${v.membershipType || 'Monthly Pass'}).`, { id: toastId, duration: 4500 });
        } else if (v.hasPreBooking) {
          toast.success(`[${gate} • Check-in] ${formattedPlate} — Pre-booked (Slot: ${v.assignedSlot || 'Reallocate'}).`, { id: toastId, duration: 4500 });
        } else if (earlyCtx) {
          toast(
            `[${gate} • Early Booking] ${formattedPlate} — ${earlyCtx.earlyMinutes}m early (${earlyCtx.surchargePercent}% / ${Number(earlyCtx.earlyFeeAmount || 0).toLocaleString('vi-VN')} VND).`,
            { id: toastId, duration: 5000, icon: '⏱' }
          );
        } else if (v.isVIP) {
          toast.success(`[${gate} • Check-in] ${formattedPlate} — VIP Member verified.`, { id: toastId, duration: 4500 });
        } else if (!isSilent) {
          toast.success(`[${gate} • Check-in] ${formattedPlate} — Walk-in guest (Ready for slot).`, { id: toastId, duration: 4500 });
        }
      }
    } catch (e) {
      console.error(`[${gate}] Verify plate error:`, e);
    }
  }, [plate, gate, emitKioskEntrySync]);

  const scanPlate = useCallback(async (manualImage = null, isAuto = false) => {
    if (scanLockRef.current) return;
    scanLockRef.current = true;
    try {
      const rawImage = manualImage
        ? await cropImageDataUrlForLane(manualImage, cameraLane, cameraConfigRef.current, 'entry')
        : captureFrame(cameraLane);
      if (manualImage) setSnapshot(rawImage);
      const imageToScan = rawImage;
      if (!imageToScan) {
        if (!isAuto) toast.error('Please enable the camera or upload a photo to scan.');
        return;
      }

      setIsScanning(true);
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 20000);
        const scanRes = await fetch(`${API_BASE}/ai/scan-plate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${localStorage.getItem('accessToken')}`,
          },
          body: JSON.stringify({ image: imageToScan, lane: cameraLane, gate, autoScan: isAuto }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        const scanData = await scanRes.json();

        let detectedPlate = '';
        const plateVal = scanData.data?.licensePlate || scanData.data?.plate || scanData.plate || scanData.licensePlate;
        if (scanData.success && plateVal) {
          detectedPlate = normalizeLicensePlate(plateVal);
        }

        // Cổng thông thoáng: nếu trước đó có xe nhưng bây giờ khung hình trống/không còn biển số
        if (!detectedPlate) {
          emptyFramesCountRef.current += 1;
          if (emptyFramesCountRef.current >= 2) {
            if (plate || lastScannedPlateRef.current) {
              lastScannedPlateRef.current = '';
              lastVerifiedPlateRef.current = '';
              toast.dismiss(`entry-verify-${gate}`);
              toast.dismiss(`gate-scan-${gate}`);
              toast.dismiss(`remote-detect-${gate}`);
              reset();
            }
          }
          if (!isAuto) {
            toast.error(`[${gate}] Plate unclear. Enter manually or use AI Plate Assistant.`, { id: `gate-scan-${gate}` });
          }
          return;
        }

        emptyFramesCountRef.current = 0;

        // Nếu xe vừa hoàn tất check-out và chưa rời khỏi cổng (barrier chưa đóng) -> bỏ qua không quét lại để tránh báo chưa check-in
        if (isAuto && justCompletedPlateRef.current && detectedPlate === justCompletedPlateRef.current) {
          return;
        }
        justCompletedPlateRef.current = '';

        // Nếu xe vẫn là xe cũ đang đứng ở cổng và input đã có biển số -> Bỏ qua không spam thông báo
        if (isAuto && plateRef.current && normalizeLicensePlate(plateRef.current) === detectedPlate && detectedPlate === lastScannedPlateRef.current) {
          return;
        }

        // Xe mới tới hoặc đã thay đổi xe!
        lastScannedPlateRef.current = detectedPlate;
        const formatted = formatLicensePlateDisplay(detectedPlate);
        handlePlateChange(formatted);
        setDismissSameOwnerBooking(false);

        await verifyPlate(detectedPlate, imageToScan);
      } catch (err) {
        if (!isAuto) {
          console.error(`[${gate}] Entry scan plate error:`, err);
          toast.error('Failed to scan license plate.', { id: `gate-scan-${gate}` });
        }
      } finally {
        setIsScanning(false);
      }
    } finally {
      scanLockRef.current = false;
    }
  }, [cameraLane, cameraConfigRef, captureFrame, setSnapshot, gate, verifyPlate, reset, plate, handlePlateChange]);

  const checkIn = useCallback(async (overridePlate = null, overrideVerify = null) => {
    const cleanPlate = overridePlate ? normalizeLicensePlate(overridePlate) : normalizeLicensePlate(plate);
    let verify = overrideVerify || verifyData;

    if (!cleanPlate) {
      toast.error('Please enter or scan the entry license plate.');
      return;
    }

    if (!verify) {
      try {
        const vRes = await fetch(`${API_BASE}/sessions/verify-plate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${localStorage.getItem('accessToken')}`,
          },
          body: JSON.stringify({ licensePlate: cleanPlate, gate }),
        });
        const vData = await vRes.json();
        if (vData?.success && vData?.data) {
          verify = vData.data;
          setVerifyData(verify);
          if (verify.isActive) {
            toast.error('Warning: Vehicle already has an active session in the lot.');
            return;
          }
        }
      } catch {
        // Proceed with direct check-in flow if pre-verify lookup fails transiently
      }
    }

    const earlyCtx = verify?.upcomingBookingTooEarly?.requiresConfirmation ? verify.upcomingBookingTooEarly : null;
    const isMemberOrBooked = Boolean(
      verify?.isMonthly ||
      verify?.hasPreBooking ||
      verify?.isVIP ||
      verify?.isRegisteredVehicle ||
      earlyCtx
    );
    const effectivePhone = String(phoneRef.current || verify?.phone || '').trim();
    const phoneDigits = effectivePhone.replace(/\D/g, '');
    if (!isMemberOrBooked && phoneDigits.length < 9) {
      toast.error('Please enter a valid guest phone number (at least 9 digits) before check-in.');
      return;
    }

    const targetFloorId = effectiveFloorId || verify?.assignedFloorId || earlyCtx?.floorId || '';
    const targetSlotCode = (slotCode || verify?.assignedSlot || (earlyCtx?.bookedSlotAvailableNow ? earlyCtx.parkingSlot : '') || '').trim().toUpperCase();

    if (!targetSlotCode) {
      toast.error('Please select an available parking slot before check-in.');
      setSlotPickerOpen(true);
      if (targetFloorId) fetchFloorSlotOptions(targetFloorId);
      return;
    }

    const chosenKey = `${String(targetFloorId || '')}:${normalizeSlotCodeLocal(targetSlotCode)}`;
    if (otherSelectedSlotKeyRef.current && otherSelectedSlotKeyRef.current === chosenKey) {
      toast.error(`Slot ${targetSlotCode} is currently selected on the other entry lane. Please pick another slot.`);
      setSlotPickerOpen(true);
      if (targetFloorId) fetchFloorSlotOptions(targetFloorId);
      return;
    }

    const earlyMode = earlyCtx
      ? (earlyCtx.bookedSlotAvailableNow && targetSlotCode === String(earlyCtx.parkingSlot || '').toUpperCase()
        ? 'BOOKED_SLOT'
        : earlyCtx.canSwapFullWindow
          ? 'SWAP_BOOKING_SLOT'
          : 'TEMP_SLOT_MOVE')
      : null;

    setIsCheckingIn(true);
    const syncedHold = syncedHoldRef.current;
    let acquiredHoldId = syncedHold && normalizeLicensePlate(plateRef.current) === cleanPlate
      && String(syncedHold.floorId) === String(targetFloorId)
      && normalizeSlotCodeLocal(syncedHold.slotCode) === targetSlotCode
      && new Date(syncedHold.expiresAt).getTime() > Date.now() ? syncedHold._id : null;

    const acquireSlotHold = async (bookingSource = 'KIOSK_WALK_IN', reallocateBookingId = null) => {
      const now = new Date();
      let end = new Date(now.getTime() + 60 * 60 * 1000);
      if (earlyMode === 'SWAP_BOOKING_SLOT' && earlyCtx?.scheduledEnd) {
        const parsedEnd = new Date(earlyCtx.scheduledEnd);
        if (!Number.isNaN(parsedEnd.getTime()) && parsedEnd > now) end = parsedEnd;
      } else if (earlyMode === 'TEMP_SLOT_MOVE' && earlyCtx?.scheduledStart) {
        const parsedStart = new Date(earlyCtx.scheduledStart);
        if (!Number.isNaN(parsedStart.getTime()) && parsedStart > now) end = parsedStart;
      }
      const holdRes = await createBookingHold(
        {
          floorId: targetFloorId,
          slotCode: targetSlotCode,
          licensePlate: cleanPlate,
          startTime: now.toISOString(),
          endTime: end.toISOString(),
          bookingSource,
          entryGate: gate,
          ...(reallocateBookingId ? { reallocateBookingId } : {}),
        },
        { anonymous: true }
      );
      if (!holdRes?.ok || !holdRes?.data?.data?._id) {
        throw new Error(holdRes?.data?.message || 'Unable to lock this slot temporarily for check-in.');
      }
      return holdRes.data.data._id;
    };

    const entryCameraName = gate === 'EXIT_1' ? 'CAM_GATE_EXIT_01' : 'CAM_GATE_ENTRY_01';

    const callKioskEntry = async (holdId) => {
      const res = await fetch(`${API_BASE}/sessions/kiosk-entry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('accessToken')}`,
          'Idempotency-Key': `staff-entry:${gate}:${cleanPlate}:${Date.now()}`,
        },
        body: JSON.stringify({
          licensePlate: cleanPlate,
          phone: effectivePhone,
          vehicleType,
          parkingSlot: targetSlotCode,
          floorId: targetFloorId,
          durationHours: 2,
          entryImageBase64: snapshotRef.current || null,
          entryCamera: entryCameraName,
          entryGate: gate,
          ...(holdId ? { bookingHoldId: holdId } : {}),
          ...(verify?.bookingId || earlyCtx?.bookingId ? { bookingId: verify?.bookingId || earlyCtx?.bookingId } : {}),
          ...(verify?.slotAutoReallocated ? { isAutoReallocated: true } : {}),
          ...(earlyCtx ? { earlyCheckInAccepted: true, earlyCheckInMode: earlyMode } : {}),
        }),
      });
      return res.json();
    };

    try {
      const hasDirectAssignedAccess = Boolean(
        (verify?.hasPreBooking && !verify?.requiresSlotReallocation && !verify?.tooEarly) ||
        (verify?.isMonthly && !verify?.quotaExhausted) ||
        (earlyCtx && earlyMode === 'BOOKED_SLOT')
      );

      if (!hasDirectAssignedAccess && targetFloorId && !acquiredHoldId) {
        const source = verify?.requiresSlotReallocation ? 'KIOSK_REALLOCATION' : 'KIOSK_WALK_IN';
        acquiredHoldId = await acquireSlotHold(
          source,
          verify?.requiresSlotReallocation ? verify?.bookingId : null
        );
      }

      let data = await callKioskEntry(acquiredHoldId);

      if (!data.success && data.code === 'HOLD_REQUIRED' && !acquiredHoldId && targetFloorId) {
        const source = verify?.requiresSlotReallocation ? 'KIOSK_REALLOCATION' : 'KIOSK_WALK_IN';
        acquiredHoldId = await acquireSlotHold(
          source,
          verify?.requiresSlotReallocation ? verify?.bookingId : null
        );
        data = await callKioskEntry(acquiredHoldId);
      }

      if (!data.success && data.code === 'BOOKING_NOT_AVAILABLE' && targetFloorId && targetSlotCode) {
        if (!acquiredHoldId) {
          acquiredHoldId = await acquireSlotHold('KIOSK_WALK_IN', null);
        }
        const retryRes = await fetch(`${API_BASE}/sessions/kiosk-entry`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${localStorage.getItem('accessToken')}`,
            'Idempotency-Key': `staff-entry-walkin:${gate}:${cleanPlate}:${Date.now()}`,
          },
          body: JSON.stringify({
            licensePlate: cleanPlate,
            phone: phoneRef.current || verify?.phone || '',
            vehicleType,
            parkingSlot: targetSlotCode,
            floorId: targetFloorId,
            durationHours: 2,
            entryImageBase64: snapshotRef.current || null,
            entryCamera: entryCameraName,
            entryGate: gate,
            ...(acquiredHoldId ? { bookingHoldId: acquiredHoldId } : {}),
          }),
        });
        data = await retryRes.json();
      }

      if (data.success) {
        const committedSlotCode = data.data?.parkingSlot || targetSlotCode;
        toast.success(`[${gate}] Checked in ${cleanPlate} at Slot ${committedSlotCode}. Opening barrier...`);
        if (data.data) {
          emitKioskEntrySync?.({
            gate,
            mode: 'checked_in',
            assignmentAt: data.assignmentAt,
            licensePlate: cleanPlate,
            session: {
              ...data.data,
              pass: data.pass || null,
              vipRedirected: data.vipRedirected,
              originalVipSlot: data.originalVipSlot,
              bookingSlotReallocated: data.bookingSlotReallocated,
              originalBookingSlot: data.originalBookingSlot,
            },
            entryImageBase64: snapshotRef.current || null,
          });
        }
        await triggerBarrier('open', gate, cleanPlate, committedSlotCode);
        verificationSequence.current++;
        entrySyncRef.current = { at: data.assignmentAt || Date.now(), plate: cleanPlate, committed: true };
        syncedHoldRef.current = null;
        setPlate(formatLicensePlateDisplay(cleanPlate));
        setSlotCode(committedSlotCode);
        setFloorId(data.data?.floorId?._id || data.data?.floorId || targetFloorId);
        setVerifyData({ ...data.data, isActive: true });
        setSlotPickerOpen(false);
        refreshFloorsAndSessions();
        if (targetFloorId) fetchFloorSlotOptions(targetFloorId);
      } else {
        if (acquiredHoldId) {
          await releaseBookingHold(acquiredHoldId, {
            licensePlate: cleanPlate,
            floorId: targetFloorId,
            slotCode: targetSlotCode,
          }).catch(() => null);
        }
        toast.error(data.message || 'Check-in failed.');
      }
    } catch (err) {
      if (acquiredHoldId) {
        await releaseBookingHold(acquiredHoldId, {
          licensePlate: cleanPlate,
          floorId: targetFloorId,
          slotCode: targetSlotCode,
        }).catch(() => null);
      }
      console.error(`[${gate}] Check-in error:`, err);
      toast.error(err?.message || 'Server error during check-in.');
    } finally {
      setIsCheckingIn(false);
    }
  }, [
    plate,
    verifyData,
    effectiveFloorId,
    slotCode,
    fetchFloorSlotOptions,
    gate,
    vehicleType,
    emitKioskEntrySync,
    triggerBarrier,
    refreshFloorsAndSessions,
  ]);

  // Debounced verify on typing
  useEffect(() => {
    const clean = normalizeLicensePlate(plate);
    if (!clean || clean.length < 5) return undefined;
    const timer = setTimeout(() => {
      verifyPlate(clean, null, true);
    }, 400);
    return () => clearTimeout(timer);
  }, [plate, verifyPlate]);

  // Refresh slot options when active sessions list changes while picker is open
  useEffect(() => {
    if (!slotPickerOpen || !effectiveFloorId) return undefined;
    const timer = setTimeout(() => {
      fetchFloorSlotOptions(effectiveFloorId);
    }, 0);
    return () => clearTimeout(timer);
  }, [activeSessionsList.length, slotPickerOpen, effectiveFloorId, fetchFloorSlotOptions]);

  const getPersistState = useCallback(() => ({
    role: 'entry',
    plate,
    phone,
    floorId: effectiveFloorId,
    slotCode,
    verifyData,
    snapshot: snapshotRef.current || null,
  }), [plate, phone, effectiveFloorId, slotCode, verifyData]);

  const restoreState = useCallback((saved) => {
    if (!saved || !saved.plate) return;
    lastScannedPlateRef.current = normalizeLicensePlate(saved.plate);
    lastVerifiedPlateRef.current = normalizeLicensePlate(saved.plate);
    setPlate(saved.plate);
    if (saved.phone) setPhone(saved.phone);
    if (saved.floorId) setFloorId(saved.floorId);
    if (saved.slotCode) setSlotCode(saved.slotCode);
    if (saved.verifyData) setVerifyData(saved.verifyData);
    if (saved.snapshot) setSnapshot(saved.snapshot);
  }, [setSnapshot]);

  const selectedSlotKey =
    effectiveFloorId && slotCode ? `${String(effectiveFloorId)}:${normalizeSlotCodeLocal(slotCode)}` : '';

  return {
    gate,
    cameraLane,
    plate,
    setPlate: handlePlateChange,
    phone,
    setPhone,
    floorId: effectiveFloorId,
    setFloorId,
    slotCode,
    setSlotCode,
    selectedSlotKey,
    setOtherSelectedSlotKey,
    floorSlotsData,
    activeHoldsList,
    activeMapBookings,
    isLoadingFloorSlots,
    slotPickerOpen,
    setSlotPickerOpen,
    slotFilterMode,
    setSlotFilterMode,
    verifyData,
    setVerifyData,
    isScanning,
    isCheckingIn,
    dismissSameOwnerBooking,
    setDismissSameOwnerBooking,
    scanLockRef,
    justCompletedPlateRef,
    fetchFloorSlotOptions,
    verifyPlate,
    applySyncedEntry,
    scanPlate,
    checkIn,
    reset,
    getPersistState,
    restoreState,
  };
}

/**
 * Reusable controller hook for an Exit-role lane (used by EXIT_1 normally, and by ENTRY_1 when PEAK_EXIT is active).
 */
export function useExitLaneController({
  gate = 'EXIT_1',
  cameraLane = 'exit',
  snapshot,
  setSnapshot,
  captureFrame,
  cameraConfigRef,
  refreshFloorsAndSessions,
  emitKioskExitSync,
}) {
  const [plate, setPlate] = useState('');
  const [invoiceData, setInvoiceData] = useState(null);
  const [statusInfo, setStatusInfo] = useState(null);
  const [isScanning, setIsScanning] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [cashReceivedAmount, setCashReceivedAmount] = useState('');
  const [depositChangeToWallet, setDepositChangeToWallet] = useState(false);

  const scanLockRef = useRef(false);
  const snapshotRef = useRef(snapshot);
  const plateRef = useRef(plate);
  const lastScannedPlateRef = useRef('');
  const justCompletedPlateRef = useRef('');
  const emptyFramesCountRef = useRef(0);
  const isAutoSettingPlateRef = useRef(false);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    plateRef.current = plate;
  }, [plate]);

  useEffect(() => {
    plateRef.current = plate;
  }, [plate]);

  const reset = useCallback(() => {
    scanLockRef.current = false;
    setIsScanning(false);
    emptyFramesCountRef.current = 0;
    lastScannedPlateRef.current = '';
    justCompletedPlateRef.current = '';
    toast.dismiss(`exit-lookup-${gate}`);
    toast.dismiss(`gate-scan-${gate}`);
    toast.dismiss(`remote-detect-${gate}`);
    setPlate('');
    setInvoiceData(null);
    setStatusInfo(null);
    setSnapshot(null);
    setCashReceivedAmount('');
    setDepositChangeToWallet(false);
  }, [gate, setSnapshot]);

  const applyMissingExitSession = useCallback((plateStr, errorMessage = '', imageBase64 = null) => {
    const cleanPlate = normalizeLicensePlate(plateStr || plate);
    if (!cleanPlate) return;
    isAutoSettingPlateRef.current = true;
    lastScannedPlateRef.current = cleanPlate;
    const formatted = formatLicensePlateDisplay(cleanPlate);
    setPlate(formatted);
    if (imageBase64) setSnapshot(imageBase64);
    setInvoiceData(null);
    setCashReceivedAmount('');
    setDepositChangeToWallet(false);
    setStatusInfo({
      found: false,
      licensePlate: cleanPlate,
      code: 'NOT_FOUND',
      message: errorMessage || `Vehicle ${formatted} has no active check-in session at Kiosk/Gate.`,
    });
  }, [plate, setSnapshot]);

  const applySyncedExit = useCallback((invoice, plateStr, imageBase64 = null) => {
    const cleanPlate = normalizeLicensePlate(plateStr || invoice?.session?.licensePlate || plate);
    if (!cleanPlate) return;
    const resolvedType = String(invoice?.session?.type || invoice?.sessionType || '').toUpperCase();
    const hasValidSession = Boolean(invoice?.session?._id || invoice?.session?.checkInTime);
    if (!invoice || invoice.hasSession === false || resolvedType === 'NO_SESSION' || !hasValidSession) {
      applyMissingExitSession(cleanPlate, invoice?.errorMessage, imageBase64);
      return;
    }
    isAutoSettingPlateRef.current = true;
    lastScannedPlateRef.current = cleanPlate;
    setPlate(formatLicensePlateDisplay(cleanPlate));
    if (imageBase64) setSnapshot(imageBase64);
    setInvoiceData({
      ...invoice,
      cashPreparationId: invoice.cashPreparation?.ownedByStaff ? invoice.cashPreparation.cashPreparationId : null,
      cashKeepPaused: invoice.cashPreparation?.keepPaused === true,
      checkoutToken: invoice.checkoutToken || null,
      totalAmount: Number(invoice.amountToPay || 0),
      violationAmount: Number(invoice.violationAmount || 0),
      violationCharges: invoice.violationCharges || [],
      parkingAmountToPay: invoice.parkingAmountToPay,
      parkingFee: Number(invoice.totalPrice || invoice.amountToPay || 0),
    });
    setStatusInfo({
      found: true,
      licensePlate: cleanPlate,
      sessionType: invoice.session?.type || invoice.sessionType || 'WALK_IN',
      bookingId: invoice.session?.bookingId || invoice.bookingId || null,
      parkingSlot: invoice.session?.parkingSlot || invoice.parkingSlot || null,
      violationDetails: invoice.violationDetails || null,
      violations: invoice.violations || null,
    });
    setCashReceivedAmount(String(Number(invoice.amountToPay || 0)));
  }, [plate, setSnapshot, applyMissingExitSession]);

  const lookupSession = useCallback(async (plateToLookup, imageOverride = null, isAuto = false) => {
    const cleanPlate = normalizeLicensePlate(plateToLookup || plate);
    if (!cleanPlate) return;

    try {
      const token = localStorage.getItem('accessToken');
      const res = await fetch(`${API_BASE}/sessions/kiosk-exit-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `staff-exit-scan:${gate}:${cleanPlate}`,
        },
        body: JSON.stringify({
          gate,
          licensePlate: cleanPlate,
          exitImageBase64: imageOverride || snapshotRef.current || null,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const invoice = data.data || data;
        setInvoiceData({
          ...invoice,
          cashPreparationId: invoice.cashPreparation?.ownedByStaff ? invoice.cashPreparation.cashPreparationId : null,
          cashKeepPaused: invoice.cashPreparation?.keepPaused === true,
          checkoutToken: invoice.checkoutToken || data.checkoutToken || null,
          totalAmount: Number(invoice.amountToPay || 0),
          violationAmount: Number(invoice.violationAmount || 0),
          violationCharges: invoice.violationCharges || [],
          parkingAmountToPay: invoice.parkingAmountToPay,
          parkingFee: Number(invoice.totalPrice || 0),
        });
        setStatusInfo({
          found: true,
          licensePlate: cleanPlate,
          sessionType: invoice.session?.type || 'WALK_IN',
          bookingId: invoice.session?.bookingId || null,
          parkingSlot: invoice.session?.parkingSlot || null,
          violationDetails: invoice.violationDetails || null,
          violations: invoice.violations || null,
        });
        setCashReceivedAmount((prev) => (prev && Number(prev) > 0 ? prev : String(Number(invoice.amountToPay || 0))));
        toast.success(`[${gate}] Found active session for ${cleanPlate}.`, { id: `exit-lookup-${gate}`, duration: 3500 });

        // Đồng bộ hóa đơn sang màn hình Kiosk Out trên tablet
        if (typeof emitKioskExitSync === 'function') {
          emitKioskExitSync({
            gate,
            licensePlate: cleanPlate,
            invoiceData: invoice,
            exitImageBase64: imageOverride || snapshotRef.current || null,
          });
        }
      } else {
        setInvoiceData(null);
        const errorText = res.status === 404
          ? `No active parking session found for ${cleanPlate}.`
          : data.code === 'EXIT_PLATE_MISMATCH'
            ? `Exit plate does not match active session for ${cleanPlate}.`
            : (data.message || 'No active parking session found.');
        setStatusInfo({
          found: false,
          licensePlate: cleanPlate,
          code: data.code || (res.status === 404 ? 'NOT_FOUND' : 'ERROR'),
          message: errorText,
          violations: data.violations || null,
        });
        if (!isAuto) {
          toast.error(`[${gate}] ${errorText}`, { id: `exit-lookup-${gate}` });
        }
      }
    } catch (e) {
      console.error(`[${gate}] Lookup exit session error:`, e);
      if (!isAuto) toast.error('Failed to look up parking session.', { id: `exit-lookup-${gate}` });
    }
  }, [plate, gate, emitKioskExitSync]);

  const scanPlate = useCallback(async (manualImage = null, isAuto = false) => {
    if (scanLockRef.current) return;
    scanLockRef.current = true;
    try {
      const rawImage = manualImage
        ? await cropImageDataUrlForLane(manualImage, cameraLane, cameraConfigRef.current, 'exit')
        : captureFrame(cameraLane);
      if (manualImage) setSnapshot(rawImage);
      const imageToScan = rawImage;
      if (!imageToScan) {
        if (!isAuto) toast.error('Please enable the camera or upload a photo.');
        return;
      }

      setIsScanning(true);
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 20000);
        const scanRes = await fetch(`${API_BASE}/ai/scan-plate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: imageToScan, lane: cameraLane, gate, autoScan: isAuto }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        const scanData = await scanRes.json();

        let detectedPlate = '';
        const plateVal = scanData.data?.licensePlate || scanData.data?.plate || scanData.plate || scanData.licensePlate;
        if (scanData.success && plateVal) {
          detectedPlate = normalizeLicensePlate(plateVal);
        }

        // Cổng thông thoáng: nếu trước đó có xe nhưng bây giờ khung hình trống/không còn biển số
        if (!detectedPlate) {
          emptyFramesCountRef.current += 1;
          if (emptyFramesCountRef.current >= 2) {
            if (plate || lastScannedPlateRef.current) {
              lastScannedPlateRef.current = '';
              toast.dismiss(`exit-lookup-${gate}`);
              toast.dismiss(`gate-scan-${gate}`);
              toast.dismiss(`remote-detect-${gate}`);
              reset();
            }
          }
          if (!isAuto) {
            toast.error(`[${gate}] Exit plate unclear. Enter manually or use AI Plate Assistant.`, { id: `gate-scan-${gate}` });
          }
          return;
        }

        emptyFramesCountRef.current = 0;

        // Nếu xe vừa hoàn tất check-out và chưa rời khỏi cổng (barrier chưa đóng) -> bỏ qua không quét lại để tránh báo chưa check-in
        if (isAuto && justCompletedPlateRef.current && detectedPlate === justCompletedPlateRef.current) {
          return;
        }
        justCompletedPlateRef.current = '';

        // Nếu xe vẫn là xe cũ đang đứng ở cổng và input đã có biển số -> Bỏ qua không spam thông báo
        if (isAuto && plateRef.current && normalizeLicensePlate(plateRef.current) === detectedPlate && detectedPlate === lastScannedPlateRef.current) {
          return;
        }

        // Xe mới tới hoặc đã thay đổi xe!
        lastScannedPlateRef.current = detectedPlate;
        const formatted = formatLicensePlateDisplay(detectedPlate);
        isAutoSettingPlateRef.current = true;
        setPlate(formatted);

        await lookupSession(detectedPlate, imageToScan, isAuto);
      } catch (err) {
        if (!isAuto) {
          console.error(`[${gate}] Exit scan plate error:`, err);
          toast.error('Failed to scan exit license plate.', { id: `gate-scan-${gate}` });
        }
      } finally {
        setIsScanning(false);
      }
    } finally {
      scanLockRef.current = false;
    }
  }, [cameraLane, cameraConfigRef, captureFrame, setSnapshot, gate, lookupSession, reset, plate]);

  const prepareCash = useCallback(async (keepPausedChoice = false) => {
    if (!invoiceData?.session || isCheckingOut) return;
    setIsCheckingOut(true);
    try {
      const res = await fetch(`${API_BASE}/sessions/${invoiceData.session._id}/prepare-cash-checkout`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('accessToken')}` },
        body: JSON.stringify({ expectedAmount: Number(invoiceData.totalAmount || 0), quoteVersion: invoiceData.quoteVersion, exitGate: gate, keepPaused: keepPausedChoice }),
      });
      const result = await res.json();
      if (res.ok && result.success && result.replayed) {
        setInvoiceData(null); setCashReceivedAmount(''); setStatusInfo(null); setPlate('');
        toast.success('This session was already checked out. No additional payment was collected.');
        refreshFloorsAndSessions(); return;
      }
      if (!res.ok || !result.success || !result.data?.cashPreparationId) throw new Error(result.message || 'Unable to prepare cash collection.');
      setInvoiceData(current => ({ ...current, cashPreparationId: result.data.cashPreparationId, cashKeepPaused: keepPausedChoice }));
      toast.success('Cash invoice reserved. You can now collect the displayed total.');
    } catch (error) { toast.error(error.message || 'Unable to prepare cash collection. Refresh the invoice.'); }
    finally { setIsCheckingOut(false); }
  }, [invoiceData, isCheckingOut, gate, refreshFloorsAndSessions]);
  const cancelCash = async () => {
    if (!invoiceData?.cashPreparationId || isCheckingOut) return;
    if (!window.confirm('Confirm that NO cash has been received for this invoice?')) return;
    setIsCheckingOut(true);
    try {
      const res = await fetch(`${API_BASE}/sessions/${invoiceData.session._id}/cancel-cash-checkout`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('accessToken')}` },
        body: JSON.stringify({ cashPreparationId: invoiceData.cashPreparationId, noCashReceived: true, note: 'Staff confirmed no cash received; changed payment method.' }),
      });
      const result = await res.json();
      if (!res.ok || !result.success) throw new Error(result.message || 'Cash cancellation requires reconciliation.');
      setInvoiceData(current => ({ ...current, cashPreparationId: null })); setCashReceivedAmount('');
      toast.success('Cash preparation cancelled. Refresh before using another payment method.');
    } catch (error) { toast.error(error.message); } finally { setIsCheckingOut(false); }
  };
  const checkOut = useCallback(async (overrideInvoice = null, keepPausedChoice = false, paymentMethodChoice = null) => {
    const inv = overrideInvoice || invoiceData;
    if (!inv || !inv.session) {
      toast.error('No active parking session selected for check-out.');
      return;
    }

    const dueAmount = Number(inv.totalAmount || 0);
    const effectiveCashAmount = cashReceivedAmount ? Number(cashReceivedAmount) : dueAmount;
    const chosenMethod =
      paymentMethodChoice || (cashReceivedAmount ? 'cash' : dueAmount === 0 ? 'cash' : (inv.canAutoPay ? 'wallet' : 'cash'));
    const isCash = chosenMethod === 'cash';
    const isWallet = chosenMethod === 'wallet';
    if (isCash && dueAmount > 0 && !inv.cashPreparationId) {
      await prepareCash(keepPausedChoice); return;
    }
    if (isCash && inv.cashPreparationId && Boolean(inv.cashKeepPaused) !== keepPausedChoice) {
      toast.error('The exit choice differs from the reserved cash invoice. Cancel before collecting money and prepare again.'); return;
    }

    if (isCash && dueAmount > 0 && effectiveCashAmount < dueAmount) {
      toast.error(`Please collect at least ${formatGateCurrency(dueAmount)} in cash.`);
      return;
    }

    setIsCheckingOut(true);
    try {
      const token = localStorage.getItem('accessToken');
      const exitCameraName = gate === 'ENTRY_1' ? 'CAM_GATE_ENTRY_01' : 'CAM_GATE_EXIT_01';
      const res = await fetch(`${API_BASE}/sessions/kiosk-checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `staff-checkout:${gate}:${inv.session._id}:${chosenMethod}:${effectiveCashAmount || 'auto'}:${keepPausedChoice ? 'paused' : 'ended'}`,
        },
        body: JSON.stringify({
          sessionId: inv.session._id,
          exitImageBase64: snapshotRef.current || null,
          paymentMethod: chosenMethod,
          expectedAmount: dueAmount,
          quoteVersion: inv.quoteVersion,
          cashPreparationId: isCash ? inv.cashPreparationId : undefined,
          cashReceivedAmount: isCash && dueAmount > 0 ? effectiveCashAmount : null,
          depositChangeToWallet: isCash && depositChangeToWallet,
          checkoutToken: inv.checkoutToken || null,
          exitCamera: exitCameraName,
          exitGate: gate,
          keepPaused: keepPausedChoice,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const changeMessage = data.data?.depositChangeToWallet
          ? ` Deposited ${formatGateCurrency(data.data.changeDepositedAmount)} change into customer's Valo Wallet.`
          : data.data?.changeAmount != null
            ? ` Change: ${formatGateCurrency(data.data.changeAmount)}.`
            : '';
        const paymentMethodNote = isWallet ? ' (Paid via Valo Wallet)' : '';
        if (keepPausedChoice) {
          toast.success(`[${gate}] Session PAUSED for ${inv.session.licensePlate}. Slot ${inv.session.parkingSlot} retained!${paymentMethodNote}${changeMessage}`);
        } else {
          toast.success(`[${gate}] Checked out ${inv.session.licensePlate}.${paymentMethodNote}${changeMessage} Opening barrier...`);
        }
        // The backend opens the exit after settlement; do not send a second command.
        if (data.replayed) toast.success('Already checked out. No additional payment collected.');

        // Bắn broadcast channel cục bộ để Kiosk Out chuyển màn hình ngay tức thì (0ms latency)
        if (typeof BroadcastChannel !== 'undefined') {
          try {
            const ch = new BroadcastChannel('valo_kiosk_checkout_sync');
            ch.postMessage({
              sessionId: inv.session._id,
              licensePlate: inv.session.licensePlate,
              gate,
              paymentMethod: chosenMethod,
            });
            ch.close();
          } catch { /* Socket delivery remains available if BroadcastChannel fails. */ }
        }

        // Giữ nguyên thông tin xe & trạng thái chờ xe qua barrier, KHÔNG xóa trắng ngay để tránh Auto-Scan quét lại báo chưa check-in
        justCompletedPlateRef.current = normalizeLicensePlate(inv.session.licensePlate);
        lastScannedPlateRef.current = justCompletedPlateRef.current;
        setStatusInfo({
          type: 'success',
          text: keepPausedChoice
            ? `Session PAUSED for ${inv.session.licensePlate} — Waiting for vehicle to exit barrier...`
            : `Checked out ${inv.session.licensePlate} — Waiting for vehicle to pass barrier...`,
        });
        refreshFloorsAndSessions();
      } else {
        if (res.status === 409 && data.data?.amountToPay != null) {
          setInvoiceData(current => ({ ...current, ...data.data, totalAmount: Number(data.data.amountToPay) }));
        }
        toast.error(data.message || 'Check-out failed.');
      }
    } catch (err) {
      console.error(`[${gate}] Check-out error:`, err);
      toast.error('Server error during check-out.');
    } finally {
      setIsCheckingOut(false);
    }
  }, [invoiceData, cashReceivedAmount, depositChangeToWallet, gate, prepareCash, setSnapshot, refreshFloorsAndSessions]);

  const handlePlateChange = useCallback((nextVal) => {
    const upper = String(nextVal || '').toUpperCase();
    setPlate(upper);
    if (!normalizeLicensePlate(upper)) {
      setInvoiceData(null);
      setStatusInfo(null);
    }
  }, []);

  // Debounced lookup on typing
  useEffect(() => {
    if (isAutoSettingPlateRef.current) {
      isAutoSettingPlateRef.current = false;
      return undefined;
    }
    const clean = normalizeLicensePlate(plate);
    if (!clean || clean.length < 5) return undefined;
    const timer = setTimeout(() => {
      lookupSession(clean);
    }, 450);
    return () => clearTimeout(timer);
  }, [plate, lookupSession]);

  const getPersistState = useCallback(() => ({
    role: 'exit',
    plate,
    invoiceData,
    statusInfo,
    cashReceivedAmount,
    depositChangeToWallet,
    snapshot: snapshotRef.current || null,
  }), [plate, invoiceData, statusInfo, cashReceivedAmount, depositChangeToWallet]);

  const restoreState = useCallback((saved) => {
    if (!saved || !saved.plate) return;
    isAutoSettingPlateRef.current = true;
    lastScannedPlateRef.current = normalizeLicensePlate(saved.plate);
    setPlate(saved.plate);
    if (saved.invoiceData) setInvoiceData(saved.invoiceData);
    if (saved.statusInfo) setStatusInfo(saved.statusInfo);
    if (saved.cashReceivedAmount) setCashReceivedAmount(saved.cashReceivedAmount);
    if (saved.depositChangeToWallet !== undefined) setDepositChangeToWallet(Boolean(saved.depositChangeToWallet));
    if (saved.snapshot) setSnapshot(saved.snapshot);
  }, [setSnapshot]);

  return {
    gate,
    cameraLane,
    plate,
    setPlate: handlePlateChange,
    invoiceData,
    statusInfo,
    isScanning,
    isCheckingOut,
    cashReceivedAmount,
    setCashReceivedAmount,
    depositChangeToWallet,
    setDepositChangeToWallet,
    scanLockRef,
    justCompletedPlateRef,
    applyMissingExitSession,
    applySyncedExit,
    lookupSession,
    scanPlate,
    checkOut,
    prepareCash,
    cancelCash,
    reset,
    getPersistState,
    restoreState,
  };
}
