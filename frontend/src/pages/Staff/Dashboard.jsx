import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, apiFetch } from '../../services/api';
import { useSocket } from '../../hooks/useSocket';
import { useStaffCamera, useStaffLotState } from '../../contexts/StaffCameraContext';
import {
  buildStaffDashboardMetrics,
  buildStaffLotDiagnostics,
  getStaffDashboardOperationalStatus,
  getStaffDashboardSyncStatus,
  getStaffDashboardViewAvailability,
} from '../../utils/staffDashboardDiagnostics';
import toast, { Toaster } from 'react-hot-toast';
import { useLanguage } from '../../i18n/hooks/useLanguage';
import StaffDashboardView from './components/StaffDashboardView.jsx';

const getSlotZoneKey = (slot) => {
  const slotLabel = String(slot?.name || slot?.id || '').trim();
  const firstCharacter = slotLabel.charAt(0).toUpperCase();

  return /^[A-Z]$/.test(firstCharacter) ? firstCharacter : 'OTHER';
};

const compareSlotLabels = (firstSlot, secondSlot) => {
  const firstLabel = firstSlot.name || firstSlot.id;
  const secondLabel = secondSlot.name || secondSlot.id;

  return firstLabel.localeCompare(secondLabel, undefined, {
    numeric: true,
    sensitivity: 'base',
  });
};

