import { useCallback, useEffect, useState, useMemo, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { createMonitorRefreshQueue, parkingMonitorRequest } from '../../services/parkingMonitorService';
import ParkingMapGrid from "../../components/ParkingMapGrid";
import { getAllFloors, getFloorSlots } from "../../services/parkingFloorService";
import { getActiveSessions } from "../../services/sessionService";
import {
  MonitorCheck,
  X,
  Camera,
  ShieldAlert,
  AlertTriangle,
  RefreshCw,
  History,
  Clock,
  CheckCircle2,
  Phone,
  RotateCw,
  RotateCcw,
  Maximize2,
  Layers
} from "lucide-react";
import StaffCheckoutModal from "./StaffCheckoutModal";
import { getAvailableBookingSlots, getActiveHolds, getActiveMapBookings, releaseBookingHold } from "../../services/bookingService";
import { useSocket } from "../../hooks/useSocket";
import { getRequiredSourcesAvailability } from "../../utils/staffOperationalAvailability";
import StaffDropdown from "./components/StaffDropdown.jsx";
import { STAFF_THEME } from "./components/staffTheme.js";
import SlotCameraMonitorModal from "./components/SlotCameraMonitorModal.jsx";
import ViolationResolutionModal from "./components/ViolationResolutionModal.jsx";
import GlobalViolationHistoryModal from "./components/GlobalViolationHistoryModal.jsx";
import { formatLicensePlateDisplay } from "../../utils/licensePlate";
import {
  getSlotLogs,
  clearAllViolationsApi,
  confirmSlotParkedApi,
  cancelHangingSessionApi,
  resolveOverdueExitApi,
} from "../../services/aiSurveillanceService";
import toast from "react-hot-toast";

const formatResolutionNote = (note) => {
  if (!note || typeof note !== 'string') return '';
  const trimmed = note.trim();
  if (trimmed.includes('đã rời khỏi ô') || trimmed.includes('đã rời ô')) {
    const plateMatch = trimmed.match(/Xe\s+([A-Z0-9.-]+)/i);
    if (trimmed.includes('cổng checkout')) {
      return plateMatch
        ? `Vehicle ${plateMatch[1]} left slot and is heading to exit gate.`
        : 'Vehicle left slot and is heading to exit gate.';
    }
    return plateMatch
      ? `Vehicle ${plateMatch[1]} has left the slot; slot is now available.`
      : 'Vehicle has left the slot; slot is now available.';
  }
  if (trimmed.includes('đã dời khỏi ô') || trimmed.includes('điều chỉnh hợp lệ')) {
    return 'Vehicle has vacated the slot or status was resolved in the latest scan.';
  }
  if (trimmed.includes('đã vào đỗ') || trimmed.includes('vào đỗ tại ô')) {
    const plateMatch = trimmed.match(/Xe\s+([A-Z0-9.-]+)/i);
    return plateMatch
      ? `Vehicle ${plateMatch[1]} parked in slot.`
      : 'Vehicle parked in slot.';
  }
  if (trimmed.includes('chấp nhận chuyển sang ô') || trimmed.includes('chấp nhận đổi ô sang')) {
    const slotMatch = trimmed.match(/ô\s+([A-Z0-9]+)/i);
    return slotMatch
      ? `Vehicle approved to move to slot ${slotMatch[1]}.`
      : 'Vehicle slot reassignment approved.';
  }
  if (trimmed.includes('chuyển ô từ')) {
    const fromTo = trimmed.match(/từ\s+([A-Z0-9]+)\s+sang\s+([A-Z0-9]+)/i);
    return fromTo
      ? `Staff reassigned slot from ${fromTo[1]} to ${fromTo[2]}.`
      : 'Staff reassigned parking slot.';
  }
  if (trimmed.includes('tạm rời bãi')) {
    const plateMatch = trimmed.match(/Xe\s+([A-Z0-9.-]+)/i);
    return plateMatch
      ? `Vehicle ${plateMatch[1]} temporarily departed (Booking PAUSED), slot reserved.`
      : 'Vehicle temporarily departed (Booking PAUSED), slot reserved.';
  }
  if (trimmed.includes('checkout thành công')) {
    const plateMatch = trimmed.match(/Xe\s+([A-Z0-9.-]+)/i);
    return plateMatch
      ? `Vehicle ${plateMatch[1]} checked out at exit gate, slot is available.`
      : 'Vehicle checked out at exit gate, slot is available.';
  }
  return trimmed;
};

export default function LiveGridMonitor() {
  const navigate = useNavigate();
  const rawUser = sessionStorage.getItem('valo_user');
  const currentUser = rawUser ? JSON.parse(rawUser) : null;
  const isAdmin = currentUser?.role === 'admin';

  const [monitorSnapshot, setMonitorSnapshot] = useState(null);
  const [runMonitorRefresh] = useState(createMonitorRefreshQueue);
  const [floors, setFloors] = useState([]);
  const [currentFloorId, setCurrentFloorId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [activeSessions, setActiveSessions] = useState([]);
  const [liveDataAvailable, setLiveDataAvailable] = useState(false);
  const [liveDataError, setLiveDataError] = useState('Live operational data is unavailable.');
  const [availableSlots, setAvailableSlots] = useState(null);
  const [activeHolds, setActiveHolds] = useState([]);
  const [activeBookings, setActiveBookings] = useState([]);
  const [dbSlots, setDbSlots] = useState([]);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const queryFloorId = searchParams.get("floorId");

  // Slot Slideover Tabs & History
  const [slotTab, setSlotTab] = useState('details'); // 'details' | 'history'
  const [slotLogs, setSlotLogs] = useState([]);
  const [loadingSlotLogs, setLoadingSlotLogs] = useState(false);

  useEffect(() => {
    if (floors.length > 0 && queryFloorId) {
      const targetFloor = floors.find((f) => String(f._id) === queryFloorId);
      if (targetFloor) {
        setTimeout(() => {
          setCurrentFloorId(queryFloorId);
          const newParams = new URLSearchParams(searchParams);
          newParams.delete("floorId");
          setSearchParams(newParams, { replace: true });
        }, 0);
      }
    }
  }, [floors, queryFloorId, searchParams, setSearchParams]);

  // AI Surveillance & Global History States
  const [showSurveillanceModal, setShowSurveillanceModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [floorAiStatusesMap, setFloorAiStatusesMap] = useState({});
  const [selectedViolation, setSelectedViolation] = useState(null);
  const captureSlotSnapshotRef = useRef(null);
  const [bgAutoScanActive, setBgAutoScanActive] = useState(() => {
    try {
      return localStorage.getItem('valo_parking_lot_auto_scan') === 'true';
    } catch {
      return false;
    }
  });

  // Staff resolution drawer states (Confirm Parked / Cancel Session / Overdue Exit)
  const [drawerActionMode, setDrawerActionMode] = useState(null);
  const [confirmActualSlot, setConfirmActualSlot] = useState('');
  const [actionReason, setActionReason] = useState('');
  const [actionSubmitting, setActionSubmitting] = useState(false);

  // Persistence: Merge DB-saved slot observations with fresh camera scans
  const aiSlotStatuses = useMemo(() => {
    if (monitorSnapshot) return monitorSnapshot.slots.map(slot => ({
      slotCode: slot.slotCode, floorId: slot.floorId, occupied: slot.physicallyOccupied,
      plate: slot.observation.detectedPlate, detectedPlate: slot.observation.detectedPlate,
      expectedSlot: slot.observation.expectedSlot || slot.assignment?.expectedSlot,
      expectedPlate: slot.assignment?.licensePlate, isViolation: slot.observation.isViolation,
      violationType: slot.observation.violationType, status: slot.observation.violationType || (slot.physicallyOccupied ? 'OCCUPIED_VALID' : 'EMPTY'),
      sessionId: slot.session?._id, lastScannedAt: slot.observation.observedAt,
    }));
    const dbStatuses = (dbSlots || [])
      .filter((s) => (
        s.aiObservation && (
          s.aiObservation.occupied ||
          s.aiObservation.isViolation ||
          ['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE', 'OVERDUE_TRANSIT', 'OVERDUE_EXIT', 'MISPLACED_HELD'].includes(s.aiObservation.violationType)
        )
      ))
      .map((s) => {
        const vType = s.aiObservation.violationType || null;
        const isPending = vType === 'CHECKED_IN_PENDING_PARK';
        const isExiting = vType === 'EXITING_TO_GATE';
        const isMisplacedHeld = vType === 'MISPLACED_HELD';
        const isOverdue = vType === 'OVERDUE_TRANSIT' || vType === 'OVERDUE_EXIT';
        const isCalmTransit = isPending || isExiting || isMisplacedHeld;
        const spottedMatch = isMisplacedHeld && s.aiObservation.violationMessage
          ? s.aiObservation.violationMessage.match(/slot\s+([A-Z0-9-]+)/i)
          : null;
        return {
          slotCode: s.slotNumber,
          floorId: String(s.floorID?._id || s.floorID || ''),
          occupied: Boolean(s.aiObservation.occupied),
          plate: s.aiObservation.detectedPlate,
          detectedPlate: s.aiObservation.detectedPlate,
          isViolation: Boolean((s.aiObservation.isViolation || isOverdue) && !isCalmTransit),
          violationType: vType,
          spottedSlot: spottedMatch ? spottedMatch[1].toUpperCase() : null,
          status: isCalmTransit
            ? vType
            : (s.aiObservation.isViolation || isOverdue ? (vType || 'WRONG_SLOT_VIOLATION') : 'OCCUPIED_VALID'),
          expectedSlot: s.aiObservation.expectedSlot,
          expectedPlate: s.aiObservation.expectedPlate,
          evidenceSnapshot: s.aiObservation.evidenceSnapshot,
          fullSnapshot: s.aiObservation.fullSnapshot,
          violationMessage: s.aiObservation.violationMessage,
          sessionId: s.aiObservation.sessionId,
          exitingSince: s.aiObservation.exitingSince,
          overdueSince: s.aiObservation.overdueSince,
          lastScannedAt: s.aiObservation.lastScannedAt,
        };
      });

    const map = new Map();
    const makeKey = (s) => `${String(s.floorId?._id || s.floorId || '')}-${String(s.slotCode || '').trim().toUpperCase()}`;
    dbStatuses.forEach((s) => {
      if (s.slotCode) map.set(makeKey(s), s);
    });

    Object.entries(floorAiStatusesMap).forEach(([fId, fSlots]) => {
      (fSlots || []).forEach((s) => {
        if (!s?.slotCode) return;
        const normalized = { ...s, floorId: String(s.floorId?._id || s.floorId || fId || '') };
        map.set(makeKey(normalized), normalized);
      });
    });

    return Array.from(map.values());
  }, [dbSlots, floorAiStatusesMap, monitorSnapshot]);

  useEffect(() => {
    document.body.classList.add("bg-[#080808]");
    return () => document.body.classList.remove("bg-[#080808]");
  }, []);

  const invalidateLiveData = useCallback((message) => {
    setFloors([]);
    setDbSlots([]);
    setActiveSessions([]);
    setAvailableSlots(null);
    setActiveHolds([]);
    setActiveBookings([]);
    setLiveDataAvailable(false);
    setLiveDataError(message);
    setSelectedSlot(null);
    setShowCheckoutModal(false);
  }, []);

  const fetchLiveStatus = useCallback(async (isInitial = false) => {
    return runMonitorRefresh(async () => {
    if (isInitial) setLoading(true);
    try {
      let shared = null;
      try { shared = await parkingMonitorRequest(); } catch (error) { if (error.status !== 503) throw error; }
      if (shared) {
        setMonitorSnapshot(shared); setFloors(shared.floors); setDbSlots(shared.dbSlots); setActiveSessions(shared.sessions);
        setAvailableSlots(shared.slots.filter(s => s.operationalStatus === "available").map(s => ({ floorId: s.floorId, slotCode: s.slotCode })));
        setActiveHolds(shared.slots.filter(s => s.hold).map(s => ({ ...s.hold, floorId: s.floorId, slotCode: s.slotCode })));
        setActiveBookings(shared.slots.filter(s => s.booking).map(s => ({ ...s.booking, floorId: s.floorId, parkingSlot: s.slotCode })));
        setLiveDataAvailable(true); setLiveDataError(''); return;
      }
      setMonitorSnapshot(null);
      const floorsRes = await getAllFloors();
      const floorsState = getRequiredSourcesAvailability([{ name: 'Floors', response: floorsRes }]);
      if (!floorsState.isAvailable) {
        invalidateLiveData(floorsState.error);
        return;
      }

      const nextFloors = floorsRes.data.data || [];
      const floorSlotResults = await Promise.all(
        nextFloors.map(async (floor) => ({
          name: `Floor slots (${floor.name || floor._id})`,
          response: await getFloorSlots(floor._id),
        })),
      );
      const startTimeStr = new Date().toISOString();
      const endTimeStr = new Date(Date.now() + 60 * 1000).toISOString();
      const [sessionsRes, availableRes, holdsRes, bookingsRes] = await Promise.all([
        getActiveSessions(),
        getAvailableBookingSlots({ startTime: startTimeStr, endTime: endTimeStr }),
        getActiveHolds(),
        getActiveMapBookings(),
      ]);
      const availability = getRequiredSourcesAvailability([
        { name: 'Floors', response: floorsRes },
        ...floorSlotResults,
        { name: 'Active sessions', response: sessionsRes },
        { name: 'Available booking slots', response: availableRes },
        { name: 'Active holds', response: holdsRes },
        { name: 'Active map bookings', response: bookingsRes },
      ]);
      if (!availability.isAvailable) {
        invalidateLiveData(availability.error);
        return;
      }

      setFloors(nextFloors);
      setDbSlots(floorSlotResults.flatMap(({ response }) => response.data.data || []));
      setActiveSessions(sessionsRes.data.data || []);
      setAvailableSlots(availableRes.data.data?.slots || []);
      setActiveHolds(holdsRes.data.data || []);
      setActiveBookings(bookingsRes.data.data || []);
      setLiveDataAvailable(true);
      setLiveDataError('');
    } catch (err) {
      console.error("Failed to fetch live status", err);
      invalidateLiveData(err?.message || 'Live operational data is unavailable.');
    } finally {
      if (isInitial) setLoading(false);
    }
    });
  }, [invalidateLiveData, runMonitorRefresh]);

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      fetchLiveStatus(true);
    }, 0);
    return () => window.clearTimeout(timerId);
  }, [fetchLiveStatus]);

  useEffect(() => {
    const interval = setInterval(() => {
      fetchLiveStatus(false);
    }, 5000);
    return () => {
      clearInterval(interval);
    };
  }, [fetchLiveStatus]);

  // Realtime Socket.IO sync for Web & Kiosk slot holds and parking status
  const socket = useSocket();
  useEffect(() => {
    if (!socket) return;
    const handleHoldCreated = (payload) => {
      if (payload?.holdId && payload?.slotCode) {
        setActiveHolds((prev) => {
          const filtered = prev.filter(
            (h) => !(String(h.floorId) === String(payload.floorId) && String(h.slotCode).toUpperCase() === String(payload.slotCode).toUpperCase())
          );
          return [...filtered, payload];
        });
      }
      fetchLiveStatus(false);
    };
    const handleHoldReleased = (payload) => {
      if (payload?.holdId || payload?.slotCode) {
        setActiveHolds((prev) =>
          prev.filter((h) => {
            if (payload.holdId && String(h.holdId) === String(payload.holdId)) return false;
            if (payload.slotCode && String(h.floorId) === String(payload.floorId) && String(h.slotCode).toUpperCase() === String(payload.slotCode).toUpperCase()) return false;
            return true;
          })
        );
      }
      fetchLiveStatus(false);
    };
    const handleSlotsUpdated = () => {
      fetchLiveStatus(false);
    };

    socket.on('booking:hold_created', handleHoldCreated);
    socket.on('booking:hold_released', handleHoldReleased);
    socket.on('parking:slots_updated', handleSlotsUpdated);
    socket.on('parking-monitor:updated', handleSlotsUpdated);
    socket.on('connect', handleSlotsUpdated);
    return () => {
      socket.off('booking:hold_created', handleHoldCreated);
      socket.off('booking:hold_released', handleHoldReleased);
      socket.off('parking:slots_updated', handleSlotsUpdated);
      socket.off('parking-monitor:updated', handleSlotsUpdated);
      socket.off('connect', handleSlotsUpdated);
    };
  }, [socket, fetchLiveStatus]);

  // 1-second ticker for live hold countdown timers
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (activeHolds.length === 0 && !selectedSlot?.isHeld) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [activeHolds.length, selectedSlot?.isHeld]);

  // Only show holds on Live Grid if unexpired and active for the current live window (now .. now + 60s)
  // Holds scheduled for a future time (e.g. 09:00) will appear as Held starting from their scheduled startTime.
  const liveActiveHolds = useMemo(() => {
    const windowEndMs = nowMs + 60 * 1000;
    return activeHolds.filter((h) => {
      if (h?.expiresAt && new Date(h.expiresAt).getTime() <= nowMs) return false;
      if (h?.startTime && h?.endTime) {
        const startMs = new Date(h.startTime).getTime();
        const endMs = new Date(h.endTime).getTime();
        if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
          return startMs < windowEndMs && endMs > nowMs;
        }
      }
      return true;
    });
  }, [activeHolds, nowMs]);

  const formatCountdown = (expiresAt) => {
    if (!expiresAt) return '00:00';
    const diffSec = Math.max(0, Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000));
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const formatHoldSource = (source) => {
    if (!source) return 'Web Booking';
    if (source === 'KIOSK_WALK_IN') return 'Kiosk Walk-In';
    if (source === 'KIOSK_REALLOCATION') return 'Kiosk Reallocation';
    if (source === 'AI_QUICK') return 'AI Quick Booking';
    return 'Web Booking';
  };

  const handleConfirmParkedSubmit = async (targetSession) => {
    const actualCode = String(confirmActualSlot || selectedSlot?.id || '').trim().toUpperCase();
    if (!actualCode) {
      toast.error('Please enter the actual parking slot code.');
      return;
    }
    setActionSubmitting(true);
    try {
      const snapshot = captureSlotSnapshotRef.current ? captureSlotSnapshotRef.current(actualCode) : null;
      const res = await confirmSlotParkedApi({
        sessionId: targetSession?._id || null,
        assignedSlotCode: selectedSlot?.id,
        actualSlotCode: actualCode,
        floorId: selectedSlot?.floorId || currentFloorId,
        evidenceImage: snapshot || undefined,
      });
      if (res.success) {
        toast.success(res.message || `Confirmed vehicle parked at slot ${actualCode}.`);
        setDrawerActionMode(null);
        setFloorAiStatusesMap({});
        if (selectedSlot?.id) {
          getSlotLogs(actualCode, selectedSlot.floorId).then((r) => r?.success && setSlotLogs(r.data || []));
        }
        fetchLiveStatus(false);
      } else {
        toast.error(res.message || 'Failed to confirm parked vehicle.');
      }
    } catch {
      toast.error('Connection error while confirming parked vehicle.');
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleCancelHangingSubmit = async (targetSession) => {
    const reasonTrimmed = String(actionReason || '').trim();
    if (!reasonTrimmed) {
      toast.error('Please enter a cancellation reason.');
      return;
    }
    setActionSubmitting(true);
    try {
      const res = await cancelHangingSessionApi({
        sessionId: targetSession?._id || null,
        slotCode: selectedSlot?.id,
        floorId: selectedSlot?.floorId || currentFloorId,
        reason: reasonTrimmed,
      });
      if (res.success) {
        toast.success(res.message || 'Session cancelled and logged to Gate History.');
        setDrawerActionMode(null);
        setActionReason('');
        setFloorAiStatusesMap({});
        setSelectedSlot(null);
        fetchLiveStatus(false);
      } else {
        toast.error(res.message || 'Failed to cancel hanging session.');
      }
    } catch {
      toast.error('Connection error while cancelling session.');
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleResolveOverdueExitSubmit = async (targetSession, resolutionType) => {
    if (resolutionType === 'FORCE_CHECKOUT' && !String(actionReason || '').trim()) {
      toast.error('Please enter a reason for force checkout.');
      return;
    }
    setActionSubmitting(true);
    try {
      const snapshot = resolutionType === 'STILL_PARKED' && captureSlotSnapshotRef.current
        ? captureSlotSnapshotRef.current(selectedSlot?.id)
        : null;
      const res = await resolveOverdueExitApi({
        sessionId: targetSession?._id || null,
        slotCode: selectedSlot?.id,
        floorId: selectedSlot?.floorId || currentFloorId,
        resolutionType,
        reason: String(actionReason || '').trim() || undefined,
        evidenceImage: snapshot || undefined,
      });
      if (res.success) {
        toast.success(res.message || 'Overdue exit status resolved.');
        setDrawerActionMode(null);
        setActionReason('');
        setFloorAiStatusesMap({});
        if (resolutionType === 'FORCE_CHECKOUT') setSelectedSlot(null);
        fetchLiveStatus(false);
      } else {
        toast.error(res.message || 'Failed to resolve overdue exit.');
      }
    } catch {
      toast.error('Connection error while resolving overdue exit.');
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleReleaseHoldByStaff = async (holdId) => {
    if (!holdId) return;
    try {
      const res = await releaseBookingHold(holdId);
      if (res.ok && res.data?.success) {
        toast.success('Temporary slot hold released!');
        setActiveHolds((prev) => prev.filter((h) => String(h.holdId) !== String(holdId)));
        setSelectedSlot(null);
        fetchLiveStatus(false);
      } else {
        toast.error(res.data?.message || 'Unable to release hold');
      }
    } catch (err) {
      toast.error('Error releasing hold');
    }
  };

  // Violations list computed from AI surveillance: wrong-slot, double-parking, unauthorized
  const violations = useMemo(() => {
    if (!Array.isArray(aiSlotStatuses)) return [];
    return aiSlotStatuses.filter((s) => {
      const vType = s.violationType || s.status;
      if (['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE', 'MISPLACED_HELD'].includes(vType)) return false;
      const isWrongSlot = vType === 'WRONG_SLOT_VIOLATION';
      const isUnauth = vType === 'UNAUTHORIZED_PARKING' || vType === 'UNAUTHORIZED_OCCUPANCY';
      const isDoubleParking = vType === 'DOUBLE_PARKING_VIOLATION' || Boolean(s.occupiedByOverlap);
      const isOverdue = vType === 'OVERDUE_TRANSIT' || vType === 'OVERDUE_EXIT';
      // If expectedSlot matches current slot and not overlapping another, vehicle is in its assigned slot
      if (isWrongSlot && !isDoubleParking && s.expectedSlot && s.slotCode && s.expectedSlot.toUpperCase() === s.slotCode.toUpperCase()) {
        return false;
      }
      return (isWrongSlot || isUnauth || isDoubleParking || isOverdue) && Boolean(s.isViolation);
    });
  }, [aiSlotStatuses]);

  const handleResetAlerts = async () => {
    try {
      const res = await clearAllViolationsApi(currentFloorId || null);
      if (res.success) {
        toast.success(res.message || 'Alerts cleared and safely locked!');
        setFloorAiStatusesMap({});
        fetchLiveStatus();
      } else {
        toast.error(res.message || 'Unable to reset alerts');
      }
    } catch (err) {
      toast.error('Error resetting alerts');
    }
  };

  // When selectedSlot changes, fetch its individual logs and reset drawer action state
  useEffect(() => {
    setDrawerActionMode(null);
    setActionReason('');
    if (selectedSlot?.id) {
      setConfirmActualSlot(String(selectedSlot.id).trim().toUpperCase());
      setSlotTab('details');
      setLoadingSlotLogs(true);
      getSlotLogs(selectedSlot.id, selectedSlot.floorId)
        .then((res) => {
          if (res?.success) setSlotLogs(res.data || []);
          else setSlotLogs([]);
        })
        .catch(() => setSlotLogs([]))
        .finally(() => setLoadingSlotLogs(false));
    } else {
      setSlotLogs([]);
    }
  }, [selectedSlot?.id, selectedSlot?.floorId]);

  // Contact and reservation details stay lazy; the shared snapshot contains no contact PII.
  const usingSharedMonitor = Boolean(monitorSnapshot);
  const evidenceFloorId = selectedViolation?.floorId;
  const evidenceSlotCode = selectedViolation?.slotCode;
  const evidencePlate = selectedViolation?.detectedPlate;
  useEffect(() => {
    if (!usingSharedMonitor || !evidenceFloorId || !evidenceSlotCode) return;
    let active = true;
    const floorId = evidenceFloorId, slotCode = evidenceSlotCode, detectedPlate = evidencePlate;
    const normalize = value => String(value || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    getFloorSlots(floorId).then(response => {
      if (!active || !response.ok || !response.data?.success) return;
      const row = response.data.data.find(slot => normalize(slot.slotNumber) === normalize(slotCode));
      const observation = row?.aiObservation;
      if (!observation || normalize(observation.detectedPlate) !== normalize(detectedPlate)) return;
      setSelectedViolation(previous => previous?.floorId === floorId && previous?.slotCode === slotCode
        ? { ...previous, evidenceSnapshot: observation.evidenceSnapshot,
            fullSnapshot: observation.fullSnapshot, violationMessage: observation.violationMessage }
        : previous);
    }).catch(error => { if (active) toast.error(error.message || 'Unable to load camera evidence.'); });
    return () => { active = false; };
  }, [usingSharedMonitor, evidenceFloorId, evidenceSlotCode, evidencePlate]);
  useEffect(() => {
    if (!usingSharedMonitor || !selectedSlot?.id || !selectedSlot?.floorId) return;
    let active = true;
    const slotCode = selectedSlot.id, floorId = selectedSlot.floorId, sessionId = selectedSlot.session?._id;
    Promise.allSettled([
      getFloorSlots(floorId), getActiveHolds(), getActiveMapBookings(),
      sessionId ? parkingMonitorRequest('/sessions/' + encodeURIComponent(sessionId)) : Promise.resolve(null),
    ]).then(results => {
      if (!active) return;
      const unwrap = result => result.status === 'fulfilled' && result.value?.ok && result.value.data?.success ? result.value.data.data : null;
      const floorRows = unwrap(results[0]), holds = unwrap(results[1]), bookings = unwrap(results[2]);
      const ownerDetails = results[3].status === 'fulfilled' ? results[3].value : null;
      setSelectedSlot(previous => {
        if (!previous || previous.id !== slotCode || previous.floorId !== floorId) return previous;
        return { ...previous,
          ...(ownerDetails ? { session: { ...ownerDetails.session, account: { fullName: ownerDetails.owner.name, email: ownerDetails.owner.email } } } : {}),
          contextDbSlot: floorRows?.find(slot => String(slot.slotNumber).toUpperCase() === String(slotCode).toUpperCase()),
          holdInfo: holds?.find(hold => String(hold.floorId) === String(floorId) && String(hold.slotCode).toUpperCase() === String(slotCode).toUpperCase()) || previous.holdInfo,
          booking: bookings?.find(booking => String(booking.floorId) === String(floorId) && String(booking.parkingSlot).toUpperCase() === String(slotCode).toUpperCase()) || previous.booking,
          detailError: results.some(result => result.status === 'rejected') || !floorRows || !holds || !bookings,
        };
      });
    });
    return () => { active = false; };
  }, [usingSharedMonitor, selectedSlot?.id, selectedSlot?.floorId, selectedSlot?.session?._id]);

  // Handle slot click from 3D map
  const handleSlotClick = (clickedItem) => {
    if (clickedItem?.isWrongSlot) {
      const obsFallback = clickedItem?.dbSlot?.aiObservation;
      const violationSource = clickedItem?.aiStatus || (obsFallback?.isViolation ? {
        ...obsFallback,
        plate: obsFallback.detectedPlate,
        slotCode: clickedItem.id,
        floorId: clickedItem.floorId,
      } : null);
      if (violationSource) {
        setSelectedViolation({
          ...violationSource,
          floorId: clickedItem.floorId || violationSource.floorId,
          slotCode: clickedItem.id,
          actualSlot: clickedItem.id,
          session: clickedItem.session || violationSource.session || null,
        });
        return;
      }
    }
    setSelectedSlot(clickedItem);
  };

  return (
    <div className={`${STAFF_THEME.page} staff-live-responsive relative flex h-[calc(100vh-70px)] flex-col overflow-hidden font-sans`}
      style={{ backgroundImage: `linear-gradient(rgba(255,255,255,0.02) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.02) 1px, transparent 1px)`, backgroundSize: '30px 30px' }}>

      {/* Top Toolbar: Minimal, Clean, Focused */}
      <div className="staff-live-responsive-toolbar absolute left-8 top-4 z-50 flex items-center gap-3 rounded-xl border border-[#ffd555]/15 bg-[#111111]/95 p-2 shadow-[0_18px_45px_rgba(0,0,0,0.35)] backdrop-blur flex-wrap">
        <div className="flex items-center gap-2 px-3 border-r border-white/10">
          <MonitorCheck size={18} className="text-[#ffd555]" />
          <span className="text-xs font-bold uppercase tracking-widest text-[#ffd555]">Live Monitor</span>
        </div>

        <StaffDropdown
          value={currentFloorId || ""}
          onChange={(value) => setCurrentFloorId(value === "" ? null : value)}
          options={floors.length > 0
            ? [
              ["", "Overview (All Floors)"],
              ...floors.map((floor) => [floor._id, floor.name]),
            ]
            : [{ value: "", label: "No floors available", disabled: true }]}
          ariaLabel="Select parking floor"
          disabled={floors.length === 0}
          className="min-w-[190px]"
          buttonClassName="bg-black/40 text-xs font-bold uppercase tracking-wide"
          menuClassName="w-full min-w-[220px]"
        />

        <div className="flex items-center gap-1.5 px-3 border-r border-white/10">
          <div className={`w-2 h-2 rounded-full ${liveDataAvailable ? 'bg-emerald-400 animate-pulse' : 'bg-red-500'}`} />
          <span className={`text-[10px] font-mono ${liveDataAvailable ? 'text-gray-400' : 'text-red-400'}`}>
            {liveDataAvailable ? 'LIVE UPDATE' : 'LIVE DATA UNAVAILABLE'}
          </span>
        </div>

        {liveActiveHolds.length > 0 && (
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-orange-500/15 border border-orange-500/40 text-orange-300 text-xs font-bold">
            <Clock size={13} className="text-orange-400 animate-pulse" />
            <span>{liveActiveHolds.length} Held</span>
          </div>
        )}

        {/* Primary Action 1: AI Camera */}
        <button
          type="button"
          onClick={() => setShowSurveillanceModal(true)}
          className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500/20 to-blue-500/20 border border-cyan-400/40 text-cyan-300 font-extrabold text-xs hover:bg-cyan-500 hover:text-black transition shadow-sm active:scale-95"
          title="Open AI Slot Surveillance Camera"
        >
          <Camera size={14} className="text-cyan-400" />
          <span>Camera AI</span>
          {bgAutoScanActive && (
            <span className="px-1.5 py-0.5 text-[10px] font-black bg-emerald-500/25 text-emerald-300 border border-emerald-400/40 rounded-full animate-pulse">
              Auto-Scan ON (8s)
            </span>
          )}
          {violations.length > 0 && (
            <span className="px-1.5 py-0.2 text-[10px] font-black bg-red-500 text-white rounded-full animate-bounce">
              {violations.length} {violations.length === 1 ? 'Violation' : 'Violations'}
            </span>
          )}
        </button>

        {/* Primary Action 2: Global Violation History */}
        <button
          type="button"
          onClick={() => setShowHistoryModal(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-amber-400/20 to-yellow-500/20 border border-amber-400/40 text-amber-300 font-bold text-xs hover:bg-amber-400 hover:text-black transition shadow-sm active:scale-95"
          title="View parking violation history and resolution audit logs"
        >
          <History size={14} className="text-amber-400" />
          <span>Violation History</span>
        </button>

        {/* Admin Action: Layout Builder */}
        {isAdmin && (
          <button
            type="button"
            onClick={() => navigate('/admin/parking-lots')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-purple-500/20 to-indigo-500/20 border border-purple-400/40 text-purple-300 font-bold text-xs hover:bg-purple-500 hover:text-white transition shadow-sm active:scale-95"
            title="Open Parking Layout Builder / Designer"
          >
            <Layers size={14} className="text-purple-400" />
            <span>Layout Builder</span>
          </button>
        )}
      </div>

      {/* Real-Time Violation Alert Banner */}
      {violations.length > 0 && (
        <div className="absolute top-20 left-8 right-8 z-40 bg-gradient-to-r from-red-950/95 via-red-900/90 to-red-950/95 border border-red-500/60 backdrop-blur-md px-5 py-3 rounded-2xl shadow-[0_10px_35px_rgba(239,68,68,0.3)] flex items-center justify-between text-white animate-in slide-in-from-top-4 duration-300 flex-wrap gap-3">
          <div className="flex items-center gap-3.5 flex-1 min-w-0">
            <div className="p-2.5 rounded-xl bg-red-500/30 text-red-400 border border-red-500/50 shadow-inner shrink-0">
              <ShieldAlert size={22} className="animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-black text-xs text-red-300 uppercase tracking-wider">
                  Alert: {violations.length} parking {violations.length === 1 ? 'violation' : 'violations'} detected!
                </span>
                <span className="px-2 py-0.2 text-[9px] font-bold bg-red-500 text-white rounded-full uppercase">
                  AI Surveillance
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap mt-1">
                {violations.map((v) => {
                  const plateText = v.plate || v.detectedPlate || v.session?.licensePlate;
                  const isDouble = (v.violationType || v.status) === 'DOUBLE_PARKING_VIOLATION' || Boolean(v.occupiedByOverlap);
                  return (
                    <button
                      key={`${v.floorId || ''}-${v.slotCode}`}
                      type="button"
                      onClick={() => setSelectedViolation({
                        ...v,
                        actualSlot: v.slotCode,
                        detectedPlate: plateText
                      })}
                      className={`px-2.5 py-1 rounded-lg bg-black/50 hover:bg-black/80 border ${isDouble ? 'border-orange-500/50' : 'border-red-500/40'} text-xs text-left transition hover:scale-105 active:scale-95 flex items-center gap-1.5 cursor-pointer shadow-sm`}
                      title="Click to view evidence & resolve this slot violation"
                    >
                      <span className="font-mono font-black text-amber-300">
                        {plateText ? formatLicensePlateDisplay(plateText) : 'Vehicle'}
                      </span>
                      <span className="text-gray-300 text-[11px]">
                        {isDouble ? (
                          <>
                            (<strong className="text-orange-400 font-bold">Encroaching slot {v.slotCode}</strong>
                            {v.expectedSlot ? ` · Assigned: ${v.expectedSlot}` : ''})
                          </>
                        ) : v.expectedSlot ? (
                          <>
                            (Assigned: <strong className="text-emerald-300">{v.expectedSlot}</strong> → Parked: <strong className="text-red-400 underline">{v.slotCode}</strong>)
                          </>
                        ) : (
                          <>
                            (<strong className="text-amber-400 font-bold">Unauthorized slot {v.slotCode}</strong>)
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={handleResetAlerts}
              className="px-3.5 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-300 font-extrabold text-xs uppercase tracking-wider transition border border-red-500/30 flex items-center gap-1.5 shadow-sm active:scale-95"
              title="Reset / clear active violation alerts"
            >
              <RotateCcw size={14} />
              <span>Reset Alerts</span>
            </button>
            <button
              type="button"
              onClick={() => setShowHistoryModal(true)}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-extrabold text-xs uppercase tracking-wider transition border border-white/10 flex items-center gap-1.5 shadow-sm active:scale-95"
            >
              <History size={14} className="text-amber-400" />
              <span>View History & Resolve</span>
            </button>
          </div>
        </div>
      )}

      {/* Main 3D Parking Map View */}
      <div className="flex-1 overflow-hidden relative">
        {liveDataAvailable ? (
          <ParkingMapGrid
            monitorSlots={monitorSnapshot?.slots}
            floors={floors}
            currentFloorId={currentFloorId}
            onFloorSelect={setCurrentFloorId}
            onSlotClick={handleSlotClick}
            activeSessions={activeSessions}
            dbSlots={dbSlots}
            availableSlots={availableSlots}
            activeHolds={liveActiveHolds}
            activeBookings={activeBookings}
            aiSlotStatuses={aiSlotStatuses}
            loading={loading}
            isEditMode={false}
          />
        ) : (
          <div className="flex h-full items-center justify-center p-6" role="alert">
            <div className="max-w-md rounded-2xl border border-red-500/30 bg-red-950/20 p-6 text-center shadow-lg">
              <p className="text-sm font-bold uppercase tracking-[0.16em] text-red-400">Live operational data unavailable</p>
              <p className="mt-2 text-sm text-red-200/80">{liveDataError}</p>
            </div>
          </div>
        )}
      </div>

      {/* Slide-over panel for slots */}
      <div className={`absolute inset-0 bg-black/60 backdrop-blur-sm z-40 transition-opacity duration-300 ${selectedSlot ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`} onClick={() => setSelectedSlot(null)}></div>
      <div className={`absolute bottom-0 right-0 top-0 z-50 flex w-[440px] max-w-full transform flex-col border-l border-[#ffd555]/20 bg-[#111111]/[0.98] p-4 sm:p-8 text-slate-200 shadow-[-20px_0_50px_rgba(0,0,0,0.38)] backdrop-blur-3xl transition-transform duration-300 ease-in-out ${selectedSlot ? 'translate-x-0' : 'translate-x-full'}`}>
        {selectedSlot && (
          <>
            <div className="flex justify-between items-start mb-4 flex-shrink-0">
              <div>
                <span className="mb-1 block text-xs font-bold uppercase tracking-[0.2em] text-[#d7b94a]">{selectedSlot.type} TICKET</span>
                <h2 className="text-3xl font-extrabold text-white flex items-center gap-2">
                  SLOT <span className="text-[#ffd555]">{selectedSlot.id}</span>
                </h2>
              </div>
              <button onClick={() => setSelectedSlot(null)} className="text-slate-400 hover:text-white bg-slate-800/50 hover:bg-slate-700/50 w-8 h-8 rounded-full flex items-center justify-center transition-all border border-white/5 flex-shrink-0">
                <X size={16} strokeWidth={2} />
              </button>
            </div>

            {/* Slideover Tabs: Details vs History */}
            <div className="flex items-center gap-2 mb-4 border-b border-white/10 pb-3 flex-shrink-0">
              <button
                type="button"
                onClick={() => setSlotTab('details')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase tracking-wider transition ${slotTab === 'details'
                    ? 'bg-amber-400 text-black shadow'
                    : 'text-slate-400 hover:text-white bg-white/5'
                  }`}
              >
                CURRENT DETAILS
              </button>
              <button
                type="button"
                onClick={() => setSlotTab('history')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase tracking-wider transition flex items-center gap-1.5 ${slotTab === 'history'
                    ? 'bg-amber-400 text-black shadow'
                    : 'text-slate-400 hover:text-white bg-white/5'
                  }`}
              >
                <History size={13} />
                <span>SLOT HISTORY ({slotLogs.length})</span>
              </button>
            </div>

            {/* Tab 1: Current Slot Details */}
            {slotTab === 'details' && (
              <div className="mb-4 flex-1 overflow-y-auto pr-2 space-y-4">
                {selectedSlot.detailError && <p role="alert" className="text-sm text-amber-300">Some contact or reservation details could not load. Reopen this space to retry.</p>}
                {(() => {
                  const dbSlotInfo = selectedSlot.contextDbSlot || dbSlots.find(s => s.slotNumber === selectedSlot.id && (s.floorID === selectedSlot.floorId || s.floorID?._id === selectedSlot.floorId));
                  const isMaintenance = dbSlotInfo?.status === 'maintenance';
                  const aiObs = dbSlotInfo?.aiObservation;
                  const obsVType = aiObs?.violationType || selectedSlot.aiStatus?.violationType || null;
                  const isOverdueTransit = obsVType === 'OVERDUE_TRANSIT';
                  const isOverdueExit = obsVType === 'OVERDUE_EXIT';
                  const isMisplacedHeld = obsVType === 'MISPLACED_HELD';
                  const isExitingSlot = Boolean(
                    selectedSlot.isExiting ||
                    obsVType === 'EXITING_TO_GATE' ||
                    isOverdueExit
                  );
                  const isPendingSlot = Boolean(
                    !isExitingSlot && !isMisplacedHeld && (
                      selectedSlot.isPendingPark ||
                      obsVType === 'CHECKED_IN_PENDING_PARK' ||
                      isOverdueTransit ||
                      (!aiObs?.occupied && !selectedSlot.aiStatus?.occupied && selectedSlot.session)
                    )
                  );
                  const isViolation = Boolean(
                    (aiObs?.isViolation && !['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE', 'OVERDUE_TRANSIT', 'OVERDUE_EXIT', 'MISPLACED_HELD'].includes(obsVType)) ||
                    selectedSlot.isWrongSlot
                  );

                  return (
                    <div className="space-y-4">
                      {/* Misplaced Held Info Box (1 Vehicle = 1 Primary Status) */}
                      {isMisplacedHeld && (
                        <div className="p-3.5 rounded-xl bg-slate-800/80 border border-slate-500/40 space-y-2">
                          <div className="flex items-center justify-between text-xs font-bold text-slate-200">
                            <span>📍 RESERVED SLOT HELD (PARKED ELSEWHERE)</span>
                          </div>
                          <div className="text-xs text-slate-300">
                            {aiObs?.violationMessage || selectedSlot.aiStatus?.violationMessage || 'Vehicle is currently parked at another slot. Primary alert is shown at the actual parked slot.'}
                          </div>
                        </div>
                      )}

                      {/* In-Transit / Overdue Transit Info Box + Staff Resolution */}
                      {isPendingSlot && !isViolation && !aiObs?.occupied && (
                        <div className={`p-3.5 rounded-xl border space-y-3 ${isOverdueTransit ? 'bg-amber-950/60 border-amber-500/60' : 'bg-purple-950/60 border-purple-500/50'}`}>
                          <div className={`flex items-center justify-between text-xs font-bold ${isOverdueTransit ? 'text-amber-300' : 'text-purple-300'}`}>
                            <span>
                              {isOverdueTransit
                                ? '⏰ OVERDUE IN TRANSIT (CHECK-IN TIMEOUT)'
                                : '⏳ VEHICLE EN ROUTE TO SLOT (IN TRANSIT)'}
                            </span>
                          </div>
                          <div className={`text-xs ${isOverdueTransit ? 'text-amber-200' : 'text-purple-200'}`}>
                            {aiObs?.violationMessage || selectedSlot.aiStatus?.violationMessage || 'Vehicle has checked in at the gate and is moving toward its assigned slot.'}
                          </div>

                          <div className="grid grid-cols-3 gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => setShowSurveillanceModal(true)}
                              className="px-2 py-2 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 font-bold text-[11px] transition"
                            >
                              Scan Camera Now
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDrawerActionMode(drawerActionMode === 'CONFIRM_PARKED' ? null : 'CONFIRM_PARKED');
                                setConfirmActualSlot(selectedSlot.id);
                              }}
                              className="px-2 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 font-bold text-[11px] transition"
                            >
                              Confirm Parked
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDrawerActionMode(drawerActionMode === 'CANCEL_HANGING' ? null : 'CANCEL_HANGING');
                                setActionReason('');
                              }}
                              className="px-2 py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-red-200 font-bold text-[11px] transition"
                            >
                              Cancel Session
                            </button>
                          </div>

                          {drawerActionMode === 'CONFIRM_PARKED' && (
                            <div className="p-2.5 rounded-lg bg-black/40 border border-emerald-500/30 space-y-2">
                              <label className="block text-[11px] font-bold text-emerald-300">
                                Actual Slot Code Where Vehicle Parked
                              </label>
                              <input
                                type="text"
                                value={confirmActualSlot}
                                onChange={(e) => setConfirmActualSlot(e.target.value.toUpperCase())}
                                placeholder="e.g. A1, B2..."
                                className="w-full rounded-lg bg-black/60 border border-white/15 px-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-emerald-400"
                              />
                              <p className="text-[10px] text-slate-400">
                                Captures a camera snapshot (if available) and saves it to this slot&apos;s audit history.
                              </p>
                              <button
                                type="button"
                                disabled={actionSubmitting}
                                onClick={() => handleConfirmParkedSubmit(selectedSlot.session)}
                                className="w-full py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black font-extrabold text-xs uppercase tracking-wider transition"
                              >
                                {actionSubmitting ? 'Confirming...' : `Confirm Parked at ${confirmActualSlot || selectedSlot.id}`}
                              </button>
                            </div>
                          )}

                          {drawerActionMode === 'CANCEL_HANGING' && (
                            <div className="p-2.5 rounded-lg bg-black/40 border border-red-500/30 space-y-2">
                              <label className="block text-[11px] font-bold text-red-300">
                                Cancellation Reason (Logged to Gate History, No Photo)
                              </label>
                              <input
                                type="text"
                                value={actionReason}
                                onChange={(e) => setActionReason(e.target.value)}
                                placeholder="e.g. Driver turned around at gate / ghost check-in"
                                className="w-full rounded-lg bg-black/60 border border-white/15 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-red-400"
                              />
                              <button
                                type="button"
                                disabled={actionSubmitting}
                                onClick={() => handleCancelHangingSubmit(selectedSlot.session)}
                                className="w-full py-2 rounded-lg bg-red-500 hover:bg-red-400 disabled:opacity-50 text-white font-extrabold text-xs uppercase tracking-wider transition"
                              >
                                {actionSubmitting ? 'Cancelling...' : 'Confirm Cancel Hanging Session'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Exiting / Overdue Exit Info Box + Staff Resolution */}
                      {isExitingSlot && !isViolation && !aiObs?.occupied && (
                        <div className={`p-3.5 rounded-xl border space-y-3 ${isOverdueExit ? 'bg-amber-950/60 border-amber-500/60' : 'bg-cyan-950/60 border-cyan-500/50'}`}>
                          <div className={`flex items-center justify-between text-xs font-bold ${isOverdueExit ? 'text-amber-300' : 'text-cyan-300'}`}>
                            <span>
                              {isOverdueExit
                                ? '⏰ OVERDUE EXIT (LEFT SLOT, NOT CHECKED OUT)'
                                : '↗ VEHICLE EXITING TO GATE (PENDING CHECKOUT)'}
                            </span>
                          </div>
                          <div className={`text-xs ${isOverdueExit ? 'text-amber-200' : 'text-cyan-200'}`}>
                            {aiObs?.violationMessage || selectedSlot.aiStatus?.violationMessage || 'Vehicle left this parking slot and is moving toward the exit gate for checkout.'}
                          </div>

                          <div className="grid grid-cols-3 gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => setShowSurveillanceModal(true)}
                              className="px-2 py-2 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 font-bold text-[11px] transition"
                            >
                              Scan Camera Now
                            </button>
                            <button
                              type="button"
                              disabled={actionSubmitting}
                              onClick={() => handleResolveOverdueExitSubmit(selectedSlot.session, 'STILL_PARKED')}
                              className="px-2 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 font-bold text-[11px] transition"
                            >
                              Still Parked
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDrawerActionMode(drawerActionMode === 'FORCE_CHECKOUT' ? null : 'FORCE_CHECKOUT');
                                setActionReason('');
                              }}
                              className="px-2 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold text-[11px] transition"
                            >
                              Force Checkout
                            </button>
                          </div>

                          {drawerActionMode === 'FORCE_CHECKOUT' && (
                            <div className="p-2.5 rounded-lg bg-black/40 border border-amber-500/30 space-y-2">
                              <label className="block text-[11px] font-bold text-amber-300">
                                Force Checkout Reason (Logged to Gate History)
                              </label>
                              <input
                                type="text"
                                value={actionReason}
                                onChange={(e) => setActionReason(e.target.value)}
                                placeholder="e.g. Vehicle exited without kiosk scan"
                                className="w-full rounded-lg bg-black/60 border border-white/15 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-amber-400"
                              />
                              <button
                                type="button"
                                disabled={actionSubmitting}
                                onClick={() => handleResolveOverdueExitSubmit(selectedSlot.session, 'FORCE_CHECKOUT')}
                                className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black font-extrabold text-xs uppercase tracking-wider transition"
                              >
                                {actionSubmitting ? 'Processing...' : 'Confirm Force Checkout'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Violation Alert Box inside Slot Drawer */}
                      {isViolation && (
                        <div className="p-3.5 rounded-xl bg-red-950/60 border border-red-500/50 space-y-2">
                          <div className="flex items-center justify-between text-xs font-bold text-red-300">
                            <span className="flex items-center gap-1.5">
                              <ShieldAlert size={15} className="text-red-400 animate-pulse" />
                              PARKING VIOLATION ACTIVE!
                            </span>
                          </div>

                          {aiObs?.evidenceSnapshot && (
                            <div className="rounded-lg overflow-hidden border border-red-500/30 max-h-[140px] bg-black/60 flex items-center justify-center">
                              <img src={aiObs.evidenceSnapshot} alt="Evidence" className="w-full h-auto max-h-[140px] object-contain" />
                            </div>
                          )}

                          <div className="text-xs text-red-200">
                            {aiObs?.violationMessage || 'Vehicle is not parked in its assigned slot.'}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedViolation({
                                ...(aiObs || {}),
                                slotCode: selectedSlot.id,
                                actualSlot: selectedSlot.id,
                                detectedPlate: aiObs?.detectedPlate,
                              });
                            }}
                            className="w-full py-2 rounded-lg bg-red-500 hover:bg-red-400 text-white font-extrabold text-xs uppercase tracking-wider transition shadow"
                          >
                            Resolve Slot Violation
                          </button>
                        </div>
                      )}

                      {isMaintenance ? (
                        <div className="flex flex-col gap-4 h-full items-center justify-center text-center py-10 opacity-80">
                          <div className="w-16 h-16 rounded-full bg-red-900/30 flex items-center justify-center border border-red-500/50 mb-2">
                            <span className="text-red-500 font-bold text-2xl">⚠</span>
                          </div>
                          <p className="text-red-400 font-bold uppercase tracking-widest">Slot Maintenance</p>
                          <p className="text-xs text-red-500 max-w-[200px]">This slot is temporarily locked for technical maintenance.</p>
                        </div>
                      ) : selectedSlot.session ? (
                        <div className="flex flex-col gap-3">
                          {isExitingSlot && !aiObs?.occupied ? (
                            <div className="bg-cyan-900/25 border border-cyan-500/40 rounded-xl p-3 flex flex-col items-center justify-center">
                              <span className="text-[10px] text-cyan-400 uppercase tracking-widest font-bold mb-0.5">Status</span>
                              <span className="text-base text-white font-black uppercase">Exiting (Pending Checkout)</span>
                            </div>
                          ) : isPendingSlot && !aiObs?.occupied ? (
                            <div className="bg-purple-900/25 border border-purple-500/40 rounded-xl p-3 flex flex-col items-center justify-center">
                              <span className="text-[10px] text-purple-400 uppercase tracking-widest font-bold mb-0.5">Status</span>
                              <span className="text-base text-white font-black uppercase">In Transit (Checked In)</span>
                            </div>
                          ) : (
                            <div className="bg-emerald-900/20 border border-emerald-500/30 rounded-xl p-3 flex flex-col items-center justify-center">
                              <span className="text-[10px] text-emerald-400 uppercase tracking-widest font-bold mb-0.5">Status</span>
                              <span className="text-base text-white font-black uppercase">Occupied (Parked)</span>
                            </div>
                          )}
                          <div className="flex justify-between items-center pb-2 border-b border-white/5"><span className="text-slate-400 text-xs">License Plate</span><span className="font-mono text-sm font-semibold text-white bg-slate-800/80 px-2.5 py-1 rounded border border-slate-700/50">{selectedSlot.session.licensePlate}</span></div>
                          <div className="flex justify-between items-center pb-2 border-b border-white/5"><span className="text-slate-400 text-xs">Phone</span><span className="font-medium text-white">{selectedSlot.session.phone || <span className="text-slate-500 italic">Walk-in</span>}</span></div>
                          {(selectedSlot.session.account?.fullName || selectedSlot.session.userId?.fullName || selectedSlot.session.userId?.username) && (
                            <div className="flex justify-between items-center gap-3 pb-2 border-b border-white/5"><span className="text-slate-400 text-xs">Customer</span><span className="font-medium text-white text-right">{selectedSlot.session.account?.fullName || selectedSlot.session.userId?.fullName || selectedSlot.session.userId?.username}</span></div>
                          )}
                          {(selectedSlot.session.account?.email || selectedSlot.session.userId?.email) && (
                            <div className="flex justify-between items-center gap-3 pb-2 border-b border-white/5"><span className="text-slate-400 text-xs">Email</span><span className="min-w-0 break-all text-right font-medium text-emerald-400">{selectedSlot.session.account?.email || selectedSlot.session.userId.email}</span></div>
                          )}
                          <div className="flex justify-between items-center pb-2 border-b border-white/5"><span className="text-slate-400 text-xs">Vehicle Type</span><span className="font-medium text-white uppercase">{selectedSlot.session.vehicleType || 'Car'}</span></div>
                          <div className="flex justify-between items-center pb-2 border-b border-white/5"><span className="text-slate-400 text-xs">Check-in Time</span><span className="font-medium text-white">{new Date(selectedSlot.session.checkInTime).toLocaleString('en-US')}</span></div>
                        </div>
                      ) : (aiObs?.occupied || dbSlotInfo?.status === 'occupied' || selectedSlot.isOccupied) ? (
                        <div className="flex flex-col gap-3">
                          <div className="bg-rose-900/20 border border-rose-500/40 rounded-xl p-3 flex flex-col items-center justify-center text-center">
                            <span className="text-[10px] text-rose-400 uppercase tracking-widest font-bold mb-0.5">Status</span>
                            <span className="text-base text-white font-black uppercase">Occupied (AI Locked)</span>
                            <span className="text-[11px] text-amber-300 font-semibold mt-1 flex items-center gap-1">
                              🛡️ Safety lock prevents duplicate assignment
                            </span>
                          </div>

                          {(aiObs?.detectedPlate || selectedSlot.aiStatus?.detectedPlate || selectedSlot.aiStatus?.plate) && (
                            <div className="flex justify-between items-center pb-2 border-b border-white/5">
                              <span className="text-slate-400 text-xs">Detected Plate</span>
                              <span className="font-mono text-sm font-semibold text-white bg-slate-800/80 px-2.5 py-1 rounded border border-slate-700/50">
                                {aiObs?.detectedPlate || selectedSlot.aiStatus?.detectedPlate || selectedSlot.aiStatus?.plate}
                              </span>
                            </div>
                          )}

                          <div className="flex justify-between items-center pb-2 border-b border-white/5">
                            <span className="text-slate-400 text-xs">Recorded By</span>
                            <span className="font-medium text-cyan-400 text-xs">AI Surveillance Camera</span>
                          </div>

                          {(aiObs?.lastSeenAt || aiObs?.detectedAt) && (
                            <div className="flex justify-between items-center pb-2 border-b border-white/5">
                              <span className="text-slate-400 text-xs">Detected At</span>
                              <span className="font-medium text-slate-300 text-xs">
                                {new Date(aiObs.lastSeenAt || aiObs.detectedAt).toLocaleString('en-US')}
                              </span>
                            </div>
                          )}

                          <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200/90 leading-relaxed">
                            💡 <strong>Safety Lock:</strong> Even if alerts are cleared or there is no active session on this slot, the physical occupied state stays locked so Kiosk/App cannot assign it to another vehicle.
                          </div>
                        </div>
                      ) : selectedSlot.isHeld ? (
                        (() => {
                          const liveHold =
                            liveActiveHolds.find(
                              (h) =>
                                String(h.floorId) === String(selectedSlot.floorId) &&
                                String(h.slotCode).toUpperCase() === String(selectedSlot.id).toUpperCase()
                            ) || selectedSlot.holdInfo || null;
                          const liveBooking = selectedSlot.booking || null;

                          if (liveHold) {
                            const remainingMs = Math.max(0, new Date(liveHold.expiresAt).getTime() - nowMs);
                            const isExpiringSoon = remainingMs < 60000;
                            const totalHoldSec = liveHold.createdAt
                              ? Math.max(60, Math.round((new Date(liveHold.expiresAt).getTime() - new Date(liveHold.createdAt).getTime()) / 1000))
                              : 300;
                            const totalMins = Math.round(totalHoldSec / 60);

                            return (
                              <div className="flex flex-col gap-3">
                                <div className={`rounded-xl p-3 flex flex-col items-center justify-center border ${isExpiringSoon ? 'bg-rose-950/30 border-rose-500/40' : 'bg-orange-900/20 border-orange-500/35'}`}>
                                  <span className="text-[10px] text-orange-400 uppercase tracking-widest font-bold mb-0.5">Status</span>
                                  <span className="text-base text-white font-black uppercase">Temporarily Held</span>
                                  <div className={`mt-1.5 px-3 py-1 rounded-full font-mono text-sm font-black tracking-wider border ${isExpiringSoon ? 'bg-rose-500/20 text-rose-300 border-rose-400/40 animate-pulse' : 'bg-orange-500/20 text-orange-300 border-orange-400/40'}`}>
                                    ⏳ {formatCountdown(liveHold.expiresAt)} remaining
                                  </div>
                                </div>

                                <div className="flex justify-between items-center pb-2 border-b border-white/5">
                                  <span className="text-slate-400 text-xs">Source</span>
                                  <span className="px-2 py-0.5 rounded bg-orange-500/15 border border-orange-400/30 text-orange-300 text-xs font-bold">
                                    {formatHoldSource(liveHold.bookingSource)}
                                  </span>
                                </div>

                                <div className="flex justify-between items-center pb-2 border-b border-white/5">
                                  <span className="text-slate-400 text-xs">Held By</span>
                                  <span className="font-semibold text-white text-xs">
                                    {liveHold.holderName || (String(liveHold.bookingSource || '').includes('KIOSK') ? 'Kiosk Driver' : 'Web Customer')}
                                  </span>
                                </div>

                                {liveHold.holderPhone && (
                                  <div className="flex justify-between items-center pb-2 border-b border-white/5">
                                    <span className="text-slate-400 text-xs">Phone</span>
                                    <span className="font-medium text-white text-xs">{liveHold.holderPhone}</span>
                                  </div>
                                )}

                                {(liveHold.licensePlate || liveHold.maskedPlate) && (
                                  <div className="flex justify-between items-center pb-2 border-b border-white/5">
                                    <span className="text-slate-400 text-xs">License Plate</span>
                                    <span className="font-mono text-sm font-semibold text-amber-300 bg-slate-800/80 px-2.5 py-1 rounded border border-slate-700/50">
                                      {formatLicensePlateDisplay(liveHold.licensePlate || liveHold.maskedPlate)}
                                    </span>
                                  </div>
                                )}

                                <div className="flex justify-between items-center pb-2 border-b border-white/5">
                                  <span className="text-slate-400 text-xs">Hold Duration</span>
                                  <span className="font-semibold text-slate-200 text-xs">{totalMins} min lock</span>
                                </div>

                                {liveHold.createdAt && (
                                  <div className="flex justify-between items-center pb-2 border-b border-white/5">
                                    <span className="text-slate-400 text-xs">Started At</span>
                                    <span className="font-mono text-slate-300 text-xs">{new Date(liveHold.createdAt).toLocaleTimeString('en-US')}</span>
                                  </div>
                                )}

                                <div className="flex justify-between items-center pb-2 border-b border-white/5">
                                  <span className="text-slate-400 text-xs">Expires At</span>
                                  <span className="font-mono font-bold text-orange-300 text-xs">{new Date(liveHold.expiresAt).toLocaleTimeString('en-US')}</span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => handleReleaseHoldByStaff(liveHold.holdId)}
                                  className="mt-2 w-full py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 font-bold text-xs transition cursor-pointer"
                                >
                                  Release Temporary Hold
                                </button>
                              </div>
                            );
                          }

                          return (
                            <div className="flex flex-col gap-3">
                              <div className="bg-amber-900/20 border border-amber-500/30 rounded-xl p-3 flex flex-col items-center justify-center">
                                <span className="text-[10px] text-amber-400 uppercase tracking-widest font-bold mb-0.5">Status</span>
                                <span className="text-base text-white font-black uppercase">Booked / Reserved</span>
                              </div>
                              {liveBooking ? (
                                <>
                                  {liveBooking.licensePlate && (
                                    <div className="flex justify-between items-center pb-2 border-b border-white/5">
                                      <span className="text-slate-400 text-xs">License Plate</span>
                                      <span className="font-mono text-sm font-semibold text-white bg-slate-800/80 px-2.5 py-1 rounded border border-slate-700/50">
                                        {formatLicensePlateDisplay(liveBooking.licensePlate)}
                                      </span>
                                    </div>
                                  )}
                                  {liveBooking.startTime && (
                                    <div className="flex justify-between items-center pb-2 border-b border-white/5">
                                      <span className="text-slate-400 text-xs">Booking Start</span>
                                      <span className="font-medium text-slate-300 text-xs">{new Date(liveBooking.startTime).toLocaleString('en-US')}</span>
                                    </div>
                                  )}
                                  {liveBooking.endTime && (
                                    <div className="flex justify-between items-center pb-2 border-b border-white/5">
                                      <span className="text-slate-400 text-xs">Booking End</span>
                                      <span className="font-medium text-slate-300 text-xs">{new Date(liveBooking.endTime).toLocaleString('en-US')}</span>
                                    </div>
                                  )}
                                </>
                              ) : (
                                <p className="text-xs text-orange-300 text-center mt-2">Slot is temporarily held or booked awaiting check-in.</p>
                              )}
                            </div>
                          );
                        })()
                      ) : selectedSlot.isReserved ? (
                        <div className="flex flex-col gap-3">
                          <div className="bg-purple-900/20 border border-purple-500/30 rounded-xl p-3 flex flex-col items-center justify-center">
                            <span className="text-[10px] text-purple-400 uppercase tracking-widest font-bold mb-0.5">Status</span>
                            <span className="text-base text-white font-black uppercase">Reserved / VIP</span>
                          </div>
                          {dbSlotInfo?.subscriptionDetail ? (
                            <>
                              {dbSlotInfo.subscriptionDetail.user && (
                                <>
                                  <div className="flex justify-between items-center pb-2 border-b border-white/5"><span className="text-slate-400 text-xs">Customer</span><span className="font-medium text-white">{dbSlotInfo.subscriptionDetail.user.username || 'N/A'}</span></div>
                                  <div className="flex justify-between items-center pb-2 border-b border-white/5"><span className="text-slate-400 text-xs">Phone</span><span className="font-medium text-white">{dbSlotInfo.subscriptionDetail.user.phone || 'N/A'}</span></div>
                                </>
                              )}
                              <div className="flex justify-between items-center pb-2 border-b border-white/5"><span className="text-slate-400 text-xs">Expires</span><span className="font-bold text-purple-400">{new Date(dbSlotInfo.subscriptionDetail.expireAt).toLocaleString('en-US')}</span></div>
                            </>
                          ) : (
                            <p className="text-xs text-purple-300 text-center mt-4">Slot is reserved for a VIP member or pre-booked driver.</p>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-col gap-4 h-full items-center justify-center text-center py-10 opacity-70">
                          <div className="w-16 h-16 rounded-full bg-slate-800 flex items-center justify-center border border-slate-700 mb-2">
                            <MonitorCheck size={24} className="text-slate-500" />
                          </div>
                          <p className="text-slate-400 font-bold uppercase tracking-widest text-sm">Slot Available</p>
                          <p className="text-xs text-slate-500 max-w-[200px]">Ready for the next incoming vehicle.</p>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Tab 2: Specific Slot History Timeline */}
            {slotTab === 'history' && (
              <div className="mb-4 flex-1 overflow-y-auto pr-2 divide-y divide-white/5">
                {loadingSlotLogs ? (
                  <div className="p-8 text-center text-slate-500 text-xs">
                    <RefreshCw size={18} className="animate-spin mx-auto mb-2 text-amber-400" />
                    Loading slot history...
                  </div>
                ) : slotLogs.length === 0 ? (
                  <div className="p-8 text-center text-slate-500 text-xs">
                    No history recorded for this slot yet.
                  </div>
                ) : (
                  slotLogs.map((log) => {
                    const isViol = log.changeType === 'VIOLATION_DETECTED';
                    const isReassigned = log.changeType === 'SLOT_REASSIGNED';
                    const isMaintenance = log.changeType === 'MAINTENANCE' || log.changeType === 'MAINTENANCE_LOCKED' || log.changeType === 'MAINTENANCE_UNLOCKED';
                    const isCheckout = log.resolutionAction === 'CHECKOUT_RELEASED';
                    const isVehicleLeft = log.resolutionAction === 'VEHICLE_LEFT';
                    const isVehicleParked = log.resolutionAction === 'VEHICLE_PARKED' || log.resolutionAction === 'STAFF_CONFIRMED_PARKED';
                    const isCheckinTransit = log.resolutionAction === 'CHECKIN_IN_TRANSIT';
                    const isOverdueTransitLog = log.resolutionAction === 'OVERDUE_TRANSIT';
                    const isOverdueExitLog = log.resolutionAction === 'OVERDUE_EXIT';
                    const isCancelledLog = log.resolutionAction === 'SESSION_CANCELLED';

                    let badgeText = 'Parking Event';
                    let badgeClass = 'bg-slate-700/40 text-slate-300';
                    if (isViol) {
                      badgeText = 'Violation Detected';
                      badgeClass = 'bg-red-500/20 text-red-400 border border-red-500/30';
                    } else if (isMaintenance) {
                      badgeText = 'Slot Maintenance';
                      badgeClass = 'bg-amber-500/20 text-amber-300 border border-amber-500/30';
                    } else if (isOverdueTransitLog) {
                      badgeText = 'Overdue In-Transit';
                      badgeClass = 'bg-amber-500/20 text-amber-300 border border-amber-500/30';
                    } else if (isOverdueExitLog) {
                      badgeText = 'Overdue Exit';
                      badgeClass = 'bg-amber-500/20 text-amber-300 border border-amber-500/30';
                    } else if (isCancelledLog) {
                      badgeText = 'Session Cancelled';
                      badgeClass = 'bg-red-500/20 text-red-300 border border-red-500/30';
                    } else if (isCheckinTransit) {
                      badgeText = 'Check-In (In Transit)';
                      badgeClass = 'bg-purple-500/20 text-purple-300 border border-purple-500/30';
                    } else if (isCheckout) {
                      badgeText = 'Checkout - Available';
                      badgeClass = 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30';
                    } else if (isVehicleLeft) {
                      badgeText = 'Vehicle Left - Available';
                      badgeClass = 'bg-blue-500/20 text-blue-300 border border-blue-500/30';
                    } else if (isVehicleParked) {
                      badgeText = log.resolutionAction === 'STAFF_CONFIRMED_PARKED' ? 'Staff Confirmed Parked' : 'Vehicle Parked';
                      badgeClass = 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
                    } else if (isReassigned) {
                      badgeText = 'Slot Reassigned';
                      badgeClass = 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
                    }

                    return (
                      <div key={log._id} className="py-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${badgeClass}`}>
                            {badgeText}
                          </span>
                          <span className="text-[10px] text-slate-500 font-mono">
                            {new Date(log.createdAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                          </span>
                        </div>

                        {log.detectedPlate && (
                          <div className="text-slate-200 font-mono font-bold">
                            Plate: {formatLicensePlateDisplay(log.detectedPlate)}
                          </div>
                        )}

                        {log.evidenceSnapshot && (
                          <div className="rounded-lg overflow-hidden border border-white/10 max-h-[100px] bg-black/60 my-1">
                            <img src={log.evidenceSnapshot} alt="Evidence Crop" className="w-full h-auto max-h-[100px] object-contain" />
                          </div>
                        )}

                        {log.resolutionNote && (
                          <div className="text-[11px] text-emerald-400 italic">
                            {formatResolutionNote(log.resolutionNote)}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {selectedSlot.session && (
              <div className="mt-auto flex-shrink-0 pt-2 pb-2">
                <button
                  onClick={() => setShowCheckoutModal(true)}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#ffd555] py-4 font-extrabold uppercase tracking-wider text-[#080808] shadow-[0_0_20px_rgba(255,213,85,0.18)] transition-all hover:bg-[#ffe58a] focus:outline-none focus:ring-2 focus:ring-[#ffd555]/30 active:scale-[0.98]">
                  <X size={18} />
                  Checkout & Release Slot
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Staff Checkout Modal */}
      {showCheckoutModal && selectedSlot?.session && (
        <StaffCheckoutModal
          isOpen={showCheckoutModal}
          onClose={() => setShowCheckoutModal(false)}
          session={{ ...selectedSlot.session, parkingSlot: selectedSlot.id }}
          onSuccess={() => {
            const targetCode = String(selectedSlot.id || '').trim().toUpperCase();
            const targetPlate = String(selectedSlot.session?.licensePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
            setFloorAiStatusesMap((prev) => {
              const updated = {};
              Object.entries(prev).forEach(([fId, slots]) => {
                updated[fId] = (slots || []).filter((s) => {
                  const sCode = String(s.slotCode || '').trim().toUpperCase();
                  const sPlate = String(s.plate || s.detectedPlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
                  return sCode !== targetCode && (!targetPlate || sPlate !== targetPlate);
                });
              });
              return updated;
            });
            setShowCheckoutModal(false);
            setSelectedSlot(null);
            fetchLiveStatus(false);
          }}
        />
      )}

      {/* AI Overhead Camera Surveillance Modal (stays mounted in background when Auto-Scan 8s is active) */}
      <SlotCameraMonitorModal
        isOpen={showSurveillanceModal}
        onClose={() => setShowSurveillanceModal(false)}
        floors={floors}
        currentFloorId={currentFloorId}
        activeSessions={activeSessions}
        keepAliveInBackground={true}
        onAutoScanChange={setBgAutoScanActive}
        captureSnapshotRef={captureSlotSnapshotRef}
        onSlotStatusUpdate={(results, floorId) => {
          if (!floorId) return;
          setFloorAiStatusesMap((prev) => {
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
          fetchLiveStatus(false);
        }}
        onCheckoutSlot={(sessionOrSlot) => {
          setSelectedSlot({
            id: sessionOrSlot.parkingSlot,
            session: sessionOrSlot
          });
          setShowCheckoutModal(true);
        }}
      />

      {/* Wrong-Slot Violation Resolution Modal */}
      {selectedViolation && (
        <ViolationResolutionModal
          isOpen={Boolean(selectedViolation)}
          onClose={() => setSelectedViolation(null)}
          violation={selectedViolation}
          onPolicyUpdated={() => fetchLiveStatus(false)}
          onReassignSuccess={(sessionId, newSlotCode) => {
            const codesToClear = new Set(
              [selectedViolation?.slotCode, selectedViolation?.expectedSlot, newSlotCode]
                .filter(Boolean)
                .map((c) => String(c).trim().toUpperCase())
            );
            setFloorAiStatusesMap((prev) => {
              const updated = {};
              Object.entries(prev).forEach(([fId, slots]) => {
                updated[fId] = (slots || []).filter(
                  (s) => !codesToClear.has(String(s.slotCode || '').trim().toUpperCase())
                );
              });
              return updated;
            });
            fetchLiveStatus(false);
          }}
          onCheckout={(session) => {
            setSelectedSlot({
              id: session.parkingSlot,
              session
            });
            setShowCheckoutModal(true);
          }}
        />
      )}

      {/* Global Violation History Modal */}
      <GlobalViolationHistoryModal
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        floors={floors}
        currentFloorId={currentFloorId}
        onPolicyUpdated={() => fetchLiveStatus(false)}
        onViolationResolved={(slotCode, expectedSlot) => {
          const codes = [slotCode, expectedSlot].filter(Boolean).map((c) => String(c).trim().toUpperCase());
          if (codes.length > 0) {
            const codeSet = new Set(codes);
            setFloorAiStatusesMap((prev) => {
              const updated = {};
              Object.entries(prev).forEach(([fId, slots]) => {
                updated[fId] = (slots || []).filter(
                  (s) => !codeSet.has(String(s.slotCode || '').trim().toUpperCase())
                );
              });
              return updated;
            });
          } else {
            setFloorAiStatusesMap({});
          }
          fetchLiveStatus(false);
        }}
      />
    </div>
  );
}
