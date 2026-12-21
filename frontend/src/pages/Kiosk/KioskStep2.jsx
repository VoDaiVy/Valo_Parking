import { useEffect, useState, useCallback, useRef } from 'react';
import { AlertCircle, ArrowRight, CarFront, CreditCard, Loader2, X } from 'lucide-react';
import ParkingMapViewer from '../../components/ParkingMapViewer';
import { API_BASE } from '../../services/api';
import { getAvailableBookingSlots, getActiveHolds, createBookingHold, releaseBookingHold } from '../../services/bookingService';
import { useSocket } from '../../hooks/useSocket';

export default function KioskStep2({ formData, updateFormData, onNext, onBack, isHoldingSlot = false, targetGate = 'ENTRY_1' }) {
  const socket = useSocket();
  const [floors, setFloors] = useState([]);
  const [activeSessions, setActiveSessions] = useState([]);
  const [currentFloorId, setCurrentFloorId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [dbSlots, setDbSlots] = useState([]);
  const [availableSlots, setAvailableSlots] = useState(null);
  const [activeHolds, setActiveHolds] = useState([]);
  const [isLockingSlot, setIsLockingSlot] = useState(false);
  const holdPromiseRef = useRef(null);
  const holdQueueRef = useRef(Promise.resolve(true));
  const isLockingSlotRef = useRef(false);
  const activeHoldRef = useRef(
    formData.bookingHoldId
      ? {
          holdId: formData.bookingHoldId,
          floorId: formData.bookingHoldFloorId || formData.floorId || null,
          slotCode: formData.bookingHoldSlot || formData.selectedSlot || null,
        }
      : null,
  );
  const desiredSlotRef = useRef(
    formData.selectedSlot && formData.floorId
      ? {
          floorId: formData.floorId,
          slotCode: String(formData.selectedSlot).trim().toUpperCase(),
        }
      : null,
  );
  const pendingRequestIdsRef = useRef(new Set());

  const bookingMode = formData.bookingMode || 'hourly';
  const [pricingConfig, setPricingConfig] = useState(null);

  // Đồng bộ sự kiện Hold nội bộ giữa các tab cùng thiết bị (Socket.IO đã do Backend phát trực tiếp)
  const broadcastHoldEvent = useCallback((payload) => {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel('valo_slot_holds');
        ch.postMessage(payload);
        ch.close();
      } catch { /* Socket.IO also delivers hold updates. */ }
    }
  }, []);

  // Lắng nghe realtime các sự kiện Hold và Release từ Kiosk khác
  useEffect(() => {
    const cleanOwnPlate = formData.licensePlate
      ? formData.licensePlate.replace(/[^A-Z0-9]/gi, '').toUpperCase()
      : '';

    const handleRemoteHoldCreated = (data) => {
      if (!data?.slotCode) return;
      const incomingHoldId = String(data.holdId || data._id || '');
      const incomingFloorId = String(data.floorId || '');
      const incomingSlotCode = String(data.slotCode || '').trim().toUpperCase();
      const incomingPlate = data.licensePlate
        ? String(data.licensePlate).replace(/[^A-Z0-9]/gi, '').toUpperCase()
        : '';

      const isOwnEvent = Boolean(
        (data.clientRequestId && pendingRequestIdsRef.current.has(data.clientRequestId)) ||
        (activeHoldRef.current?.holdId && incomingHoldId && String(activeHoldRef.current.holdId) === incomingHoldId) ||
        (cleanOwnPlate && incomingPlate && cleanOwnPlate === incomingPlate)
      );

      setActiveHolds((prev) => {
        const exists = prev.some(
          h => String(h.floorId) === incomingFloorId && String(h.slotCode).toUpperCase() === incomingSlotCode
        );
        if (exists) return prev;
        return [...prev, data];
      });

      if (isOwnEvent) return;

      // Chỉ huỷ lựa chọn nếu thực sự Kiosk / khách KHÁC vừa chiếm đúng ô mình đang chọn
      const currentDesired = desiredSlotRef.current;
      if (
        currentDesired &&
        String(currentDesired.floorId) === incomingFloorId &&
        String(currentDesired.slotCode).toUpperCase() === incomingSlotCode
      ) {
        desiredSlotRef.current = null;
        if (activeHoldRef.current && String(activeHoldRef.current.slotCode).toUpperCase() === incomingSlotCode) {
          activeHoldRef.current = null;
        }
        updateFormData({
          selectedSlot: null,
          floorId: null,
          bookingHoldId: null,
          bookingHoldSlot: null,
          bookingHoldFloorId: null,
        });
        setError(`Slot ${incomingSlotCode} was just selected by another customer.`);
      }
    };

    const handleRemoteHoldReleased = (data) => {
      if (!data?.slotCode && !data?.holdId) return;
      setActiveHolds((prev) => prev.filter(h =>
        !(data.floorId && data.slotCode && String(h.floorId) === String(data.floorId) && String(h.slotCode).toUpperCase() === String(data.slotCode).toUpperCase()) &&
        !(data.holdId && (String(h.holdId) === String(data.holdId) || String(h._id) === String(data.holdId)))
      ));
    };

    let channel = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('valo_slot_holds');
        channel.onmessage = (event) => {
          if (event.data?.type === 'HOLD_CREATED') {
            handleRemoteHoldCreated(event.data);
          } else if (event.data?.type === 'HOLD_RELEASED') {
            handleRemoteHoldReleased(event.data);
          }
        };
      } catch { /* Socket.IO also delivers hold updates. */ }
    }

    const handleSlotsUpdated = () => {
      getActiveHolds().then(res => {
        if (res.ok && res.data?.data) setActiveHolds(res.data.data);
      }).catch(() => { });
    };

    if (socket) {
      socket.on('booking:hold_created', handleRemoteHoldCreated);
      socket.on('booking:hold_released', handleRemoteHoldReleased);
      socket.on('parking:slots_updated', handleSlotsUpdated);
    }

    return () => {
      if (channel) channel.close();
      if (socket) {
        socket.off('booking:hold_created', handleRemoteHoldCreated);
        socket.off('booking:hold_released', handleRemoteHoldReleased);
        socket.off('parking:slots_updated', handleSlotsUpdated);
      }
    };
  }, [socket, formData.licensePlate, updateFormData]);

  const calculateCurrentHourlyRate = () => {
    if (!pricingConfig || !pricingConfig.timeBlocks) return 10000;
    const now = new Date();
    const currentHour = now.getHours();
    const block = pricingConfig.timeBlocks.find(b => {
      if (b.startHour < b.endHour) {
        return currentHour >= b.startHour && currentHour < b.endHour;
      } else {
        return currentHour >= b.startHour || currentHour < b.endHour;
      }
    });
    return block ? block.price : 10000;
  };

  const appliedPricing = formData.pricingPackage || { name: 'Standard' };
  const hourlyRate = formData.pricingPackage?.price ? Number(formData.pricingPackage.price) : calculateCurrentHourlyRate();
  const isFreeReallocation = Boolean(formData.isVipReallocation || formData.isBookingReallocation || formData.requiresVipSlotSelection);
  const pricingDisplayName = formData.requiresVipSlotSelection
    ? 'VIP Subscription'
    : formData.isVipReallocation
      ? 'VIP Subscription (Replacement)'
      : formData.isBookingReallocation
        ? 'Pre-Booked (Replacement)'
        : appliedPricing.name;

  useEffect(() => {
    const fetchDbSlots = async () => {
      if (!currentFloorId) {
        setDbSlots([]);
        return;
      }
      try {
        const res = await fetch(`${API_BASE}/parking-floors/${currentFloorId}/slots`);
        const data = await res.json();
        if (data.success) {
          setDbSlots(data.data);
        }
      } catch (err) {
        console.error('Failed to fetch slots', err);
      }
    };

    fetchDbSlots();
  }, [currentFloorId]);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);

        const floorRes = await fetch(`${API_BASE}/parking-floors`);
        const floorData = await floorRes.json();
        if (floorData.success) {
          setFloors(floorData.data);
          if (floorData.data.length > 0) {
            setCurrentFloorId(floorData.data[0]._id);
          }
        } else {
          setError(floorData.message);
        }

        const pricingRes = await fetch(`${API_BASE}/bookings/pricing-config`);
        const pricingData = await pricingRes.json();
        if (pricingData.success) {
          setPricingConfig(pricingData.data);
        }

        const sessionRes = await fetch(`${API_BASE}/sessions/active-status`);
        const sessionData = await sessionRes.json();
        if (sessionData.success) {
          setActiveSessions(sessionData.data);
        }
      } catch {
        setError('Failed to fetch data. Please check network.');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
    const interval = setInterval(async () => {
      try {
        const sessionRes = await fetch(`${API_BASE}/sessions/active-status`);
        const sessionData = await sessionRes.json();
        if (sessionData.success) {
          setActiveSessions(sessionData.data);
        }

        const holdsRes = await getActiveHolds();
        if (holdsRes.ok && holdsRes.data?.data) {
          setActiveHolds(holdsRes.data.data);
        }
      } catch (err) {
        console.error('Kiosk polling error', err);
      }
    }, 15000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const fetchAvailable = async () => {
      try {
        const effectiveHours = Number(formData.durationHours || (bookingMode === 'daily' ? 24 : 1));
        const startTimeStr = new Date().toISOString();
        let endTimeMs = Date.now() + effectiveHours * 60 * 60 * 1000;
        if (
          formData.earlyCheckInAccepted &&
          formData.earlyCheckInMode === 'SWAP_BOOKING_SLOT' &&
          formData.upcomingBookingTooEarly?.scheduledEnd
        ) {
          const parsedEnd = new Date(formData.upcomingBookingTooEarly.scheduledEnd).getTime();
          if (!Number.isNaN(parsedEnd) && parsedEnd > Date.now()) {
            endTimeMs = parsedEnd;
          }
        } else if (
          formData.earlyCheckInAccepted &&
          formData.earlyCheckInMode === 'TEMP_SLOT_MOVE' &&
          formData.upcomingBookingTooEarly?.scheduledStart
        ) {
          const parsedStart = new Date(formData.upcomingBookingTooEarly.scheduledStart).getTime();
          if (!Number.isNaN(parsedStart) && parsedStart > Date.now()) {
            endTimeMs = parsedStart;
          }
        }
        const endTimeStr = new Date(endTimeMs).toISOString();

        const availableRes = await getAvailableBookingSlots({
          startTime: startTimeStr,
          endTime: endTimeStr,
        });

        if (availableRes.ok && availableRes.data?.data?.slots) {
          setAvailableSlots(availableRes.data.data.slots);
        }

        const holdsRes = await getActiveHolds();
        if (holdsRes.ok && holdsRes.data?.data) {
          setActiveHolds(holdsRes.data.data);
        }
      } catch (err) {
        console.error('Failed to fetch available slots', err);
        setAvailableSlots([]);
      }
    };

    fetchAvailable();
  }, [formData.durationHours, bookingMode, formData.earlyCheckInAccepted, formData.earlyCheckInMode, formData.upcomingBookingTooEarly]);

  // Khóa ô đỗ (Hold) tuần tự khi khách chọn ô trên bản đồ 2D, chống race condition khi bấm nhanh hoặc mạng deploy trễ
  const handleSlotSelect = async (slot, floorId) => {
    const rawSlotCode = slot?.id || slot;
    const slotCode = rawSlotCode ? String(rawSlotCode).trim().toUpperCase() : '';
    if (!slotCode || !floorId) return;

    // Nếu đang giữ hoặc đang xử lý đúng ô này rồi thì bỏ qua (tránh bấm đúp tự va chạm chính mình)
    if (
      desiredSlotRef.current &&
      String(desiredSlotRef.current.floorId) === String(floorId) &&
      String(desiredSlotRef.current.slotCode).toUpperCase() === slotCode
    ) {
      return;
    }

    const ownHoldId = activeHoldRef.current?.holdId ? String(activeHoldRef.current.holdId) : '';
    const isOwnSlot = Boolean(
      activeHoldRef.current &&
      String(activeHoldRef.current.floorId) === String(floorId) &&
      String(activeHoldRef.current.slotCode).toUpperCase() === slotCode
    );

    if (formData.requiresVipSlotSelection && Array.isArray(formData.vipAvailableSlots) && formData.vipAvailableSlots.length > 1) {
      const isAllowedVipSlot = formData.vipAvailableSlots.some(
        (vSlot) =>
          String(vSlot.slotCode).trim().toUpperCase() === slotCode &&
          (!vSlot.floorId || String(vSlot.floorId) === String(floorId))
      );
      if (!isAllowedVipSlot) {
        const listStr = formData.vipAvailableSlots.map((vSlot) => vSlot.slotCode).join(', ');
        setError(`Please choose one of your available VIP slots: ${listStr}`);
        return;
      }
    }

    // Kiểm tra nhanh xem ô này có đang bị người/Kiosk khác Hold không
    const isHeldByOther = activeHolds.some((h) => {
      const sameSlot =
        String(h.floorId) === String(floorId) &&
        String(h.slotCode).toUpperCase() === slotCode;
      if (!sameSlot) return false;
      const itemHoldId = String(h.holdId || h._id || '');
      if (ownHoldId && itemHoldId && ownHoldId === itemHoldId) return false;
      return !isOwnSlot;
    });
    if (isHeldByOther) {
      setError(`Slot ${slotCode} is currently held by another vehicle. Please choose another slot.`);
      return;
    }

    // Hiển thị ngay lập tức panel và ô đã chọn (Optimistic UI)
    desiredSlotRef.current = { floorId, slotCode };
    updateFormData({
      selectedSlot: slotCode,
      floorId,
    });
    setIsLockingSlot(true);
    isLockingSlotRef.current = true;
    setError(null);

    const taskPromise = holdQueueRef.current
      .catch(() => false)
      .then(async () => {
        const currentDesired = desiredSlotRef.current;
        if (
          !currentDesired ||
          String(currentDesired.floorId) !== String(floorId) ||
          String(currentDesired.slotCode).toUpperCase() !== slotCode
        ) {
          return false;
        }

        const cleanPlate = formData.licensePlate ? formData.licensePlate.replace(/[^A-Z0-9]/gi, '').toUpperCase() : '';
        const clientRequestId = `kiosk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        pendingRequestIdsRef.current.add(clientRequestId);
        if (pendingRequestIdsRef.current.size > 30) {
          const oldest = pendingRequestIdsRef.current.values().next().value;
          pendingRequestIdsRef.current.delete(oldest);
        }

        try {
          const prevHold = activeHoldRef.current;
          const now = new Date();
          const endTime = new Date(now.getTime() + 60 * 60 * 1000);

          const res = await createBookingHold({
            floorId,
            slotCode,
            licensePlate: cleanPlate,
            startTime: now.toISOString(),
            endTime: endTime.toISOString(),
            ...(prevHold?.holdId ? { replaceHoldId: prevHold.holdId } : {}),
            clientRequestId,
            entryGate: targetGate,
            ...(formData.isBookingReallocation && formData.bookingId
              ? { bookingSource: 'KIOSK_REALLOCATION', reallocateBookingId: formData.bookingId }
              : { bookingSource: 'KIOSK_WALK_IN' }),
          }, { anonymous: true });

          if (!res.ok) {
            const latestDesired = desiredSlotRef.current;
            const stillSameTarget = Boolean(
              latestDesired &&
              String(latestDesired.floorId) === String(floorId) &&
              String(latestDesired.slotCode).toUpperCase() === slotCode
            );

            if (stillSameTarget) {
              desiredSlotRef.current = null;
              setError(res.data?.message || `Slot ${slotCode} was just selected by someone else. Please choose another slot!`);
              if (prevHold?.holdId) {
                activeHoldRef.current = null;
                releaseBookingHold(prevHold.holdId, {
                  licensePlate: cleanPlate,
                  floorId: prevHold.floorId,
                  slotCode: prevHold.slotCode,
                }).catch(() => null);
              }
              updateFormData({
                selectedSlot: null,
                floorId: null,
                bookingHoldId: null,
                bookingHoldSlot: null,
                bookingHoldFloorId: null,
              });
            }

            const refreshed = await getActiveHolds();
            if (refreshed.ok && refreshed.data?.data) setActiveHolds(refreshed.data.data);
            return false;
          }

          const holdData = res.data?.data;
          const newHoldId = holdData?._id;
          activeHoldRef.current = newHoldId ? { holdId: newHoldId, floorId, slotCode } : null;

          const newHoldItem = {
            holdId: newHoldId,
            floorId,
            slotCode,
            expiresAt: holdData?.expiresAt || new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          };
          setActiveHolds(prev => [
            ...prev.filter(h =>
              !(String(h.floorId) === String(floorId) && String(h.slotCode).toUpperCase() === slotCode) &&
              !(prevHold?.holdId && (String(h.holdId) === String(prevHold.holdId) || String(h._id) === String(prevHold.holdId)))
            ),
            newHoldItem,
          ]);

          if (prevHold?.holdId) {
            broadcastHoldEvent({
              type: 'HOLD_RELEASED',
              holdId: prevHold.holdId,
              floorId: prevHold.floorId,
              slotCode: prevHold.slotCode,
            });
          }
          broadcastHoldEvent({
            type: 'HOLD_CREATED',
            ...newHoldItem,
            clientRequestId,
          });

          const latestDesired = desiredSlotRef.current;
          if (!latestDesired) {
            // Khách đã bấm đóng panel trong lúc request đang chạy -> giải phóng ngay
            if (newHoldId) {
              activeHoldRef.current = null;
              await releaseBookingHold(newHoldId, {
                licensePlate: cleanPlate,
                floorId,
                slotCode,
              }).catch(() => null);
            }
            return false;
          }

          if (String(latestDesired.floorId) === String(floorId) && String(latestDesired.slotCode).toUpperCase() === slotCode) {
            updateFormData({
              selectedSlot: slotCode,
              floorId,
              bookingHoldId: newHoldId,
              bookingHoldSlot: slotCode,
              bookingHoldFloorId: floorId,
            });
            setError(null);
          }
          return true;
        } catch (err) {
          console.error('Error holding slot immediately:', err);
          if (
            desiredSlotRef.current &&
            String(desiredSlotRef.current.floorId) === String(floorId) &&
            String(desiredSlotRef.current.slotCode).toUpperCase() === slotCode
          ) {
            desiredSlotRef.current = null;
            setError('Failed to hold this slot. Please try another.');
            updateFormData({
              selectedSlot: null,
              floorId: null,
              bookingHoldId: null,
              bookingHoldSlot: null,
              bookingHoldFloorId: null,
            });
          }
          return false;
        } finally {
          if (holdPromiseRef.current === taskPromise) {
            setIsLockingSlot(false);
            isLockingSlotRef.current = false;
          }
        }
      });

    holdPromiseRef.current = taskPromise;
    holdQueueRef.current = taskPromise;
  };

  const handleNextStep = async () => {
    if (isLockingSlotRef.current && holdQueueRef.current) {
      setIsLockingSlot(true);
      const ok = await holdQueueRef.current;
      if (!ok) return;
    }
    const confirmedHold = activeHoldRef.current;
    const currentDesired = desiredSlotRef.current;
    if (confirmedHold?.holdId && currentDesired && String(confirmedHold.slotCode).toUpperCase() === String(currentDesired.slotCode).toUpperCase()) {
      onNext({
        selectedSlot: confirmedHold.slotCode,
        floorId: confirmedHold.floorId,
        bookingHoldId: confirmedHold.holdId,
        bookingHoldSlot: confirmedHold.slotCode,
        bookingHoldFloorId: confirmedHold.floorId,
      });
      return;
    }
    if (formData.selectedSlot) {
      onNext();
    }
  };

  const closePanel = async () => {
    desiredSlotRef.current = null;
    await holdQueueRef.current.catch(() => false);
    const currentHold = activeHoldRef.current;
    const holdIdToRelease = currentHold?.holdId || formData.bookingHoldId;
    const holdFloorToRelease = currentHold?.floorId || formData.bookingHoldFloorId;
    const holdSlotToRelease = currentHold?.slotCode || formData.bookingHoldSlot;

    if (holdIdToRelease) {
      const prevPlate = formData.licensePlate ? formData.licensePlate.replace(/[^A-Z0-9]/gi, '').toUpperCase() : '';
      activeHoldRef.current = null;
      await releaseBookingHold(holdIdToRelease, {
        licensePlate: prevPlate,
        floorId: holdFloorToRelease,
        slotCode: holdSlotToRelease,
      }).catch(() => null);

      broadcastHoldEvent({
        type: 'HOLD_RELEASED',
        holdId: holdIdToRelease,
        floorId: holdFloorToRelease,
        slotCode: holdSlotToRelease,
      });

      setActiveHolds(prev => prev.filter(h =>
        !(String(h.floorId) === String(holdFloorToRelease) && String(h.slotCode).toUpperCase() === String(holdSlotToRelease).toUpperCase()) &&
        !(String(h.holdId) === String(holdIdToRelease) || String(h._id) === String(holdIdToRelease))
      ));
    }
    updateFormData({
      selectedSlot: null,
      floorId: null,
      bookingHoldId: null,
      bookingHoldSlot: null,
      bookingHoldFloorId: null,
    });
  };

  return (
    <div className="flex flex-col flex-1 w-full mx-auto pb-0 relative h-full">
      <div className="flex-1 rounded-[32px] overflow-hidden relative flex flex-col w-full min-h-0 pt-0 pb-0 shadow-sm border border-[#0b0e16]">
        <div className="flex-1 w-full relative overflow-hidden bg-[#0b0e16] shadow-inner flex items-center justify-center">
          <div className="absolute top-6 left-0 right-0 flex flex-col items-center gap-2 z-30 px-6 pointer-events-none">
            <div className="flex justify-center gap-2 pointer-events-auto">
              {floors.map((floor) => (
                <button
                  key={floor._id}
                  onClick={() => setCurrentFloorId(floor._id)}
                  className={`px-8 py-2 rounded-full font-bold text-sm transition-all shadow-sm ${currentFloorId === floor._id
                      ? 'bg-cyan-500 text-white shadow-lg shadow-cyan-500/20'
                      : 'bg-[#181c23]/80 border border-white/10 text-gray-400 hover:text-white hover:bg-[#1f242d]/80 backdrop-blur'
                    }`}
                >
                  {floor.name}
                </button>
              ))}
            </div>
            {error && floors.length > 0 && (
              <div className="bg-red-950/90 backdrop-blur border border-red-500/50 text-red-200 px-5 py-2 rounded-2xl text-xs font-semibold shadow-lg max-w-xl text-center pointer-events-auto flex items-center justify-center gap-2">
                <AlertCircle size={16} className="text-red-400 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {(formData.isVipReallocation || formData.requiresVipSlotSelection || formData.isBookingReallocation || formData.quotaExhausted || formData.upcomingBookingTooEarly) && (
              <div className="bg-[#181c23]/95 backdrop-blur border border-amber-400/40 text-amber-200 px-5 py-2 rounded-2xl text-xs font-semibold shadow-lg max-w-2xl text-center pointer-events-auto">
                {formData.requiresVipSlotSelection && formData.vipAvailableSlots?.length > 1 && (
                  <span>
                    You have multiple free VIP slots available (<strong>{formData.vipAvailableSlots.map((s) => s.slotCode).join(', ')}</strong>). Select your preferred VIP slot below at <strong>0 VND/hr</strong>.
                  </span>
                )}
                {!formData.requiresVipSlotSelection && formData.isVipReallocation && (
                  <span>VIP slot <strong>{formData.originalSlot || ''}</strong> is currently occupied. Please choose any available replacement slot at <strong>0 VND/hr</strong>.</span>
                )}
                {formData.isBookingReallocation && (
                  <span>Reserved slot <strong>{formData.originalSlot || ''}</strong> is currently unavailable. Please choose a replacement slot at <strong>no extra charge</strong>.</span>
                )}
                {!formData.isVipReallocation && !formData.isBookingReallocation && formData.quotaExhausted && (
                  <span>All of your VIP subscription slots are currently occupied by your vehicles. Select an available slot below — standard hourly rate applies.</span>
                )}
                {!formData.isVipReallocation && !formData.isBookingReallocation && !formData.quotaExhausted && formData.upcomingBookingTooEarly && (
                  <span>
                    Booked slot <strong>{formData.upcomingBookingTooEarly.slotCode || formData.upcomingBookingTooEarly.parkingSlot}</strong> ({new Date(formData.upcomingBookingTooEarly.scheduledStart).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}) is currently busy.{' '}
                    {formData.earlyCheckInMode === 'SWAP_BOOKING_SLOT'
                      ? `Select an available slot below to transfer your booking cleanly (early surcharge: ${Number(formData.upcomingBookingTooEarly.earlyFeeAmount || 0).toLocaleString('vi-VN')} VND).`
                      : `Select a temporary slot below before moving to ${formData.upcomingBookingTooEarly.slotCode || formData.upcomingBookingTooEarly.parkingSlot} at booking time (early surcharge: ${Number(formData.upcomingBookingTooEarly.earlyFeeAmount || 0).toLocaleString('vi-VN')} VND).`}
                  </span>
                )}
              </div>
            )}
          </div>

          {loading && floors.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center z-10 bg-[#0b0e16]/80 backdrop-blur-sm absolute inset-0">
              <div className="w-12 h-12 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin mb-4"></div>
              <div className="text-cyan-400 font-bold text-xl tracking-widest">LOADING MAP...</div>
            </div>
          ) : error && floors.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-red-400 gap-4 z-10">
              <AlertCircle size={48} />
              <div className="font-bold">{error}</div>
            </div>
          ) : (
            <ParkingMapViewer
              floors={floors}
              currentFloorId={currentFloorId}
              onFloorSelect={setCurrentFloorId}
              activeSessions={activeSessions}
              dbSlots={dbSlots}
              availableSlots={availableSlots}
              activeHolds={activeHolds}
              selectedSlotId={formData.selectedSlot}
              onSelectSlot={handleSlotSelect}
              is2DMode={true}
              hideUI={true}
              theme="dark"
              initialZoom={0.5}
            />
          )}

          <div className="absolute bottom-6 left-0 right-0 flex justify-center z-30 pointer-events-none px-4">
            <div className="bg-[#181c23]/80 backdrop-blur border border-white/10 px-6 py-3 rounded-full flex items-center gap-4 shadow-lg pointer-events-auto">
              <p className="text-cyan-400 font-black text-[10px] uppercase tracking-widest pr-2 hidden sm:block">Status Legend</p>
              <div className="flex items-center gap-1.5">
                <div className="w-3.5 h-3.5 rounded-sm bg-white border border-gray-300"></div>
                <span className="text-[10px] text-gray-300 font-bold tracking-wide">Available</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3.5 h-3.5 rounded-sm bg-red-500/20 border border-red-500"></div>
                <span className="text-[10px] text-gray-300 font-bold tracking-wide">Occupied</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3.5 h-3.5 rounded-sm bg-cyan-500 border border-cyan-400"></div>
                <span className="text-[10px] text-gray-300 font-bold tracking-wide">Selected</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3.5 h-3.5 rounded-sm bg-yellow-100 border border-yellow-500"></div>
                <span className="text-[10px] text-yellow-500 font-bold tracking-wide">VIP Pass</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div
                  className="w-3.5 h-3.5 rounded-sm bg-red-200 border border-red-500"
                  style={{ backgroundImage: 'repeating-linear-gradient(45deg, rgba(239, 68, 68, 0.2), rgba(239, 68, 68, 0.2) 4px, rgba(127, 29, 29, 0.3) 4px, rgba(127, 29, 29, 0.3) 8px)' }}
                ></div>
                <span className="text-[10px] text-gray-300 font-bold tracking-wide">Maintenance</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3.5 h-3.5 rounded-sm bg-orange-100 border border-orange-500"></div>
                <span className="text-[10px] text-orange-500 font-bold tracking-wide">Hold</span>
              </div>
            </div>
          </div>
        </div>

        {/* Side panel drawer for Booking Details - slides in smoothly without blackening the map */}
        <div className="absolute top-0 right-0 h-full z-50 overflow-hidden rounded-r-[32px] pointer-events-none">
          <div
            className={`relative w-[min(380px,100vw-2rem)] sm:w-[400px] h-full bg-white/95 backdrop-blur-md shadow-[-20px_0_40px_rgba(0,0,0,0.25)] border-l border-gray-100 flex flex-col transition-transform duration-300 ease-out pointer-events-auto
          ${formData.selectedSlot ? 'translate-x-0' : 'translate-x-full'}`}
          >
            <div className="flex justify-between items-center p-6 border-b border-gray-100">
              <h3 className="text-sm font-black text-[#0f172a] tracking-widest uppercase flex items-center gap-2">
                Booking Details
              </h3>
              <button onClick={closePanel} className="text-gray-400 hover:text-[#0f172a] bg-gray-50 hover:bg-gray-100 p-2 rounded-full transition-all">
                <X size={18} strokeWidth={3} />
              </button>
            </div>

            <div className="p-6 flex-1 flex flex-col overflow-y-auto">
              <div className="bg-[#0f172a] rounded-[24px] p-6 mb-6 text-white shadow-xl relative overflow-hidden shrink-0">
                <div className="absolute -top-10 -right-10 opacity-10 pointer-events-none">
                  <CarFront size={120} />
                </div>

                <div className="flex justify-between items-start mb-2">
                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Selected Slot</p>
                  <div className="bg-cyan-500/20 border border-cyan-500/30 text-cyan-400 px-2 py-1 rounded text-[9px] font-bold uppercase tracking-wider">
                    Available
                  </div>
                </div>
                <p className="text-[46px] font-black tracking-tight leading-none mb-4">{formData.selectedSlot || '--'}</p>

                <div className="flex justify-between items-end border-t border-white/10 pt-4 mt-2">
                  <div>
                    <p className="text-[10px] text-gray-400 font-medium">Applied Pricing</p>
                    <p className="font-bold text-sm">
                      {pricingDisplayName}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] text-gray-400 font-medium">Rate</p>
                    <p className="font-bold text-sm text-[#FFDF00]">
                      {isFreeReallocation ? '0 VND / hr' : `${hourlyRate.toLocaleString('vi-VN')} VND / hr`}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-auto">
                <div className="border-t-2 border-dashed border-gray-200 pt-6 pb-2">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-xs text-gray-500 font-medium">
                      {formData.isVipReallocation
                        ? 'Temporary VIP Slot'
                        : formData.isBookingReallocation
                          ? 'Replacement Booking Slot'
                          : 'Standard Rate'}
                    </span>
                    <span className="text-sm font-bold text-gray-700">
                      {isFreeReallocation ? '0 VND / hr' : `${hourlyRate.toLocaleString('vi-VN')} VND / hr`}
                    </span>
                  </div>
                  <div className="flex justify-between items-center mb-4">
                    <span className="text-xs text-gray-500 font-medium">Taxes & Fees</span>
                    <span className="text-sm font-bold text-gray-700">Included</span>
                  </div>

                  <div className="flex justify-between items-end bg-gray-50 p-4 rounded-2xl">
                    <div className="flex items-center gap-2 text-[#0f172a]">
                      <CreditCard size={20} />
                      <span className="text-xs font-bold uppercase tracking-widest">
                        {formData.isVipReallocation
                          ? 'Included in VIP'
                          : formData.isBookingReallocation
                            ? 'Pre-Paid Booking'
                            : 'Pay at Exit'}
                      </span>
                    </div>
                    {!isFreeReallocation && (
                      <div className="flex flex-col items-end">
                        <span className="text-3xl font-black text-[#0f172a] leading-none">{hourlyRate.toLocaleString('vi-VN')}</span>
                        <span className="text-[10px] text-gray-500 font-bold uppercase tracking-widest mt-1">VND / hr</span>
                      </div>
                    )}
                    {isFreeReallocation && (
                      <div className="flex flex-col items-end">
                        <span className="text-3xl font-black text-emerald-500 leading-none">FREE</span>
                      </div>
                    )}
                  </div>
                  <p className="text-[10px] text-gray-500 text-center mt-3 font-medium">
                    {formData.isVipReallocation
                      ? '* This slot is temporarily assigned to you as a replacement for your occupied VIP slot. No extra charges apply.'
                      : formData.isBookingReallocation
                        ? '* This slot replaces your unavailable reserved slot at no additional charge.'
                        : '* Standard pricing is calculated by parking time block and settled at exit.'}
                  </p>
                </div>

                <div className="flex justify-between items-center gap-3 mt-4">
                  <button
                    onClick={onBack}
                    className="flex-1 flex items-center justify-center bg-gray-100 hover:bg-gray-200 text-gray-700 text-lg font-bold py-4 rounded-2xl transition-all"
                  >
                    Back
                  </button>
                  <button
                    onClick={handleNextStep}
                    disabled={!formData.selectedSlot || isHoldingSlot}
                    className={`flex-[2] flex items-center justify-center gap-2 text-lg font-bold py-4 rounded-2xl transition-all ${!formData.selectedSlot || isHoldingSlot
                        ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                        : 'bg-[#FFDF00] text-[#0f172a] hover:bg-[#e6c800] shadow-[0_8px_20px_rgba(255,223,0,0.3)] active:scale-95'
                      }`}
                  >
                    {isHoldingSlot || isLockingSlot ? (
                      <span className="flex items-center gap-2">
                        <Loader2 size={20} className="animate-spin text-gray-700" />
                        Please wait...
                      </span>
                    ) : (
                      <>
                        <span>Next Step</span>
                        <ArrowRight size={20} strokeWidth={3} />
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className={`mt-6 flex justify-center z-50 transition-all duration-500 shrink-0 ${formData.selectedSlot ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}>
        <button
          onClick={onBack}
          className="bg-[#0f172a] hover:bg-black text-white font-bold text-lg px-14 py-4 rounded-full transition-all active:scale-95"
        >
          Back
        </button>
      </div>
    </div>
  );
}