export default function StaffDashboard() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const socket = useSocket();
  const staffCamera = useStaffCamera();
  const lotState = useStaffLotState();

  const [selectedGate, setSelectedGate] = useState('ENTRY_1');
  const [isTriggeringGate, setIsTriggeringGate] = useState(false);
  const [gatesState, setGatesState] = useState({
    ENTRY_1: { open: false, holdOpen: false, gate: 'ENTRY_1', licensePlate: '' },
    EXIT_1: { open: false, holdOpen: false, gate: 'EXIT_1', licensePlate: '' },
  });
  const [floors, setFloors] = useState([]);
  const [recentBookings, setRecentBookings] = useState([]);
  const [activeFloorBookings, setActiveFloorBookings] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [dbSlots, setDbSlots] = useState([]);
  const [summaryCounts, setSummaryCounts] = useState(null);
  const [syncStatus, setSyncStatus] = useState(() =>
    getStaffDashboardSyncStatus()
  );
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    try {
      const token =
        localStorage.getItem('accessToken') ||
        sessionStorage.getItem('accessToken') ||
        localStorage.getItem('token') ||
        '';
      const res = await apiFetch('/staff/overview-summary', {
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
      });

      if (res.ok && res.data?.success && res.data?.data) {
        const payload = res.data.data;
        setFloors(payload.floors || []);
        setDbSlots(payload.dbSlots || []);
        setSessions(payload.sessions || []);
        setRecentBookings(payload.recentBookings || []);
        setActiveFloorBookings(payload.activeFloorBookings || []);
        setSummaryCounts(payload.summary || null);
        setSyncStatus(getStaffDashboardSyncStatus({
          floors: true,
          bookings: true,
          sessions: true,
          slotsOk: true,
        }));
      } else {
        setSyncStatus(getStaffDashboardSyncStatus());
      }
    } catch {
      setSyncStatus(getStaffDashboardSyncStatus());
      toast.error(t('staffDashboard.syncFailed'));
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  }, [t]);

  // Listen to independent barrier status via Socket.IO with light 8s fallback
  useEffect(() => {
    let barrierInFlight = false;
    const fetchBarrierStatus = async () => {
      if (barrierInFlight) return;
      barrierInFlight = true;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      try {
        const token = localStorage.getItem('accessToken');
        const res = await fetch(`${API_BASE}/iot/barrier-status`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
        const data = await res.json();
        if (data.success && data.gates) {
          setGatesState((prev) => ({ ...prev, ...data.gates }));
        }
      } catch {
        // ignore transient network failures
      } finally {
        clearTimeout(timeoutId);
        barrierInFlight = false;
      }
    };

    fetchBarrierStatus();
    const interval = setInterval(fetchBarrierStatus, 8000);

    const handleBarrierControl = (data) => {
      if (data && data.gate) {
        const normGate = (data.gate || 'ENTRY_1').toUpperCase();
        setGatesState((prev) => ({
          ...prev,
          [normGate]: {
            ...(prev[normGate] || {}),
            ...data,
            open: Boolean(data.open),
            holdOpen: Boolean(data.holdOpen),
          },
        }));
      }
    };

    const handleSlotsUpdated = () => {
      fetchData();
    };

    if (socket) {
      socket.on('gate:barrier_control', handleBarrierControl);
      socket.on('parking:slots_updated', handleSlotsUpdated);
    }

    return () => {
      clearInterval(interval);
      if (socket) {
        socket.off('gate:barrier_control', handleBarrierControl);
        socket.off('parking:slots_updated', handleSlotsUpdated);
      }
    };
  }, [socket, fetchData]);

  const activeGateState = gatesState[selectedGate] || {
    open: false,
    holdOpen: false,
    gate: selectedGate,
    licensePlate: '',
  };
  const gateOpen = Boolean(activeGateState.open);
  const gateHold = Boolean(activeGateState.holdOpen);

  const handleOpenGate = async (gateType = selectedGate) => {
    setIsTriggeringGate(true);
    try {
      const fallbackPlate = gateType === 'ENTRY_1' ? 'STAFF-IN' : 'STAFF-OUT';
      const token = localStorage.getItem('accessToken');
      const res = await apiFetch('/iot/open-barrier', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || sessionStorage.getItem('accessToken') || ''}` },
        body: JSON.stringify({
          gate: gateType,
          licensePlate: fallbackPlate,
          slotCode: 'STAFF',
        }),
      });
      if (res.ok && res.data?.success) {
        setGatesState((prev) => ({
          ...prev,
          [gateType]: {
            ...(prev[gateType] || {}),
            open: true,
            holdOpen: false,
            gate: gateType,
            licensePlate: fallbackPlate,
          },
        }));
        const label = gateType === 'ENTRY_1' ? t('staffDashboard.gate.entry') : t('staffDashboard.gate.exit');
        toast.success(t('staffDashboard.gateOpened', { gate: label }));
      } else {
        toast.error(res.data?.message || t('staffDashboard.gateOpenFailed'));
      }
    } catch {
      toast.error(t('staffDashboard.iotError'));
    } finally {
      setIsTriggeringGate(false);
    }
  };

  const handleCloseGate = async (gateType = selectedGate) => {
    setIsTriggeringGate(true);
    try {
      const token = localStorage.getItem('accessToken');
      const res = await apiFetch('/iot/close-barrier', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || sessionStorage.getItem('accessToken') || ''}` },
        body: JSON.stringify({ gate: gateType }),
      });
      if (res.ok && res.data?.success) {
        setGatesState((prev) => ({
          ...prev,
          [gateType]: {
            ...(prev[gateType] || {}),
            open: false,
            holdOpen: false,
          },
        }));
        const label = gateType === 'ENTRY_1' ? t('staffDashboard.gate.entry') : t('staffDashboard.gate.exit');
        toast.success(t('staffDashboard.gateClosed', { gate: label }));
      } else {
        toast.error(res.data?.message || t('staffDashboard.gateCloseFailed'));
      }
    } catch {
      toast.error(t('staffDashboard.iotError'));
    } finally {
      setIsTriggeringGate(false);
    }
  };

  const handleToggleHoldGate = async (gateType = selectedGate) => {
    setIsTriggeringGate(true);
    const targetGate = gatesState[gateType] || {};
    const newHold = !targetGate.holdOpen;
    try {
      const token = localStorage.getItem('accessToken');
      const res = await apiFetch('/iot/hold-barrier', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || sessionStorage.getItem('accessToken') || ''}` },
        body: JSON.stringify({ hold: newHold, gate: gateType }),
      });
      if (res.ok && res.data?.success) {
        setGatesState((prev) => ({
          ...prev,
          [gateType]: {
            ...(prev[gateType] || {}),
            holdOpen: newHold,
          },
        }));
        const label = gateType === 'ENTRY_1' ? t('staffDashboard.gate.entry') : t('staffDashboard.gate.exit');
        if (newHold) {
          toast(t('staffDashboard.gatePaused', { gate: label }));
        } else {
          toast.success(t('staffDashboard.gateResumed', { gate: label }));
        }
      } else {
        toast.error(res.data?.message || t('staffDashboard.gateToggleFailed'));
      }
    } catch {
      toast.error(t('staffDashboard.iotError'));
    } finally {
      setIsTriggeringGate(false);
    }
  };

  useEffect(() => {
    const initialFetch = setTimeout(fetchData, 0);
    const interval = setInterval(fetchData, 30000);
    return () => {
      clearTimeout(initialFetch);
      clearInterval(interval);
    };
  }, [fetchData]);

  const dashboardMetrics = useMemo(
    () => buildStaffDashboardMetrics({
      floors,
      dbSlots,
      sessions,
      bookings: recentBookings,
      summary: summaryCounts,
    }),
    [floors, dbSlots, sessions, recentBookings, summaryCounts]
  );
  const {
    activeFloor,
    activeFloorSlots,
  } = dashboardMetrics;
  const viewAvailability = getStaffDashboardViewAvailability(
    syncStatus.sources
  );
  const operationalStatus = getStaffDashboardOperationalStatus(
    syncStatus.sources
  );
  const lotDiagnostics = buildStaffLotDiagnostics({
    metrics: dashboardMetrics,
    availability: operationalStatus,
    t,
  });

  const activeFloorZones = useMemo(() => {
    const slotsByZone = activeFloorSlots.reduce((zones, slot) => {
      const zoneKey = getSlotZoneKey(slot);

      if (!zones.has(zoneKey)) zones.set(zoneKey, []);
      zones.get(zoneKey).push(slot);

      return zones;
    }, new Map());

    return Array.from(slotsByZone.entries())
      .sort(([firstZone], [secondZone]) => {
        if (firstZone === 'OTHER') return 1;
        if (secondZone === 'OTHER') return -1;
        return firstZone.localeCompare(secondZone, undefined, { numeric: true });
      })
      .map(([zoneKey, slots]) => ({
        key: zoneKey,
        label: zoneKey === 'OTHER' ? t('staffDashboard.otherSlots') : `Zone ${zoneKey}`,
        slots: [...slots].sort(compareSlotLabels),
      }));
  }, [activeFloorSlots, t]);

  const getSlotData = (slotObj) => {
    const slotLabel = slotObj.name || slotObj.id;
    if (!activeFloor) return { status: 'EMPTY', isVip: false };

    const dbSlotInfo = dbSlots.find((s) => s.slotNumber === slotLabel && String(s.floorID) === String(activeFloor._id));
    const isLayoutVip = slotObj.type === 'slot_vip' || slotObj.type?.includes('vip');
    const isDbVip = dbSlotInfo && ['monthly', 'yearly', 'reserved'].includes(dbSlotInfo.subscriptionType);
    const isVip = isLayoutVip || isDbVip;
    const hasAiAlert = Boolean(dbSlotInfo?.aiObservation?.isViolation);

    if (dbSlotInfo && dbSlotInfo.status === 'maintenance') {
      return { status: 'MAINTENANCE', plate: null, isVip, hasAiAlert: false };
    }

    const activeSession = sessions.find((s) =>
      (s.status === 'active' || s.status === 'ACTIVE') &&
      s.parkingSlot === slotLabel &&
      (!s.floorId || String(s.floorId?._id || s.floorId) === String(activeFloor._id))
    );

    if (activeSession) {
      return { status: 'OCCUPIED', plate: activeSession.licensePlate, isVip, hasAiAlert };
    }

    if (dbSlotInfo?.aiObservation?.occupied) {
      return { status: 'OCCUPIED', plate: dbSlotInfo.aiObservation.detectedPlate || null, isVip, hasAiAlert };
    }

    const booking = activeFloorBookings.find((b) =>
      b.parkingSlot === slotLabel &&
      String(b.floorId?._id || b.floorId) === String(activeFloor._id) &&
      ['ACTIVE', 'PENDING'].includes(b.status)
    );

    if (booking) {
      if (booking.status === 'ACTIVE') return { status: 'OCCUPIED', plate: booking.licensePlate, isVip, hasAiAlert };
      if (booking.status === 'PENDING') return { status: 'RESERVED', plate: booking.licensePlate, isVip, hasAiAlert };
    }

    return { status: 'EMPTY', isVip, hasAiAlert };
  };

  return (
    <>
      {!(loading && floors.length === 0) && <Toaster position="top-right" toastOptions={{
        style: { background: '#171D25', color: '#F8FAFC', border: '1px solid #29313A' }
      }} />}
      <StaffDashboardView
        loading={loading}
        floors={floors}
        metrics={dashboardMetrics}
        syncStatus={syncStatus}
        viewAvailability={viewAvailability}
        activeFloorZones={activeFloorZones}
        getSlotData={getSlotData}
        lotDiagnostics={lotDiagnostics}
        navigate={navigate}
        selectedGate={selectedGate}
        setSelectedGate={setSelectedGate}
        gateOpen={gateOpen}
        gateHold={gateHold}
        isTriggeringGate={isTriggeringGate}
        handleOpenGate={handleOpenGate}
        handleCloseGate={handleCloseGate}
        handleToggleHoldGate={handleToggleHoldGate}
        gateCamLive={Boolean(staffCamera?.hasLiveCameras)}
        lotCamLive={Boolean(lotState?.lotAutoScanEnabled)}
        onToggleGateCam={() => staffCamera?.toggleGateCameras?.()}
        onToggleLotCam={() => staffCamera?.toggleLotCamera?.()}
      />
    </>
  );
}
