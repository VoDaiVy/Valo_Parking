import { useParkingMonitorSource } from '../../../hooks/useParkingMonitorSource';
import { useSocket } from '../../../hooks/useSocket';
import { parkingMonitorRequest } from '../../../services/parkingMonitorService';
import AnimatedNumber from '../../../components/AnimatedNumber';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { surveillanceSlotState, formatConflictSummary } from '../../../utils/surveillanceSlotState';
import {
  X,
  Camera,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Sliders,
  Sparkles,
  Layers,
  ArrowRight,
  ShieldAlert,
  Phone,
  Clock,
  LogOut,
  Wand2,
  Save,
  ZoomIn,
  ZoomOut,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  RotateCw,
  Eye,
  EyeOff,
  Volume2,
  VolumeX,
  Zap,
  ChevronDown,
  Lock,
  Unlock
} from 'lucide-react';
import { API_BASE } from '../../../services/api';
import toast from 'react-hot-toast';
import { formatLicensePlateDisplay } from '../../../utils/licensePlate';
import { renderOrientedCanvas } from '../../../utils/cameraLaneCapture';

const EMPTY_REMOTE_FEED = {
  image: null,
  status: 'offline',
  cameraStatus: 'stopped',
  ownerRole: null,
  ownerName: '',
  cameraLabel: '',
  isSelf: false,
  lastPreviewAt: null,
  lastScanAt: null,
  canRequestScan: false,
  loading: false,
  requesting: false,
};

const ROBOFLOW_CALIBRATED_SLOTS = [
  { slotCode: 'A1', polygon: [[0.0313, 0.0947], [0.1197, 0.0944], [0.1203, 0.3034], [0.0318, 0.3036]] },
  { slotCode: 'A2', polygon: [[0.1322, 0.106], [0.2163, 0.1062], [0.2157, 0.3083], [0.1316, 0.308]] },
  { slotCode: 'A3', polygon: [[0.2271, 0.1156], [0.3048, 0.1163], [0.3031, 0.3118], [0.2254, 0.3111]] },
  { slotCode: 'A4', polygon: [[0.3169, 0.1278], [0.3912, 0.1291], [0.3878, 0.3182], [0.3135, 0.3168]] },
  { slotCode: 'A5', polygon: [[0.4012, 0.1359], [0.4723, 0.1375], [0.4681, 0.3206], [0.397, 0.319]] },
  { slotCode: 'B1', polygon: [[0.5189, 0.1472], [0.5838, 0.1488], [0.5793, 0.3254], [0.5144, 0.3237]] },
  { slotCode: 'B2', polygon: [[0.5917, 0.1553], [0.6544, 0.1564], [0.6513, 0.3277], [0.5886, 0.3266]] },
  { slotCode: 'B3', polygon: [[0.6625, 0.1617], [0.7229, 0.1634], [0.7182, 0.331], [0.6578, 0.3293]] },
  { slotCode: 'B4', polygon: [[0.7303, 0.1687], [0.7876, 0.1705], [0.7824, 0.3334], [0.7251, 0.3316]] },
  { slotCode: 'B5', polygon: [[0.7951, 0.1747], [0.8508, 0.1769], [0.8446, 0.3364], [0.789, 0.3342]] },
  { slotCode: 'A6', polygon: [[0.0313, 0.3163], [0.1192, 0.3166], [0.1187, 0.5164], [0.0308, 0.5161]] },
  { slotCode: 'A7', polygon: [[0.1313, 0.3212], [0.2149, 0.3215], [0.2141, 0.5148], [0.1305, 0.5145]] },
  { slotCode: 'A8', polygon: [[0.2254, 0.326], [0.3037, 0.3267], [0.302, 0.5136], [0.2237, 0.5129]] },
  { slotCode: 'A9', polygon: [[0.3142, 0.3293], [0.3881, 0.3301], [0.3861, 0.5113], [0.3123, 0.5104]] },
  { slotCode: 'A10', polygon: [[0.3971, 0.3325], [0.4671, 0.3334], [0.4649, 0.509], [0.3949, 0.5081]] },
  { slotCode: 'B6', polygon: [[0.5142, 0.337], [0.5799, 0.3384], [0.5764, 0.507], [0.5107, 0.5056]] },
  { slotCode: 'B7', polygon: [[0.5881, 0.3393], [0.6501, 0.341], [0.6454, 0.5066], [0.5834, 0.5048]] },
  { slotCode: 'C1', polygon: [[0.0301, 0.7082], [0.1172, 0.7079], [0.1179, 0.9059], [0.0308, 0.9062]] },
  { slotCode: 'C2', polygon: [[0.1284, 0.6998], [0.2109, 0.6998], [0.2109, 0.8924], [0.1284, 0.8924]] },
  { slotCode: 'C3', polygon: [[0.2224, 0.6926], [0.2992, 0.6942], [0.2953, 0.8818], [0.2184, 0.8802]] },
  { slotCode: 'C4', polygon: [[0.3083, 0.6853], [0.3819, 0.6862], [0.3796, 0.8683], [0.306, 0.8673]] },
  { slotCode: 'C5', polygon: [[0.3913, 0.6805], [0.4601, 0.682], [0.4561, 0.858], [0.3873, 0.8564]] },
  { slotCode: 'D1', polygon: [[0.5064, 0.6717], [0.5696, 0.6731], [0.5656, 0.8429], [0.5024, 0.8414]] },
  { slotCode: 'D2', polygon: [[0.579, 0.6651], [0.6392, 0.6667], [0.6346, 0.8349], [0.5744, 0.8332]] },
  { slotCode: 'D3', polygon: [[0.6477, 0.6605], [0.7066, 0.662], [0.7024, 0.8257], [0.6435, 0.8242]] },
  { slotCode: 'D4', polygon: [[0.7139, 0.657], [0.7705, 0.6586], [0.766, 0.8167], [0.7094, 0.8151]] },
  { slotCode: 'D5', polygon: [[0.7782, 0.6516], [0.8326, 0.6539], [0.8262, 0.8107], [0.7717, 0.8084]] },
];

// Helper to guarantee 100% clean English violation messages even if legacy backend data contains Vietnamese
const formatViolationEnglish = (res, slotCode) => {
  if (!res) return '';
  const hasVietnamese = (txt = '') => /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(txt);
  const isConflictSpecificMsg = Boolean(
    res.violationMessage &&
    !hasVietnamese(res.violationMessage) &&
    (res.slotConflict || /BOOKED|HELD|VIP slot|Booking conflict|Slot collision|check-in/i.test(res.violationMessage))
  );
  if (isConflictSpecificMsg) {
    return res.violationMessage;
  }

  const isWrong = res.status === 'WRONG_SLOT_VIOLATION' || res.violationType === 'WRONG_SLOT_VIOLATION';
  const isBookingConflict = res.status === 'BOOKING_SLOT_CONFLICT' || res.violationType === 'BOOKING_SLOT_CONFLICT';
  const isDoubleParking = res.status === 'DOUBLE_PARKING_VIOLATION' || res.violationType === 'DOUBLE_PARKING_VIOLATION' || Boolean(res.occupiedByOverlap);
  const isUnauth = res.status === 'UNAUTHORIZED_PARKING' || res.violationType === 'UNAUTHORIZED_PARKING';
  const rawPlate = isUnauth
    ? (res.plate || res.detectedPlate || '')
    : (res.plate || res.detectedPlate || res.expectedPlate || res.session?.licensePlate);
  const plateDisp = rawPlate ? formatLicensePlateDisplay(rawPlate) : '';
  const subj = plateDisp ? `Vehicle ${plateDisp}` : 'Unidentified vehicle';
  const isPending = res.status === 'CHECKED_IN_PENDING_PARK' || res.violationType === 'CHECKED_IN_PENDING_PARK';
  const isOverdueTransit = res.status === 'OVERDUE_TRANSIT' || res.violationType === 'OVERDUE_TRANSIT';
  const isExiting = res.status === 'EXITING_TO_GATE' || res.violationType === 'EXITING_TO_GATE';
  const isOverdueExit = res.status === 'OVERDUE_EXIT' || res.violationType === 'OVERDUE_EXIT';
  const isMisplacedHeld = res.status === 'MISPLACED_HELD' || res.violationType === 'MISPLACED_HELD';

  if (isDoubleParking) {
    if (res.primarySlot) {
      return `${subj} parked at ${res.primarySlot} is occupying too much of adjacent slot ${slotCode}!`;
    }
    return `${subj} is straddling across two parking slots (encroaching ${slotCode})!`;
  }
  if (isBookingConflict) {
    return res.violationMessage || `Booking conflict at slot ${slotCode}${plateDisp ? ` involving ${plateDisp}` : ''}!`;
  }
  if (isWrong) {
    if (res.expectedSlot) {
      return `${subj} assigned to slot ${res.expectedSlot}, but parked at ${slotCode}!`;
    }
    return `${subj} parked in wrong slot (assigned elsewhere)!`;
  }
  if (isUnauth) {
    return `${subj} parked at slot ${slotCode} without an active check-in or reservation!`;
  }
  if (isMisplacedHeld) {
    return res.violationMessage || `Reserved for ${plateDisp || 'vehicle'} (currently parked in another slot).`;
  }
  if (isOverdueTransit) {
    return res.violationMessage || `${subj} checked in at gate and has not arrived at slot ${slotCode} (overdue)!`;
  }
  if (isOverdueExit) {
    return res.violationMessage || `${subj} left slot ${slotCode} and has not checked out at exit gate (overdue)!`;
  }
  if (isPending) {
    const timeStr = res.session?.checkInTime
      ? new Date(res.session.checkInTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
      : '';
    return `${subj} checked in at gate${timeStr ? ` at ${timeStr}` : ''}; currently in transit to slot ${slotCode}.`;
  }
  if (isExiting) {
    return `${subj} left slot ${slotCode} and is heading toward exit gate (pending checkout).`;
  }
  if (res.violationMessage && !hasVietnamese(res.violationMessage)) {
    return res.violationMessage;
  }
  return 'Parking policy exception detected.';
};

export default function SlotCameraMonitorModal({
  isOpen,
  onClose,
  floors = [],
  currentFloorId,
  activeSessions = [],
  dbSlots = [],
  activeBookings = [],
  activeHolds = [],
  onCheckoutSlot,
  onSlotStatusUpdate,
  keepAliveInBackground = false,
  externalAutoScan,
  onAutoScanChange = null,
  onFloorCalibrationSaved = null,
  captureSnapshotRef = null,
  onBackgroundViolation = null,
  preferRemoteCamera = false,
}) {
  const [selectedFloorId, setSelectedFloorId] = useState(currentFloorId || (floors[0]?._id ?? null));
  const [mode, setMode] = useState('monitor'); // 'monitor' | 'calibrate'
  const [activeZoneFilter, setActiveZoneFilter] = useState('ALL');
  const [availableCameras, setAvailableCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');

  const activeFloor = useMemo(() => {
    return floors.find((f) => f._id === selectedFloorId) || floors[0] || null;
  }, [floors, selectedFloorId]);

  const floorData = useMemo(() => {
    if (!activeFloor) return { zones: {}, allSlots: [] };
    const elements = activeFloor.layoutData?.elements || [];
    const slotElements = elements.filter((el) => el.type && el.type.startsWith('slot') && el.name);
    const zones = {};
    const allSlots = [];

    const sortSlots = (list) => {
      return [...list].sort((a, b) => {
        const numA = parseInt((a.name || a).replace(/\D/g, ''), 10) || 0;
        const numB = parseInt((b.name || b).replace(/\D/g, ''), 10) || 0;
        return numA - numB;
      });
    };

    slotElements.forEach((el) => {
      const code = el.name.trim().toUpperCase();
      const prefix = code[0] || 'OTHER';
      if (!zones[prefix]) zones[prefix] = [];
      zones[prefix].push(code);
    });

    // Sort slots numerically within each zone
    Object.keys(zones).forEach((k) => {
      zones[k] = sortSlots(zones[k]);
      allSlots.push(...zones[k]);
    });

    return { zones, allSlots };
  }, [activeFloor]);

  const DEFAULT_BOARD_CORNERS = useMemo(() => [
    [0.120, 0.270], // 0: Top-Left (TL)  — UGREEN Camera 4K centered diorama
    [0.870, 0.270], // 1: Top-Right (TR)
    [0.940, 0.840], // 2: Bottom-Right (BR)
    [0.090, 0.840], // 3: Bottom-Left (BL)
  ], []);

  const [boardCorners, setBoardCorners] = useState(DEFAULT_BOARD_CORNERS);
  const [activeCornerIndex, setActiveCornerIndex] = useState(null);
  const [isLayoutLocked, setIsLayoutLocked] = useState(false);

  const [slotScale, setSlotScale] = useState({ x: 1.0, y: 1.0 });

  // Compute 3x3 Projective Homography matrix mapping unit square [0..1]x[0..1] -> [TL, TR, BR, BL]
  const computeHomography = useCallback((corners) => {
    const [TL, TR, BR, BL] = corners || DEFAULT_BOARD_CORNERS;
    const src = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const dst = [TL, TR, BR, BL];
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const [u, v] = src[i];
      const [x, y] = dst[i];
      A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
      b.push(x);
      A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
      b.push(y);
    }
    // Gaussian elimination with partial pivoting (8x8)
    const n = 8;
    const aug = A.map((row, idx) => [...row, b[idx]]);
    for (let col = 0; col < n; col++) {
      let maxRow = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(aug[r][col]) > Math.abs(aug[maxRow][col])) maxRow = r;
      }
      if (Math.abs(aug[maxRow][col]) < 1e-10) return null;
      [aug[col], aug[maxRow]] = [aug[maxRow], aug[col]];
      const pivot = aug[col][col];
      for (let c = col; c <= n; c++) aug[col][c] /= pivot;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const factor = aug[r][col];
        for (let c = col; c <= n; c++) aug[r][c] -= factor * aug[col][c];
      }
    }
    return [
      aug[0][n], aug[1][n], aug[2][n],
      aug[3][n], aug[4][n], aug[5][n],
      aug[6][n], aug[7][n], 1.0,
    ];
  }, [DEFAULT_BOARD_CORNERS]);

  // Project normalized (u, v) via 3x3 Homography (fallback to bilinear if degenerate)
  const projectPoint = useCallback((u, v, corners, H = null) => {
    if (H) {
      const w = H[6] * u + H[7] * v + H[8];
      if (Math.abs(w) > 1e-7) {
        const x = (H[0] * u + H[1] * v + H[2]) / w;
        const y = (H[3] * u + H[4] * v + H[5]) / w;
        return [Number(x.toFixed(4)), Number(y.toFixed(4))];
      }
    }
    const [TL, TR, BR, BL] = corners || DEFAULT_BOARD_CORNERS;
    const x = (1 - u) * (1 - v) * TL[0] + u * (1 - v) * TR[0] + u * v * BR[0] + (1 - u) * v * BL[0];
    const y = (1 - u) * (1 - v) * TL[1] + u * (1 - v) * TR[1] + u * v * BR[1] + (1 - u) * v * BL[1];
    return [Number(x.toFixed(4)), Number(y.toFixed(4))];
  }, [DEFAULT_BOARD_CORNERS]);

  // Generate all 27 slot polygons from 4 board corners with perspective transformation
  const generateSlotsFromCorners = useCallback((corners, floor, scale = { x: 1.0, y: 1.0 }) => {
    const elements = floor?.layoutData?.elements || [];
    const slotEls = elements.filter((el) => el.type && el.type.startsWith('slot') && el.name);
    if (slotEls.length === 0) return [];

    const sortEls = (list) => {
      return [...list].sort((a, b) => {
        const numA = parseInt((a.name || '').replace(/\D/g, ''), 10) || 0;
        const numB = parseInt((b.name || '').replace(/\D/g, ''), 10) || 0;
        return numA - numB;
      });
    };

    const zonesMap = {};
    slotEls.forEach((el) => {
      const code = el.name.trim().toUpperCase();
      const prefix = code[0] || 'OTHER';
      if (!zonesMap[prefix]) zonesMap[prefix] = [];
      zonesMap[prefix].push(el);
    });

    Object.keys(zonesMap).forEach((k) => {
      zonesMap[k] = sortEls(zonesMap[k]);
    });

    const result = [];
    const sx = scale.x || 1.0;
    const sy = scale.y || 1.0;

    const maxSlotsInZone = Math.max(...Object.values(zonesMap).map((arr) => arr.length), 5);
    const isTwoRowLayout = maxSlotsInZone <= 5 && slotEls.length <= 20;

    const H = computeHomography(corners);

    const getSlotPoly = (colIdx, rowIdx, isRightZone) => {
      let u1, u2;
      if (isTwoRowLayout) {
        const slotWidth = 0.085 * sx;
        const baseU = isRightZone ? 0.575 : 0.000;
        u1 = baseU + colIdx * 0.085;
        u2 = u1 + slotWidth;
      } else {
        const baseUStart = isRightZone ? 0.540 : 0.00;
        const cWidth = 0.090;
        const sWidth = 0.080 * sx;
        const uCenter = baseUStart + colIdx * cWidth + (sWidth / 2);
        u1 = uCenter - sWidth / 2;
        u2 = uCenter + sWidth / 2;
      }

      let v1, v2;
      if (isTwoRowLayout) {
        if (rowIdx === 0) {
          v1 = 0.000;
          v2 = 0.365 * sy;
        } else {
          v1 = 0.510;
          v2 = 1.000 * sy;
        }
      } else {
        if (rowIdx === 0) {
          v1 = 0.00;
          v2 = 0.26 * sy;
        } else if (rowIdx === 1) {
          v1 = 0.29;
          v2 = (0.29 + 0.25) * sy;
        } else {
          v1 = 0.73;
          v2 = (0.73 + 0.25) * sy;
        }
      }

      // Mỗi ô đỗ được chiếu qua Homography 3D từ 4 chốt sa bàn
      return [
        projectPoint(u1, Math.max(0, v1), corners, H),
        projectPoint(u2, Math.max(0, v1), corners, H),
        projectPoint(u2, Math.min(1, v2), corners, H),
        projectPoint(u1, Math.min(1, v2), corners, H),
      ];
    };

    const zoneKeys = Object.keys(zonesMap).sort();
    const zA = zoneKeys[0] || 'A';
    const zB = zoneKeys[1] || 'B';
    const zC = zoneKeys[2] || 'C';
    const zD = zoneKeys[3] || 'D';

    // Zone 1 (Top-Left: Row 0 = 1..5, Row 1 = 6..10)
    const zoneA = zonesMap[zA] || [];
    zoneA.forEach((el, idx) => {
      const r = Math.floor(idx / 5);
      const c = idx % 5;
      result.push({
        slotCode: el.name,
        polygon: getSlotPoly(c, r, false),
      });
    });

    // Zone 2 (Top-Right: Row 0 = 1..5, Row 1 = 6..7)
    const zoneB = zonesMap[zB] || [];
    zoneB.forEach((el, idx) => {
      const r = Math.floor(idx / 5);
      const c = idx % 5;
      result.push({
        slotCode: el.name,
        polygon: getSlotPoly(c, r, true),
      });
    });

    // Zone 3 (Bottom-Left: Row 1 cho sa bàn 20 ô, hoặc Row 2 cho sa bàn 27 ô)
    const zoneC = zonesMap[zC] || [];
    zoneC.forEach((el, idx) => {
      const c = idx % 5;
      result.push({
        slotCode: el.name,
        polygon: getSlotPoly(c, isTwoRowLayout ? 1 : 2, false),
      });
    });

    // Zone 4 (Bottom-Right: Row 1 cho sa bàn 20 ô, hoặc Row 2 cho sa bàn 27 ô)
    const zoneD = zonesMap[zD] || [];
    zoneD.forEach((el, idx) => {
      const c = idx % 5;
      result.push({
        slotCode: el.name,
        polygon: getSlotPoly(c, isTwoRowLayout ? 1 : 2, true),
      });
    });

    return result;
  }, [computeHomography, projectPoint]);

  // Generate Floor Grid default
  const generateFloorLayoutGrid = useCallback((floor) => {
    return generateSlotsFromCorners(boardCorners, floor, slotScale);
  }, [boardCorners, generateSlotsFromCorners, slotScale]);

  const [slotRois, setSlotRois] = useState(() => generateFloorLayoutGrid(activeFloor));
  const [selectedSlotIndex, setSelectedSlotIndex] = useState(-1);
  const [activeHandleIndex, setActiveHandleIndex] = useState(null);

  // Status Filter: 'ALL' | 'WRONG_SLOT' | 'UNAUTHORIZED' | 'PENDING' | 'VALID' | 'EMPTY'
  const [activeStatusFilter, setActiveStatusFilter] = useState('ALL');
  const [reassigningSlot, setReassigningSlot] = useState(null);
  const [reassignSuccessMsg, setReassignSuccessMsg] = useState('');
  const lastAlertedViolationsRef = useRef('');

  // Audio Alerts with local persistence
  const [isSoundEnabled, setIsSoundEnabled] = useState(() => {
    try {
      return localStorage.getItem('valo_cam_sound_enabled') !== 'false';
    } catch (e) {
      return true;
    }
  });

  const toggleSound = useCallback(() => {
    setIsSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('valo_cam_sound_enabled', String(next));
      } catch (e) { }
      return next;
    });
  }, []);

  // Web Audio API high-tech sound synthesizer (no external asset dependencies)
  const playAlertSound = useCallback((type = 'violation') => {
    if (!isSoundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        ctx.resume();
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (type === 'violation') {
        // High-tech two-tone cyber alert: 880Hz -> 440Hz
        const now = ctx.currentTime;
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.setValueAtTime(440, now + 0.16);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.start(now);
        osc.stop(now + 0.35);
      } else if (type === 'success') {
        // Crisp dual chime: 523Hz (C5) -> 659Hz (E5)
        const now = ctx.currentTime;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.12);
        gain.gain.setValueAtTime(0.25, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        osc.start(now);
        osc.stop(now + 0.3);
      }
    } catch (e) {
      console.debug('Audio alert playback error:', e);
    }
  }, [isSoundEnabled]);

  // Per-floor persistent scan results: { [floorId]: [slotResults] }
  const [floorScanResultsMap, setFloorScanResultsMap] = useState({});
  const [scanResults, setScanResults] = useState([]);
  const [isScanning, setIsScanning] = useState(false);
  const [aiMode, setAiMode] = useState('hybrid'); // 'hybrid' | 'gemini' | 'local'
  const [activeAiEngine, setActiveAiEngine] = useState('');
  const [lastScanDuration, setLastScanDuration] = useState(null);
  const [isAutoDetecting, setIsAutoDetecting] = useState(false);
  const [internalAutoScan, setInternalAutoScan] = useState(() => {
    try {
      return localStorage.getItem('valo_parking_lot_auto_scan') === 'true';
    } catch {
      return false;
    }
  });
  const isControlledAutoScan = externalAutoScan !== undefined;
  const autoScanEnabled = isControlledAutoScan ? Boolean(externalAutoScan) : internalAutoScan;
  const setAutoScanEnabled = useCallback((nextOrUpdater) => {
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(autoScanEnabled) : Boolean(nextOrUpdater);
    try {
      localStorage.setItem('valo_parking_lot_auto_scan', String(next));
    } catch { }
    if (!isControlledAutoScan) {
      setInternalAutoScan(next);
    }
    if (onAutoScanChange) onAutoScanChange(next);
  }, [autoScanEnabled, isControlledAutoScan, onAutoScanChange]);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [showGridOverlay, setShowGridOverlay] = useState(true); // Mặc định hiển thị lưới ô đỗ để người dùng luôn thấy khung viền ô đỗ
  const [cameraMisalignedWarning, setCameraMisalignedWarning] = useState(null);
  const [floorMismatch, setFloorMismatch] = useState(null);
  const [isAiDropdownOpen, setIsAiDropdownOpen] = useState(false);
  const [cameraRotation, setCameraRotation] = useState(() => {
    try {
      const saved = localStorage.getItem('valo_slot_camera_rotation');
      const num = Number(saved);
      return [0, 90, 180, 270].includes(num) ? num : 0;
    } catch {
      return 0;
    }
  });

  const videoRef = useRef(null);
  const remoteImgRef = useRef(null);
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const modalRootRef = useRef(null);
  const streamRef = useRef(null);

  // Blur focused element inside modal before hiding with aria-hidden to avoid Chromium warning
  useEffect(() => {
    if (!isOpen && modalRootRef.current && document.activeElement && modalRootRef.current.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  }, [isOpen]);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (isOpen) {
      if (!wasOpenRef.current) {
        wasOpenRef.current = true;
        if (currentFloorId) {
          setSelectedFloorId(currentFloorId);
        } else if (floors.length > 0) {
          setSelectedFloorId(floors[0]._id);
        }
      }
    } else {
      wasOpenRef.current = false;
      if (!selectedFloorId && (currentFloorId || floors.length > 0)) {
        setSelectedFloorId(currentFloorId || floors[0]._id);
      }
    }
  }, [isOpen, currentFloorId, floors, selectedFloorId]);

  // Reset floor mismatch warning whenever user changes floor manually
  useEffect(() => {
    setFloorMismatch(null);
  }, [selectedFloorId]);

  // When active floor ACTUALLY changes, restore its scan results if any (never wipe on 5s parent polling)
  const prevRestoredFloorKeyRef = useRef(null);
  const floorScanResultsMapRef = useRef(floorScanResultsMap);
  floorScanResultsMapRef.current = floorScanResultsMap;

  useEffect(() => {
    if (!activeFloor) return;
    const floorId = activeFloor._id || activeFloor.name || 'default';
    if (prevRestoredFloorKeyRef.current === floorId) {
      return;
    }
    prevRestoredFloorKeyRef.current = floorId;
    setScanResults(floorScanResultsMapRef.current[floorId] || []);
  }, [activeFloor]);

  const lastLoadedFloorSignatureRef = useRef(null);
  const [isSavingCalibration, setIsSavingCalibration] = useState(false);

  const normalizeLoadedSlots = useCallback((rawSlots) => {
    const expectedSlotNames = new Set(floorData.allSlots.map((s) => s.toUpperCase()));
    if (!Array.isArray(rawSlots) || rawSlots.length === 0) return null;
    const valid = rawSlots.every((s) => {
      if (!s?.slotCode || !expectedSlotNames.has(String(s.slotCode).trim().toUpperCase())) return false;
      if (!Array.isArray(s.polygon) || s.polygon.length < 3) return false;
      return s.polygon.every((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])));
    });
    if (!valid || rawSlots.length !== floorData.allSlots.length) return null;
    return rawSlots.map((s) => ({
      slotCode: String(s.slotCode).trim().toUpperCase(),
      polygon: s.polygon.map((p) => [Number(p[0]), Number(p[1])]),
    }));
  }, [floorData.allSlots]);

  useEffect(() => {
    if (!activeFloor) return;
    const floorId = activeFloor._id || activeFloor.name || 'default';
    const dbCal = activeFloor.cameraCalibration;
    const sig = `${floorId}:${dbCal?.updatedAt || ''}:${dbCal?.locked ? 1 : 0}`;

    if (lastLoadedFloorSignatureRef.current === sig) {
      return;
    }
    lastLoadedFloorSignatureRef.current = sig;

    const storageKey = `valo_slot_roi_floor_v7_${floorId}`;
    const cStorageKey = `valo_board_corners_v7_${floorId}`;
    const lockKey = `valo_layout_locked_v8_${floorId}`;
    const rotKey = `valo_slot_camera_rotation_${floorId}`;
    let loaded = false;

    // 1. Authoritative shared DB calibration (persists across browsers/devices/restarts)
    const dbSlotsNormalized = normalizeLoadedSlots(dbCal?.slots);
    if (dbSlotsNormalized) {
      setSlotRois(dbSlotsNormalized);
      setSelectedSlotIndex(-1);
      if (Array.isArray(dbCal.corners) && dbCal.corners.length === 4) {
        setBoardCorners(dbCal.corners);
        localStorage.setItem(cStorageKey, JSON.stringify(dbCal.corners));
      }
      if ([0, 90, 180, 270].includes(Number(dbCal.rotation))) {
        setCameraRotation(Number(dbCal.rotation));
        localStorage.setItem(rotKey, String(dbCal.rotation));
      }
      const lockedFlag = Boolean(dbCal.locked);
      setIsLayoutLocked(lockedFlag);
      localStorage.setItem(storageKey, JSON.stringify(dbSlotsNormalized));
      localStorage.setItem(lockKey, String(lockedFlag));
      loaded = true;
    }

    // 2. LocalStorage fallback when floor has no DB calibration yet
    if (!loaded) {
      try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const parsed = normalizeLoadedSlots(JSON.parse(saved));
          if (parsed) {
            const a1 = parsed.find((s) => s.slotCode === 'A1');
            const isInverted = a1 && a1.polygon && Math.min(...a1.polygon.map((p) => p[1])) > 0.5;
            if (!isInverted) {
              setSlotRois(parsed);
              setSelectedSlotIndex(-1);
              loaded = true;
            } else {
              localStorage.removeItem(storageKey);
              localStorage.removeItem(cStorageKey);
            }
          }
        }
      } catch {
        // ignore storage parse error
      }

      if (!loaded) {
        const layoutGrid = generateFloorLayoutGrid(activeFloor);
        setSlotRois(layoutGrid);
        setSelectedSlotIndex(-1);
      }

      try {
        const savedCorners = localStorage.getItem(cStorageKey);
        if (savedCorners) {
          const parsedCorners = JSON.parse(savedCorners);
          if (Array.isArray(parsedCorners) && parsedCorners.length === 4) {
            setBoardCorners(parsedCorners);
          }
        }
        setIsLayoutLocked(localStorage.getItem(lockKey) === 'true');
        const savedRot = localStorage.getItem(rotKey) ?? localStorage.getItem('valo_slot_camera_rotation');
        if (savedRot != null) {
          const num = Number(savedRot);
          if ([0, 90, 180, 270].includes(num)) {
            setCameraRotation(num);
          }
        }
      } catch {
        // ignore storage parse error
      }
    }
  }, [activeFloor, normalizeLoadedSlots, generateFloorLayoutGrid]);

  const persistCalibrationToServer = useCallback(async (floorId, payload) => {
    if (!floorId) return null;
    try {
      const token = localStorage.getItem('token') || localStorage.getItem('accessToken') || '';
      const res = await fetch(`${API_BASE}/parking-floors/${floorId}/camera-calibration`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.data) {
        lastLoadedFloorSignatureRef.current = `${floorId}:${data.data.cameraCalibration?.updatedAt || ''}:${data.data.cameraCalibration?.locked ? 1 : 0}`;
        if (onFloorCalibrationSaved) {
          onFloorCalibrationSaved(data.data);
        }
        return data.data;
      }
    } catch (err) {
      console.warn('Persist camera calibration warning:', err?.message);
    }
    return null;
  }, [onFloorCalibrationSaved]);

  const handleRotateCamera = useCallback((delta = 90) => {
    const nextRotation = (cameraRotation + delta) % 360;
    setCameraRotation(nextRotation);
    const fKey = activeFloor ? (activeFloor._id || activeFloor.name || 'default') : 'default';
    localStorage.setItem(`valo_slot_camera_rotation_${fKey}`, String(nextRotation));
    localStorage.setItem('valo_slot_camera_rotation', String(nextRotation));

    setSlotRois((currentSlots) => {
      const a1 = Array.isArray(currentSlots) ? currentSlots.find((s) => s.slotCode === 'A1') : null;
      const isInverted = a1 && a1.polygon && Math.min(...a1.polygon.map((p) => p[1])) > 0.5;
      if (isInverted) {
        localStorage.removeItem(`valo_slot_roi_floor_v7_${fKey}`);
        localStorage.removeItem(`valo_board_corners_v7_${fKey}`);
        setBoardCorners(DEFAULT_BOARD_CORNERS);
        return generateFloorLayoutGrid(activeFloor);
      }
      return currentSlots;
    });

    if (activeFloor?._id && isLayoutLocked) {
      persistCalibrationToServer(activeFloor._id, { rotation: nextRotation });
    }
    toast.success(`Camera rotated to ${nextRotation}°`, { id: 'cam-rotate-toast', duration: 1500 });
  }, [cameraRotation, activeFloor, generateFloorLayoutGrid, isLayoutLocked, persistCalibrationToServer, DEFAULT_BOARD_CORNERS]);

  const isBuiltInWebcamLabel = (label = '') =>
    /facetime|built-in|integrated|chicony|continuity|virtual|obs/i.test(String(label || ''));

  const userOverrodeRemoteRef = useRef(false);
  const selectedCameraIdRef = useRef(selectedCameraId);
  useEffect(() => {
    selectedCameraIdRef.current = selectedCameraId;
  }, [selectedCameraId]);

  const loadCameras = useCallback(async ({ announceNewMatch = false } = {}) => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return [];
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter((d) => d.kind === 'videoinput');
      setAvailableCameras(videoDevices);
      if (videoDevices.length > 0) {
        const dbCalId = activeFloor?.cameraCalibration?.cameraDeviceId || '';
        const dbCalLabel = (activeFloor?.cameraCalibration?.cameraLabel || '').trim().toLowerCase();
        const savedLotCamId =
          localStorage.getItem('valo_parking_lot_camera_id') ||
          localStorage.getItem('valo_selected_camera_id');
        const matchedDbCam =
          (dbCalId && videoDevices.find((d) => d.deviceId === dbCalId)) ||
          (dbCalLabel && videoDevices.find((d) => (d.label || '').trim().toLowerCase() === dbCalLabel)) ||
          null;
        const matchedSaved = matchedDbCam || videoDevices.find((d) => d.deviceId === savedLotCamId);
        const curCam = videoDevices.find((d) => d.deviceId === selectedCameraIdRef.current);

        // Auto-select saved floor USB camera immediately when detected (including after hot-plug)
        if (matchedDbCam && matchedDbCam.deviceId !== selectedCameraIdRef.current) {
          setSelectedCameraId(matchedDbCam.deviceId);
          if (announceNewMatch) {
            toast.success(`Detected floor camera: ${matchedDbCam.label || 'USB Camera'}`, { id: 'lot-usb-found', duration: 2500 });
          }
        } else if (matchedSaved && !curCam) {
          setSelectedCameraId(matchedSaved.deviceId);
        } else if (!curCam) {
          // Avoid Gate Control's saved cameras when 2 separate webcams are present
          const gateCamIds = new Set();
          try {
            const entryCamId = localStorage.getItem('valo_entry_cam');
            const exitCamId = localStorage.getItem('valo_exit_cam');
            if (entryCamId) gateCamIds.add(entryCamId);
            if (exitCamId) gateCamIds.add(exitCamId);
          } catch {
            /* ignore localStorage read errors */
          }
          const externalCam =
            videoDevices.find(
              (d) => !gateCamIds.has(d.deviceId) && !isBuiltInWebcamLabel(d.label)
            ) ||
            videoDevices.find((d) => !gateCamIds.has(d.deviceId)) ||
            videoDevices[0];
          setSelectedCameraId(externalCam.deviceId);
        }
      }
      return videoDevices;
    } catch (err) {
      console.error('Failed to enumerate cameras:', err);
      return [];
    }
  }, [activeFloor?.cameraCalibration?.cameraDeviceId, activeFloor?.cameraCalibration?.cameraLabel]);

  // Refresh cameras whenever modal opens, background starts, or USB devices are plugged/unplugged
  useEffect(() => {
    if (!(isOpen || (keepAliveInBackground && autoScanEnabled))) return undefined;
    let active = true;
    queueMicrotask(() => {
      if (active) void loadCameras();
    });
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) {
      return () => {
        active = false;
      };
    }
    const handleDeviceChange = () => {
      void loadCameras({ announceNewMatch: true });
    };
    mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      active = false;
      mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [isOpen, keepAliveInBackground, autoScanEnabled, loadCameras]);

  const monitorSyncFnRef = useRef(null);

  // Start Camera Stream
  const startCamera = useCallback(async () => {
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      const constraints = {
        video: selectedCameraId
          ? {
            deviceId: { exact: selectedCameraId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
          : {
            facingMode: 'environment',
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        audio: false,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        const playPromise = videoRef.current.play();
        if (playPromise !== undefined) {
          playPromise.catch((e) => {
            // Suppress interrupted play promise
            console.debug('Video play was interrupted or aborted:', e.message);
          });
        }
        monitorSyncFnRef.current?.();
      }
    } catch (err) {
      console.error('Camera stream error:', err);
    }
  }, [selectedCameraId]);

  // Bidirectional Remote Camera Feed (whichever station — Staff or Admin — plugged in the USB cam streams; the other views & triggers scans)
  const [remoteViewMode, setRemoteViewMode] = useState(() => Boolean(preferRemoteCamera));
  const [remoteFeedState, setRemoteFeed] = useState({ ...EMPTY_REMOTE_FEED, floorId: null });
  const remoteFeed = remoteFeedState.floorId === activeFloor?._id ? remoteFeedState : EMPTY_REMOTE_FEED;
  const remoteFeedScopeRef = useRef(null);
  const remoteFeedRequestRef = useRef(0);
  const monitorSocket = useSocket();

  const cameraActive = !remoteViewMode && (isOpen || (keepAliveInBackground && autoScanEnabled));

  // A remote frame and its permissions belong only to the selected floor.
  useEffect(() => {
    const scope = { floorId: activeFloor?._id };
    remoteFeedScopeRef.current = scope;
    return () => { remoteFeedScopeRef.current = null; };
  }, [activeFloor?._id, remoteViewMode, isOpen]);

  const switchToRemoteView = useCallback((manual = true) => {
    if (manual) userOverrodeRemoteRef.current = true;
    setMode('monitor');
    setRemoteViewMode(true);
  }, []);

  const switchToLocalView = useCallback((manual = true) => {
    if (manual) userOverrodeRemoteRef.current = true;
    setRemoteViewMode(false);
    void loadCameras();
  }, [loadCameras]);

  useEffect(() => {
    if (cameraActive) {
      startCamera();
    } else {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    }
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [cameraActive, startCamera]);

  const activeFloorId = activeFloor?._id || '';

  const fetchRemoteCameraFeed = useCallback(async () => {
    const floorId = activeFloorId;
    const scope = remoteFeedScopeRef.current;
    if (!floorId || scope?.floorId !== floorId) return null;
    const request = ++remoteFeedRequestRef.current;
    const isCurrent = () => remoteFeedScopeRef.current === scope && remoteFeedRequestRef.current === request;
    setRemoteFeed((prev) => ({ ...(prev.floorId === floorId ? prev : EMPTY_REMOTE_FEED), floorId, loading: true }));
    try {
      const data = await parkingMonitorRequest(`/camera/${floorId}`);
      if (!isCurrent()) return null;
      const next = {
        image: data?.image || null,
        status: data?.status || 'offline',
        cameraStatus: data?.cameraStatus || 'stopped',
        ownerRole: data?.ownerRole || null,
        ownerName: data?.ownerName || '',
        cameraLabel: data?.cameraLabel || '',
        isSelf: Boolean(data?.isSelf),
        lastScanAt: data?.lastScanAt || null,
        lastPreviewAt: data?.lastPreviewAt || data?.lastScanAt || null,
        canRequestScan: Boolean(data?.canRequestScan),
        loading: false,
      };
      setRemoteFeed((prev) => ({
        ...prev,
        ...next,
        image: next.image || prev.image || null,
      }));
      return next;
    } catch {
      if (isCurrent()) setRemoteFeed((prev) => ({ ...prev, loading: false }));
      return null;
    }
  }, [activeFloorId]);

  // Smart Auto-Routing: if this computer does NOT have the calibrated floor USB camera attached,
  // but another operator (Staff or Admin) is already streaming online, auto-connect to Remote View instead of firing FaceTime/Chicony.
  useEffect(() => {
    userOverrodeRemoteRef.current = false;
  }, [isOpen, activeFloor?._id]);

  useEffect(() => {
    if (!isOpen || !activeFloor?._id) return undefined;
    let cancelled = false;
    const probeAndRoute = async () => {
      const [devices, remoteInfo] = await Promise.all([
        loadCameras(),
        fetchRemoteCameraFeed(),
      ]);
      if (cancelled || userOverrodeRemoteRef.current) return;

      const calId = activeFloor?.cameraCalibration?.cameraDeviceId || '';
      const calLabel = (activeFloor?.cameraCalibration?.cameraLabel || '').trim().toLowerCase();
      const hasSavedCam = Boolean(
        devices.find((d) => (calId && d.deviceId === calId) || (calLabel && (d.label || '').trim().toLowerCase() === calLabel))
      );

      if (hasSavedCam) {
        setRemoteViewMode(false);
        return;
      }

      if (remoteInfo && !remoteInfo.isSelf && remoteInfo.status !== 'offline') {
        setMode('monitor');
        setRemoteViewMode(true);
        return;
      }

      if (preferRemoteCamera) {
        setMode('monitor');
        setRemoteViewMode(true);
      }
    };
    void probeAndRoute();
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeFloor?._id, activeFloor?.cameraCalibration?.cameraDeviceId, activeFloor?.cameraCalibration?.cameraLabel, preferRemoteCamera, loadCameras, fetchRemoteCameraFeed]);

  useEffect(() => {
    if (!isOpen || !remoteViewMode || !activeFloorId) return undefined;
    let active = true;
    queueMicrotask(() => {
      if (active) void fetchRemoteCameraFeed();
    });
    const timer = setInterval(() => void fetchRemoteCameraFeed(), 4000);
    const onUpdated = (evt) => {
      if (!evt?.floorId || String(evt.floorId) === String(activeFloorId)) {
        void fetchRemoteCameraFeed();
      }
    };
    monitorSocket?.on('parking-monitor:updated', onUpdated);
    return () => {
      active = false;
      clearInterval(timer);
      monitorSocket?.off('parking-monitor:updated', onUpdated);
    };
  }, [isOpen, remoteViewMode, activeFloorId, fetchRemoteCameraFeed, monitorSocket]);

  const remotePublisherRoleLabel = remoteFeed.ownerRole === 'admin' ? 'Admin' : 'Staff';

  const handleTriggerRemoteScan = useCallback(async () => {
    const floorId = activeFloor?._id;
    const scope = remoteFeedScopeRef.current;
    if (!floorId || scope?.floorId !== floorId) return;
    setRemoteFeed((prev) => ({ ...(prev.floorId === floorId ? prev : EMPTY_REMOTE_FEED), floorId, requesting: true }));
    try {
      await parkingMonitorRequest('/scan-requests', {
        floorId,
        requestId: crypto.randomUUID(),
      });
      if (remoteFeedScopeRef.current !== scope) return;
      toast.success(`Scan command sent to ${remotePublisherRoleLabel} camera! Refreshing frame...`, { id: 'remote-scan-req' });
      setTimeout(() => {
        if (remoteFeedScopeRef.current === scope) void fetchRemoteCameraFeed();
      }, 1800);
    } catch (err) {
      if (remoteFeedScopeRef.current === scope) toast.error(err?.message || 'Remote camera is offline or calibrating.', { id: 'remote-scan-req' });
    } finally {
      if (remoteFeedScopeRef.current === scope) setRemoteFeed((prev) => ({ ...prev, requesting: false }));
    }
  }, [activeFloorId, remotePublisherRoleLabel, fetchRemoteCameraFeed]);

  // Nudge / Move All Slots
  const handleGlobalMove = (dx, dy) => {
    setBoardCorners((prev) =>
      prev.map(([cx, cy]) => [
        Number(Math.max(0.01, Math.min(0.99, cx + dx)).toFixed(4)),
        Number(Math.max(0.01, Math.min(0.99, cy + dy)).toFixed(4)),
      ])
    );
    setSlotRois((prev) =>
      prev.map((slot) => ({
        ...slot,
        polygon: slot.polygon.map(([x, y]) => [
          Number(Math.max(0.01, Math.min(0.99, x + dx)).toFixed(4)),
          Number(Math.max(0.01, Math.min(0.99, y + dy)).toFixed(4)),
        ]),
      }))
    );
  };

  // Zoom / Scale all slots
  const handleGlobalScale = (factor) => {
    const midX = boardCorners.reduce((acc, c) => acc + c[0], 0) / 4.0;
    const midY = boardCorners.reduce((acc, c) => acc + c[1], 0) / 4.0;

    const newCorners = boardCorners.map(([cx, cy]) => [
      Number(Math.max(0.01, Math.min(0.99, midX + (cx - midX) * factor)).toFixed(4)),
      Number(Math.max(0.01, Math.min(0.99, midY + (cy - midY) * factor)).toFixed(4)),
    ]);

    setBoardCorners(newCorners);
    const updatedSlots = generateSlotsFromCorners(newCorners, activeFloor, slotScale);
    if (updatedSlots.length > 0) {
      setSlotRois(updatedSlots);
    }
  };

  // Scale individual slot dimensions (width & height independently)
  const handleSlotDimensionScale = (factorX, factorY) => {
    const newScale = {
      x: Number((slotScale.x * factorX).toFixed(3)),
      y: Number((slotScale.y * factorY).toFixed(3)),
    };
    setSlotScale(newScale);
    const updatedSlots = generateSlotsFromCorners(boardCorners, activeFloor, newScale);
    if (updatedSlots.length > 0) {
      setSlotRois(updatedSlots);
    }
  };

  // Save Calibration to Database (ParkingFloor.cameraCalibration) & LocalStorage and lock layout
  const handleSaveCalibration = async () => {
    if (!activeFloor || isSavingCalibration) return;
    setIsSavingCalibration(true);
    const fKey = activeFloor._id || activeFloor.name || 'default';
    const currentCamObj = availableCameras.find((c) => c.deviceId === selectedCameraId) || null;
    const camLabel = currentCamObj?.label || '';

    localStorage.setItem(`valo_slot_roi_floor_v7_${fKey}`, JSON.stringify(slotRois));
    localStorage.setItem(`valo_board_corners_v7_${fKey}`, JSON.stringify(boardCorners));
    localStorage.setItem(`valo_layout_locked_v8_${fKey}`, 'true');
    localStorage.setItem(`valo_slot_camera_rotation_${fKey}`, String(cameraRotation));
    localStorage.setItem('valo_slot_camera_rotation', String(cameraRotation));
    setIsLayoutLocked(true);

    const saved = activeFloor._id
      ? await persistCalibrationToServer(activeFloor._id, {
          slots: slotRois,
          corners: boardCorners,
          rotation: cameraRotation,
          cameraDeviceId: selectedCameraId || '',
          cameraLabel: camLabel,
          locked: true,
        })
      : null;

    setIsSavingCalibration(false);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2000);
    toast.success(
      saved
        ? `Saved & locked ${activeFloor.name} layout to database.`
        : `Saved & locked ${activeFloor.name} layout locally.`
    );
  };

  const handleToggleLayoutLock = async () => {
    if (!activeFloor) return;
    const fKey = activeFloor._id || activeFloor.name || 'default';
    const nextLocked = !isLayoutLocked;
    setIsLayoutLocked(nextLocked);
    localStorage.setItem(`valo_layout_locked_v8_${fKey}`, String(nextLocked));
    if (nextLocked) {
      localStorage.setItem(`valo_slot_roi_floor_v7_${fKey}`, JSON.stringify(slotRois));
      localStorage.setItem(`valo_board_corners_v7_${fKey}`, JSON.stringify(boardCorners));
    }
    if (activeFloor._id) {
      const currentCamObj = availableCameras.find((c) => c.deviceId === selectedCameraId) || null;
      await persistCalibrationToServer(activeFloor._id, {
        ...(nextLocked ? {
          slots: slotRois,
          corners: boardCorners,
          rotation: cameraRotation,
          cameraDeviceId: selectedCameraId || '',
          cameraLabel: currentCamObj?.label || '',
        } : {}),
        locked: nextLocked,
      });
    }
    toast.success(
      nextLocked
        ? 'Layout locked: scans will preserve your calibrated grid.'
        : 'Unlocked (Auto-Align): scans or Calibrate Floor can update grid.'
    );
  };

  const handleResetToDiorama = async () => {
    if (!activeFloor) return;
    const fKey = activeFloor._id || activeFloor.name || 'default';
    const storageKey = `valo_slot_roi_floor_v7_${fKey}`;
    localStorage.removeItem(storageKey);
    localStorage.removeItem(`valo_board_corners_v7_${fKey}`);
    localStorage.setItem(`valo_layout_locked_v8_${fKey}`, 'false');
    setIsLayoutLocked(false);
    setBoardCorners(DEFAULT_BOARD_CORNERS);
    setSlotScale({ x: 1.0, y: 1.0 });
    const layout = generateSlotsFromCorners(DEFAULT_BOARD_CORNERS, activeFloor, { x: 1.0, y: 1.0 });
    setSlotRois(layout);
    localStorage.setItem(storageKey, JSON.stringify(layout));
    setSelectedSlotIndex(-1);
    if (activeFloor._id) {
      await persistCalibrationToServer(activeFloor._id, {
        slots: layout,
        corners: DEFAULT_BOARD_CORNERS,
        rotation: cameraRotation,
        locked: false,
      });
    }
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2000);
  };



  // AI Auto Detect Floor Grid
  const handleAutoDetectFloor = async () => {
    if (!videoRef.current || !videoRef.current.videoWidth || isAutoDetecting) return;
    setIsAutoDetecting(true);
    try {
      const video = videoRef.current;
      // Cap resolution at 1920×1080 to reduce payload size (~4× faster than 4K)
      const MAX_W = 1920;
      const MAX_H = 1080;
      const swapDims = cameraRotation === 90 || cameraRotation === 270;
      const srcW = swapDims ? video.videoHeight : video.videoWidth;
      const srcH = swapDims ? video.videoWidth : video.videoHeight;
      const scale = Math.min(1, MAX_W / srcW, MAX_H / srcH);
      const outW = Math.round(video.videoWidth * scale);
      const outH = Math.round(video.videoHeight * scale);
      const offscreen = document.createElement('canvas');
      renderOrientedCanvas(
        offscreen,
        video,
        { sx: 0, sy: 0, sw: video.videoWidth, sh: video.videoHeight },
        outW,
        outH,
        cameraRotation
      );
      const base64Image = offscreen.toDataURL('image/jpeg', 0.88); // 0.88 quality saves ~30% size vs 0.95

      const token = localStorage.getItem('token') || localStorage.getItem('accessToken') || '';
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const response = await fetch(`${API_BASE}/ai/auto-detect-grid`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          image: base64Image,
          slotCodes: floorData.allSlots,
        }),
      });

      const data = await response.json();
      if (data.success) {
        const fKey = activeFloor ? (activeFloor._id || activeFloor.name || 'default') : 'default';
        let didCalibrate = false;
        if (Array.isArray(data.slots) && data.slots.length > 0) {
          setSlotRois(data.slots);
          setSelectedSlotIndex(-1);
          if (Array.isArray(data.corners) && data.corners.length === 4) {
            setBoardCorners(data.corners);
            localStorage.setItem(`valo_board_corners_v7_${fKey}`, JSON.stringify(data.corners));
          }
          if (activeFloor) {
            localStorage.setItem(`valo_slot_roi_floor_v7_${fKey}`, JSON.stringify(data.slots));
          }
          didCalibrate = true;
        } else if (Array.isArray(data.corners) && data.corners.length === 4) {
          setBoardCorners(data.corners);
          localStorage.setItem(`valo_board_corners_v7_${fKey}`, JSON.stringify(data.corners));
          const alignedSlots = generateSlotsFromCorners(data.corners, activeFloor, slotScale);
          if (alignedSlots.length > 0) {
            setSlotRois(alignedSlots);
            setSelectedSlotIndex(-1);
            if (activeFloor) {
              localStorage.setItem(`valo_slot_roi_floor_v7_${fKey}`, JSON.stringify(alignedSlots));
            }
            didCalibrate = true;
          }
        }
        if (didCalibrate) {
          toast.success('Calibrated! Auto-Align stays active; click Save Layout only if you want to lock manually.');
        }
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 2000);
      }
    } catch (err) {
      console.error('Auto detect floor failed:', err);
    } finally {
      setIsAutoDetecting(false);
    }
  };

  const occupancyMemoryRef = useRef(new Map());

  const scanBusyRef = useRef(false);
  const pendingManualScanRef = useRef(null);
  const [isManualScanning, setIsManualScanning] = useState(false);
  const stableSlotLockRef = useRef(new Map());
  const unauthPendingCountRef = useRef(new Map());
  useEffect(() => {
    stableSlotLockRef.current.clear();
    unauthPendingCountRef.current.clear();
    pendingManualScanRef.current = null;
  }, [activeFloor?._id]);
  const capturePreviewFrame = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    try {
      const MAX_W = 640;
      const MAX_H = 360;
      const swapDims = cameraRotation === 90 || cameraRotation === 270;
      const srcW = swapDims ? video.videoHeight : video.videoWidth;
      const srcH = swapDims ? video.videoWidth : video.videoHeight;
      const scale = Math.min(1, MAX_W / srcW, MAX_H / srcH);
      const outW = Math.max(1, Math.round(video.videoWidth * scale));
      const outH = Math.max(1, Math.round(video.videoHeight * scale));
      const offscreen = document.createElement('canvas');
      renderOrientedCanvas(
        offscreen,
        video,
        { sx: 0, sy: 0, sw: video.videoWidth, sh: video.videoHeight },
        outW,
        outH,
        cameraRotation
      );
      return offscreen.toDataURL('image/jpeg', 0.55);
    } catch {
      return null;
    }
  }, [cameraRotation]);

  const activeCamObj = useMemo(
    () => availableCameras.find((c) => c.deviceId === selectedCameraId) || null,
    [availableCameras, selectedCameraId]
  );
  const savedFloorCamLabel = activeFloor?.cameraCalibration?.cameraLabel || '';
  const isCamMismatch = Boolean(
    !remoteViewMode &&
    isLayoutLocked &&
    savedFloorCamLabel &&
    activeCamObj?.label &&
    activeCamObj.label.trim().toLowerCase() !== savedFloorCamLabel.trim().toLowerCase()
  );
  // Safety guard: never let a laptop's built-in webcam (FaceTime/Chicony/Integrated) run unattended 8s Auto-Scan when an external camera is saved on this floor
  const autoScanPausedForWrongCam = Boolean(
    isCamMismatch &&
    activeCamObj?.label &&
    isBuiltInWebcamLabel(activeCamObj.label) &&
    !isBuiltInWebcamLabel(savedFloorCamLabel)
  );

  const remoteScanRef = useRef(null);
  const monitorSource = useParkingMonitorSource({ floorId: activeFloor?._id, active: cameraActive && !remoteViewMode && !autoScanPausedForWrongCam,
    streamRef, mode, autoScan: autoScanEnabled && !autoScanPausedForWrongCam, busyRef: scanBusyRef,
    cameraLabel: activeCamObj?.label || '',
    socket: monitorSocket,
    capturePreview: capturePreviewFrame,
    onCommand: command => remoteScanRef.current?.(command) });
  const monitorSourceReadyRef = useRef(false);
  useEffect(() => {
    monitorSyncFnRef.current = monitorSource.syncStream;
    monitorSourceReadyRef.current = Boolean(monitorSource.ready);
  }, [monitorSource.syncStream, monitorSource.ready]);

  const captureAndScanSlotsRef = useRef(null);
  const activeScanFloorRef = useRef(null);
  const scanGenerationRef = useRef(0);
  useEffect(() => {
    scanGenerationRef.current += 1;
    activeScanFloorRef.current = activeFloor?._id;
    return () => { activeScanFloorRef.current = null; scanGenerationRef.current += 1; };
  }, [activeFloor?._id]);

  // Capture and scan slots
  const captureAndScanSlots = useCallback(async (customSlots = null, forceDeep = false, options = {}) => {
    const { isAutoScanCall = false, monitorRequest = null } = options;
    const scanFloorId = activeFloor?._id;
    const scanGeneration = scanGenerationRef.current;
    const isCurrentScan = () => activeScanFloorRef.current === scanFloorId && scanGenerationRef.current === scanGeneration;
    if (!scanFloorId || activeScanFloorRef.current !== scanFloorId) return;
    const slotsToScan = Array.isArray(customSlots) && customSlots.length > 0 ? customSlots : slotRois;
    if (!videoRef.current || !videoRef.current.videoWidth || !Array.isArray(slotsToScan) || slotsToScan.length === 0) return;

    let effectiveSourceId = monitorSource.sourceId;
    let isMonitorDisabled = monitorSource.disabled;
    if (!isMonitorDisabled && (!monitorSource.ready || !monitorSource.owns())) {
      if (isAutoScanCall) return;
      const claimed = await monitorSource.takeOver?.();
      isMonitorDisabled = Boolean(claimed?.disabled);
      if (!isMonitorDisabled && !claimed?.ok) {
        toast.error('Another active camera scan is currently in progress on this floor.', { id: 'cam-lease-conflict' });
        return;
      }
      effectiveSourceId = claimed?.sourceId || effectiveSourceId;
    }

    // Taking over a publisher lease can finish after the user changes floors.
    if (!isCurrentScan()) return;

    if (scanBusyRef.current) {
      if (!isAutoScanCall && !monitorRequest) {
        pendingManualScanRef.current = { customSlots, forceDeep, floorId: scanFloorId, generation: scanGeneration };
        setIsManualScanning(true);
      }
      return;
    }
    scanBusyRef.current = true;
    setIsScanning(true);
    if (!isAutoScanCall) setIsManualScanning(true);
    const scanStartTime = Date.now();
    try {
      const video = videoRef.current;
      const MAX_W = 1600;
      const MAX_H = 900;
      const swapDims = cameraRotation === 90 || cameraRotation === 270;
      const srcW = swapDims ? video.videoHeight : video.videoWidth;
      const srcH = swapDims ? video.videoWidth : video.videoHeight;
      const scale = Math.min(1, MAX_W / srcW, MAX_H / srcH);
      const outW = Math.round(video.videoWidth * scale);
      const outH = Math.round(video.videoHeight * scale);
      const offscreen = document.createElement('canvas');
      renderOrientedCanvas(
        offscreen,
        video,
        { sx: 0, sy: 0, sw: video.videoWidth, sh: video.videoHeight },
        outW,
        outH,
        cameraRotation
      );
      const base64Image = offscreen.toDataURL('image/jpeg', 0.85);

      // Capture every ROI from this exact frame: any slot may become a new
      // violation, and the server needs its crop alongside the full image.
      const cropsMap = {};
      {
        const useLargeCrops = forceDeep || aiMode === 'gemini';
        const cropTargetW = useLargeCrops ? 320 : 160;
        const cropQuality = useLargeCrops ? 0.85 : 0.72;
        const cropCanvas = document.createElement('canvas');
        const cctx = cropCanvas.getContext('2d');
        try {
          for (const s of slotsToScan) {
            if (s.polygon && s.polygon.length >= 3) {
              const xs = s.polygon.map((p) => p[0]);
              const ys = s.polygon.map((p) => p[1]);
              let minX = Math.min(...xs);
              let maxX = Math.max(...xs);
              let minY = Math.min(...ys);
              let maxY = Math.max(...ys);

              const padX = (maxX - minX) * 0.20;
              const padY = (maxY - minY) * 0.20;
              minX = Math.max(0, minX - padX);
              maxX = Math.min(1, maxX + padX);
              minY = Math.max(0, minY - padY);
              maxY = Math.min(1, maxY + padY);

              const sx = minX * offscreen.width;
              const sy = minY * offscreen.height;
              const sWidth = (maxX - minX) * offscreen.width;
              const sHeight = (maxY - minY) * offscreen.height;

              if (sWidth > 10 && sHeight > 10 && cctx) {
                cropCanvas.width = cropTargetW;
                cropCanvas.height = Math.round(cropTargetW * (sHeight / sWidth)) || 120;
                cctx.drawImage(offscreen, sx, sy, sWidth, sHeight, 0, 0, cropCanvas.width, cropCanvas.height);
                cropsMap[s.slotCode] = cropCanvas.toDataURL('image/jpeg', cropQuality);
              }
            }
          }
        } catch (cropErr) {
          console.warn('Slot crop error:', cropErr);
        }
      }

      const token = localStorage.getItem('token') || localStorage.getItem('accessToken') || '';
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const response = await fetch(`${API_BASE}/ai/scan-slots`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          image: base64Image,
          ...(!isMonitorDisabled && effectiveSourceId ? { monitorSourceId: effectiveSourceId, monitorScanId: crypto.randomUUID(),
            monitorRequestId: monitorRequest?.requestId,
            monitorFrame: (() => { const thumbnail = document.createElement('canvas'); thumbnail.width = Math.min(offscreen.width, 800); thumbnail.height = Math.round(offscreen.height * thumbnail.width / offscreen.width); thumbnail.getContext('2d').drawImage(offscreen, 0, 0, thumbnail.width, thumbnail.height); return thumbnail.toDataURL('image/jpeg', 0.6); })() } : {}),
          slots: slotsToScan,
          crops: cropsMap,
          aiMode: forceDeep ? 'gemini' : aiMode,
          forceDeepScan: forceDeep,
          skipAutoCalibrate: isLayoutLocked,
          currentFloor: activeFloor ? {
            id: activeFloor._id,
            name: activeFloor.name,
            floorNumber: activeFloor.floorNumber || (activeFloor.name?.includes('2') ? 2 : 1),
          } : null,
        }),
      });

      const data = await response.json();
      if (!isCurrentScan()) return;
      setLastScanDuration(((Date.now() - scanStartTime) / 1000).toFixed(1));
      if (data.model) {
        setActiveAiEngine(data.model);
      }

      if (data.aiServiceOffline || (!response.ok && data.message)) {
        if (isOpen) {
          toast.error(data.message || 'AI Vision Service (port 8000) is offline or unreachable.', { id: 'ai-service-offline' });
        }
        return;
      }

      if (!response.ok || !data.success) throw new Error(data.message || 'Camera scan failed.');
      if (data.persisted === false && !data.isFloorMismatch && data.slots?.length) toast.error(data.message || 'Recognition completed, but results were not saved.');

      // Check 1: Camera Misalignment (looking at user face or wall)
      if (data.isCameraMisaligned) {
        let msg = data.warningMessage || 'Camera angle is misaligned or not facing the parking lot!';
        if (msg.includes('mặt người') || msg.includes('không gian phòng') || msg.includes('phòng thay vì')) {
          msg = 'Camera is facing user face or room environment instead of the parking lot! Please adjust camera angle.';
        } else if (msg.includes('bị lệch') || msg.includes('không hướng vào') || msg.includes('Không nhận diện')) {
          msg = 'Camera angle is misaligned or not facing the parking lot! Physical parking grid not detected.';
        }
        setCameraMisalignedWarning(msg);
        setFloorMismatch(null);
        setScanResults([]);
        playAlertSound(false);
        return;
      }
      setCameraMisalignedWarning(null);

      // Check 2: Floor Level Mismatch (camera looking at Floor 2 while Floor 1 is selected)
      if (data.isFloorMismatch) {
        setFloorMismatch({
          detectedFloorNumber: data.detectedFloorNumber,
          detectedFloorName: data.detectedFloorName,
          selectedFloorName: data.selectedFloorName || activeFloor?.name || 'Selected Floor',
          warningMessage: data.warningMessage || `Camera is pointing at ${data.detectedFloorName}, but ${data.selectedFloorName || 'another floor'} is selected!`,
        });
        setScanResults([]);
        playAlertSound(false);
        return;
      }
      setFloorMismatch(null);

      if (data.success && Array.isArray(data.slots)) {
        const currentFloorKey = activeFloor?._id || activeFloor?.name || 'default';
        const freshSlots = data.slots.map(row => ({ ...row, floorId: scanFloorId }));

        // Only update slot boundaries from scan when layout is NOT manually locked
        if (!isLayoutLocked) {
          if (Array.isArray(data.calibratedSlots) && data.calibratedSlots.length > 0) {
            setSlotRois(data.calibratedSlots);
            const storageKey = `valo_slot_roi_floor_v7_${currentFloorKey}`;
            localStorage.setItem(storageKey, JSON.stringify(data.calibratedSlots));
          }
          if (Array.isArray(data.corners) && data.corners.length === 4) {
            setBoardCorners(data.corners);
            const cStorageKey = `valo_board_corners_v7_${currentFloorKey}`;
            localStorage.setItem(cStorageKey, JSON.stringify(data.corners));
          }
        }

        // Temporal Stabilization for Auto-Scan (8s):
        // 1. Plate Lock: if a slot already had a confirmed plate and stays occupied with unreadable OCR, hold the locked plate up to 2 scans
        // 2. 2-Scan Debounce: suppress single-frame unreadable UNAUTHORIZED_PARKING glitches
        if (!isAutoScanCall) {
          stableSlotLockRef.current.clear();
          unauthPendingCountRef.current.clear();
        }

        // Shared monitoring publishes the server result to mobile. Client-only plate
        // smoothing is reserved for legacy mode so both devices see the same vehicle.
        const smoothedSlots = freshSlots.map((slotRes) => {
          if (!isMonitorDisabled) return slotRes;
          const sc = `${currentFloorKey}:${String(slotRes.slotCode || '').toUpperCase()}`;
          const prevLock = stableSlotLockRef.current.get(sc);
          const hasPlate = Boolean(slotRes.plate || slotRes.detectedPlate);

          if (isAutoScanCall && slotRes.occupied && !hasPlate && prevLock && prevLock.grace < 2) {
            stableSlotLockRef.current.set(sc, { ...prevLock, grace: prevLock.grace + 1 });
            return {
              ...prevLock.result,
              slotCode: slotRes.slotCode,
              polygon: slotRes.polygon || prevLock.result.polygon,
            };
          }

          // If a previously confirmed session/booking plate suddenly flips to a different UNREGISTERED misread on 1 noisy frame, hold the locked plate up to 2 scans
          const prevWasConfirmed = Boolean(
            prevLock &&
            ['OCCUPIED_VALID', 'WRONG_SLOT_VIOLATION'].includes(prevLock.result.violationType || prevLock.result.status)
          );
          const prevNorm = String(prevLock?.result?.plate || prevLock?.result?.detectedPlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
          const newNorm = String(slotRes.plate || slotRes.detectedPlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
          if (
            isAutoScanCall &&
            slotRes.occupied &&
            hasPlate &&
            prevWasConfirmed &&
            prevNorm &&
            newNorm !== prevNorm &&
            (slotRes.violationType || slotRes.status) === 'UNAUTHORIZED_PARKING' &&
            prevLock.grace < 2
          ) {
            stableSlotLockRef.current.set(sc, { ...prevLock, grace: prevLock.grace + 1 });
            return {
              ...prevLock.result,
              slotCode: slotRes.slotCode,
              polygon: slotRes.polygon || prevLock.result.polygon,
            };
          }

          if (slotRes.occupied && hasPlate && !slotRes.occupiedByOverlap) {
            stableSlotLockRef.current.set(sc, { result: slotRes, grace: 0 });
          } else if (!slotRes.occupied) {
            stableSlotLockRef.current.delete(sc);
          }

          return slotRes;
        });

        occupancyMemoryRef.current.clear();
        smoothedSlots.forEach((s) => {
          if (s.occupied && s.plate) {
            occupancyMemoryRef.current.set(s.slotCode?.toUpperCase(), {
              lastPlate: s.plate,
              lastStatus: s.status,
            });
          }
        });

        setScanResults(smoothedSlots);
        setFloorScanResultsMap(prev => ({ ...prev, [currentFloorKey]: smoothedSlots }));

        if (onSlotStatusUpdate) {
          onSlotStatusUpdate(smoothedSlots, currentFloorKey);
        }

        // Smart Audio & Background Toast/Popup Alert: notify Staff even when working on other tabs
        const activeViolations = smoothedSlots.filter((s) => {
          const vt = s.violationType || s.status;
          const isViol = ['WRONG_SLOT_VIOLATION', 'BOOKING_SLOT_CONFLICT', 'UNAUTHORIZED_PARKING', 'DOUBLE_PARKING_VIOLATION', 'OVERDUE_TRANSIT', 'OVERDUE_EXIT'].includes(vt);
          if (!isViol) {
            unauthPendingCountRef.current.delete(`${currentFloorKey}:${String(s.slotCode || '').toUpperCase()}`);
            return false;
          }
          // 2-Scan Debounce for unreadable UNAUTHORIZED_PARKING during Auto-Scan (8s)
          const hasPlate = Boolean(s.plate || s.detectedPlate || s.expectedPlate);
          if (isAutoScanCall && vt === 'UNAUTHORIZED_PARKING' && !hasPlate) {
            const scKey = `${currentFloorKey}:${String(s.slotCode || '').toUpperCase()}`;
            const hits = (unauthPendingCountRef.current.get(scKey) || 0) + 1;
            unauthPendingCountRef.current.set(scKey, hits);
            return hits >= 2;
          }
          unauthPendingCountRef.current.delete(`${currentFloorKey}:${String(s.slotCode || '').toUpperCase()}`);
          return true;
        });
        const vKey = activeViolations.map((v) => `${currentFloorKey}:${v.slotCode}:${v.plate || v.detectedPlate || v.expectedPlate || ''}:${v.violationType || v.status}`).sort().join('|');
        if (activeViolations.length > 0 && vKey !== lastAlertedViolationsRef.current) {
          lastAlertedViolationsRef.current = vKey;
          playAlertSound('violation');
          if (!isOpen) {
            if (onBackgroundViolation) {
              onBackgroundViolation({
                violations: activeViolations,
                floorId: activeFloor?._id || null,
                floorName: activeFloor?.name || 'Parking Floor',
                detectedAt: new Date().toISOString(),
              });
            }
            const first = activeViolations[0];
            const plateInfo = first.plate || first.detectedPlate || first.expectedPlate || '';
            toast.error(
              `Parking Alert (${activeViolations.length}): Slot ${first.slotCode}${plateInfo ? ` • ${formatLicensePlateDisplay(plateInfo)}` : ''}`,
              { id: 'bg-lot-alert', duration: 5000 }
            );
          }
        } else if (activeViolations.length === 0) {
          lastAlertedViolationsRef.current = '';
        }
      }
    } catch (err) {
      console.error('Scan error:', err);
    } finally {
      scanBusyRef.current = false;
      setIsScanning(false);
      setIsManualScanning(false);
      if (pendingManualScanRef.current) {
        const pending = pendingManualScanRef.current;
        pendingManualScanRef.current = null;
        setTimeout(() => {
          if (activeScanFloorRef.current === pending.floorId && scanGenerationRef.current === pending.generation) {
            captureAndScanSlotsRef.current?.(pending.customSlots, pending.forceDeep);
          }
        }, 50);
      }
    }
  }, [monitorSource, activeFloor, slotRois, aiMode, isLayoutLocked, onSlotStatusUpdate, onBackgroundViolation, playAlertSound, cameraRotation, isOpen]);

  useEffect(() => {
    remoteScanRef.current = command => {
      if (String(command.floorId) !== String(activeFloor?._id) || new Date(command.expiresAt) <= new Date()
        || scanBusyRef.current || !videoRef.current?.videoWidth || !slotRois.length || !monitorSource.ready) return false;
      void captureAndScanSlots(null, false, { monitorRequest: command });
      return true;
    };
    return () => { remoteScanRef.current = null; };
  }, [activeFloor, slotRois, monitorSource.ready, captureAndScanSlots]);

  useEffect(() => {
    captureAndScanSlotsRef.current = captureAndScanSlots;
  }, [captureAndScanSlots]);

  // Auto-switch floor when AI detects camera is pointing at another floor
  const handleAutoSwitchFloor = useCallback((targetFloorNumber, targetFloorName) => {
    if (!floors || floors.length === 0) return;
    const targetFloor = floors.find((f) => {
      if (f.floorNumber && Number(f.floorNumber) === Number(targetFloorNumber)) return true;
      if (f.name) {
        const nameLower = f.name.toLowerCase();
        if (targetFloorNumber && (nameLower.includes(`floor ${targetFloorNumber}`) || nameLower.includes(`tầng ${targetFloorNumber}`) || nameLower.endsWith(targetFloorNumber.toString()))) return true;
        if (targetFloorName && nameLower.includes(targetFloorName.toLowerCase())) return true;
      }
      return false;
    });

    if (targetFloor) {
      setSelectedFloorId(targetFloor._id);
      setActiveZoneFilter('ALL');
      setActiveStatusFilter('ALL');
      setFloorMismatch(null);
      setScanResults([]);
      toast.success(`Switched to ${targetFloor.name}. Re-scanning...`);
      setTimeout(() => {
        if (activeScanFloorRef.current === targetFloor._id) captureAndScanSlotsRef.current?.(null, aiMode === 'gemini');
      }, 450);
    } else {
      toast.error(`Target floor not found in facility.`);
    }
  }, [floors, aiMode]);

  // 1-Click Fast Reassign to resolve wrong-slot violations
  const handleQuickReassignSlot = useCallback(async (session, targetSlotCode, slotConflict = null) => {
    if (!session || !session._id || !targetSlotCode || reassigningSlot) return;
    if (slotConflict && ['BOOKED', 'HELD', 'VIP', 'SESSION_OVERLAP'].includes(slotConflict.type)) {
      const conflictNote = formatConflictSummary(slotConflict);
      const confirmed = window.confirm(
        `Warning: Slot ${targetSlotCode} currently has a reservation conflict (${conflictNote}).\n\nDo you still want to reassign ${session.licensePlate || 'this vehicle'} to ${targetSlotCode}?`
      );
      if (!confirmed) return;
    }
    setReassigningSlot(targetSlotCode);
    try {
      const token = localStorage.getItem('token') || localStorage.getItem('accessToken') || '';
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(`${API_BASE}/sessions/${session._id}/reassign-slot`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          newSlotCode: targetSlotCode,
          floorId: activeFloor?._id,
          reason: 'Staff 1-Click Fast AI Camera Reassign'
        })
      });
      const data = await res.json();
      if (data.success) {
        playAlertSound('success');
        setReassignSuccessMsg(`Reassigned vehicle ${session.licensePlate || ''} to slot ${targetSlotCode}!`);
        setTimeout(() => setReassignSuccessMsg(''), 4000);

        setScanResults((prev) => {
          const updated = prev.map((item) => {
            if (item.slotCode === targetSlotCode) {
              return {
                ...item,
                status: 'OCCUPIED_VALID',
                isViolation: false,
                violationType: null,
                violationMessage: null,
                occupied: true,
                plate: session.licensePlate,
                expectedSlot: targetSlotCode,
                session: {
                  ...session,
                  parkingSlot: targetSlotCode
                }
              };
            }
            return item;
          });
          const currentFloorKey = activeFloor?._id || activeFloor?.name || 'default';
          if (onSlotStatusUpdate) {
            onSlotStatusUpdate(updated, currentFloorKey);
          }
          return updated;
        });

        // Trigger scan to update overall state
        setTimeout(() => {
          captureAndScanSlots();
        }, 500);
      } else {
        alert(data.message || 'Failed to reassign parking slot');
      }
    } catch (err) {
      console.error('Quick reassign error:', err);
      alert('Connection error while reassigning parking slot');
    } finally {
      setReassigningSlot(null);
    }
  }, [activeFloor, captureAndScanSlots, onSlotStatusUpdate, playAlertSound, reassigningSlot]);

  // Expose slot snapshot capture for external Staff Confirm Parked / Still Parked actions
  const captureSingleSlotEvidence = useCallback((targetSlotCode) => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    try {
      const MAX_W = 1280;
      const MAX_H = 720;
      const swapDims = cameraRotation === 90 || cameraRotation === 270;
      const srcW = swapDims ? video.videoHeight : video.videoWidth;
      const srcH = swapDims ? video.videoWidth : video.videoHeight;
      const scale = Math.min(1, MAX_W / srcW, MAX_H / srcH);
      const outW = Math.round(video.videoWidth * scale);
      const outH = Math.round(video.videoHeight * scale);
      const offscreen = document.createElement('canvas');
      renderOrientedCanvas(
        offscreen,
        video,
        { sx: 0, sy: 0, sw: video.videoWidth, sh: video.videoHeight },
        outW,
        outH,
        cameraRotation
      );
      const codeUpper = String(targetSlotCode || '').trim().toUpperCase();
      const matchedRoi = (slotRois || []).find((s) => String(s.slotCode || '').trim().toUpperCase() === codeUpper);
      if (matchedRoi?.polygon && matchedRoi.polygon.length >= 3) {
        const xs = matchedRoi.polygon.map((p) => p[0]);
        const ys = matchedRoi.polygon.map((p) => p[1]);
        let minX = Math.min(...xs);
        let maxX = Math.max(...xs);
        let minY = Math.min(...ys);
        let maxY = Math.max(...ys);
        const padX = (maxX - minX) * 0.20;
        const padY = (maxY - minY) * 0.20;
        minX = Math.max(0, minX - padX);
        maxX = Math.min(1, maxX + padX);
        minY = Math.max(0, minY - padY);
        maxY = Math.min(1, maxY + padY);
        const sx = minX * offscreen.width;
        const sy = minY * offscreen.height;
        const sW = (maxX - minX) * offscreen.width;
        const sH = (maxY - minY) * offscreen.height;
        if (sW > 10 && sH > 10) {
          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = 280;
          cropCanvas.height = Math.round(280 * (sH / sW)) || 180;
          const ctx = cropCanvas.getContext('2d');
          ctx.drawImage(offscreen, sx, sy, sW, sH, 0, 0, cropCanvas.width, cropCanvas.height);
          return cropCanvas.toDataURL('image/jpeg', 0.80);
        }
      }
      return offscreen.toDataURL('image/jpeg', 0.72);
    } catch {
      return null;
    }
  }, [cameraRotation, slotRois]);

  useEffect(() => {
    if (captureSnapshotRef) {
      captureSnapshotRef.current = captureSingleSlotEvidence;
    }
    return () => {
      if (captureSnapshotRef) captureSnapshotRef.current = null;
    };
  }, [captureSnapshotRef, captureSingleSlotEvidence]);

  // Wait after each completed scan without restarting when parent polling renders.
  useEffect(() => {
    if (!((isOpen || keepAliveInBackground) && autoScanEnabled && mode === 'monitor' && !remoteViewMode && !autoScanPausedForWrongCam)) return;
    let cancelled = false;
    let timer;
    const scheduleNext = (delayMs) => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        const videoReady = Boolean(videoRef.current && videoRef.current.videoWidth > 0);
        if (!videoReady || !monitorSourceReadyRef.current) {
          scheduleNext(600);
          return;
        }
        const scanT0 = Date.now();
        try {
          await captureAndScanSlotsRef.current?.(null, false, { isAutoScanCall: true });
        } finally {
          if (!cancelled) {
            const elapsed = Date.now() - scanT0;
            scheduleNext(Math.max(3000, 8000 - elapsed));
          }
        }
      }, delayMs);
    };

    scheduleNext(1000);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [autoScanEnabled, mode, isOpen, keepAliveInBackground, remoteViewMode, autoScanPausedForWrongCam]);

  const remoteDbScanResults = useMemo(() => {
    if (!remoteViewMode || !activeFloor?._id) return [];
    const floorIdStr = String(activeFloor._id);
    const byCode = new Map();
    (dbSlots || []).forEach((s) => {
      const sFloor = String(s.floorID?._id || s.floorID || '');
      if (sFloor !== floorIdStr || !s.slotNumber) return;
      const obs = s.aiObservation || {};
      const vType = obs.violationType || null;
      const isCalmTransit = ['CHECKED_IN_PENDING_PARK', 'EXITING_TO_GATE', 'MISPLACED_HELD'].includes(vType);
      const isOverdue = vType === 'OVERDUE_TRANSIT' || vType === 'OVERDUE_EXIT';
      const status = isCalmTransit
        ? vType
        : (obs.isViolation || isOverdue)
          ? (vType || 'WRONG_SLOT_VIOLATION')
          : obs.occupied
            ? 'OCCUPIED_VALID'
            : 'AVAILABLE';
      byCode.set(String(s.slotNumber).trim().toUpperCase(), {
        slotCode: s.slotNumber,
        occupied: Boolean(obs.occupied),
        plate: obs.detectedPlate || null,
        detectedPlate: obs.detectedPlate || null,
        isViolation: Boolean((obs.isViolation || isOverdue) && !isCalmTransit),
        violationType: vType,
        status,
        expectedSlot: obs.expectedSlot || null,
        expectedPlate: obs.expectedPlate || null,
        violationMessage: obs.violationMessage || null,
        evidenceSnapshot: obs.evidenceSnapshot || null,
        lastScannedAt: obs.lastScannedAt || null,
      });
    });
    return slotRois.map((roi) => {
      const codeUpper = String(roi.slotCode || '').trim().toUpperCase();
      return byCode.get(codeUpper) || {
        slotCode: roi.slotCode,
        occupied: false,
        plate: null,
        detectedPlate: null,
        isViolation: false,
        violationType: null,
        status: 'AVAILABLE',
      };
    });
  }, [remoteViewMode, activeFloor?._id, dbSlots, slotRois]);

  const effectiveScanResults = remoteViewMode ? remoteDbScanResults : scanResults;

  const hasScanned = remoteViewMode
    ? Boolean(
        remoteFeed.image ||
        remoteFeed.lastScanAt ||
        remoteDbScanResults.some((r) => r.lastScannedAt || r.occupied || r.isViolation)
      )
    : Boolean(scanResults && scanResults.length > 0);

  // Live non-physical fallback states from DB/Bookings/Holds for empty slots on the active floor
  const nonPhysicalFloorStateMap = useMemo(() => {
    const map = new Map();
    const floorIdStr = String(activeFloor?._id || selectedFloorId || '');
    if (!floorIdStr) return map;

    const nowMs = Date.now();
    const windowEndMs = nowMs + 60 * 1000;

    const dbByCode = new Map();
    (dbSlots || []).forEach((s) => {
      const sFloor = String(s.floorID?._id || s.floorID || '');
      if (sFloor === floorIdStr && s.slotNumber) {
        dbByCode.set(String(s.slotNumber).trim().toUpperCase(), s);
      }
    });

    const holdByCode = new Map();
    (activeHolds || []).forEach((h) => {
      const hFloor = String(h.floorId?._id || h.floorId || '');
      if (hFloor !== floorIdStr || !h.slotCode) return;
      if (h.expiresAt && new Date(h.expiresAt).getTime() <= nowMs) return;
      if (h.startTime && new Date(h.startTime).getTime() > windowEndMs) return;
      if (h.endTime && new Date(h.endTime).getTime() <= nowMs) return;
      holdByCode.set(String(h.slotCode).trim().toUpperCase(), h);
    });

    const bookingByCode = new Map();
    (activeBookings || []).forEach((b) => {
      const bFloor = String(b.floorId?._id || b.floorId || '');
      if (bFloor !== floorIdStr || !b.parkingSlot) return;
      bookingByCode.set(String(b.parkingSlot).trim().toUpperCase(), b);
    });

    slotRois.forEach((slot) => {
      const code = String(slot.slotCode || '').trim().toUpperCase();
      if (!code) return;
      const dbSlot = dbByCode.get(code);
      const hold = holdByCode.get(code);
      const booking = bookingByCode.get(code);

      if (hold) {
        map.set(code, {
          slotCode: slot.slotCode,
          status: 'HELD',
          occupied: false,
          isViolation: false,
          expectedSlot: slot.slotCode,
          expectedPlate: hold.licensePlate || null,
          holdInfo: hold,
        });
      } else if (booking || (dbSlot?.status === 'booked' && dbSlot?.status !== 'maintenance')) {
        map.set(code, {
          slotCode: slot.slotCode,
          status: 'BOOKED',
          occupied: false,
          isViolation: false,
          expectedSlot: slot.slotCode,
          expectedPlate: booking?.licensePlate || null,
          bookingInfo: booking || null,
        });
      }
    });

    return map;
  }, [activeFloor?._id, selectedFloorId, dbSlots, activeHolds, activeBookings, slotRois]);

  // Resolve Slot Status and Derived Values BEFORE drawOverlay (Fixing Hook Hoisting)
  const resolveSlotStatus = useCallback((slotCode) => {
    const codeUpper = String(slotCode || '').trim().toUpperCase();
    const fallbackState = nonPhysicalFloorStateMap.get(codeUpper) || null;
    if (!effectiveScanResults || effectiveScanResults.length === 0) {
      return fallbackState;
    }
    const found = effectiveScanResults.find((r) => String(r.slotCode || '').trim().toUpperCase() === codeUpper) || null;
    if (!found) return fallbackState;
    if (found.status === 'AVAILABLE' && fallbackState) {
      return { ...found, ...fallbackState };
    }
    return found;
  }, [effectiveScanResults, nonPhysicalFloorStateMap]);

  const allResolvedSlots = useMemo(() => {
    if (!hasScanned) return [];
    return slotRois.map((slot) => {
      const res = resolveSlotStatus(slot.slotCode);
      return res || { slotCode: slot.slotCode, status: 'AVAILABLE', occupied: false };
    });
  }, [slotRois, resolveSlotStatus, hasScanned]);

  const totalSlots = slotRois.length;

  const violations = useMemo(() => {
    if (!hasScanned) return [];
    const list = allResolvedSlots.filter((r) => surveillanceSlotState(r).isViolation);
    const seenKeys = new Set();
    return list.filter((v) => {
      const p = (v.plate || v.detectedPlate || v.expectedPlate || v.session?.licensePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
      const vKind = v.violationType || v.status || 'ALERT';
      const dedupKey = p ? `${p}_${vKind}` : v.slotCode;
      if (dedupKey) {
        if (seenKeys.has(dedupKey)) return false;
        seenKeys.add(dedupKey);
      }
      return true;
    });
  }, [allResolvedSlots, hasScanned]);

  const wrongSlotCount = useMemo(() => violations.filter((v) => v.status === 'WRONG_SLOT_VIOLATION' || v.violationType === 'WRONG_SLOT_VIOLATION').length, [violations]);
  const unauthCount = useMemo(() => violations.filter((v) => v.status === 'UNAUTHORIZED_PARKING' || v.violationType === 'UNAUTHORIZED_PARKING').length, [violations]);
  const pendingCount = useMemo(() => hasScanned ? allResolvedSlots.filter((v) => ['CHECKED_IN_PENDING_PARK', 'OVERDUE_TRANSIT', 'MISPLACED_HELD'].includes(v.status) || ['CHECKED_IN_PENDING_PARK', 'OVERDUE_TRANSIT', 'MISPLACED_HELD'].includes(v.violationType)).length : 0, [allResolvedSlots, hasScanned]);
  const exitingCount = useMemo(() => hasScanned ? allResolvedSlots.filter((v) => ['EXITING_TO_GATE', 'OVERDUE_EXIT'].includes(v.status) || ['EXITING_TO_GATE', 'OVERDUE_EXIT'].includes(v.violationType)).length : 0, [allResolvedSlots, hasScanned]);
  const validCount = useMemo(() => hasScanned ? allResolvedSlots.filter((s) => surveillanceSlotState(s).isValidParked).length : 0, [allResolvedSlots, hasScanned]);
  const availableCount = useMemo(() => hasScanned ? allResolvedSlots.filter((s) => surveillanceSlotState(s).isTrulyAvailable).length : 0, [allResolvedSlots, hasScanned]);

  // Smart sorted & filtered slot list: Pinned alerts on top, followed by transit/parked, booked/held, then available
  const sortedAndFilteredSlots = useMemo(() => {
    return slotRois
      .filter((s) => {
        if (activeZoneFilter !== 'ALL' && !s.slotCode.startsWith(activeZoneFilter)) {
          return false;
        }
        const st = surveillanceSlotState(resolveSlotStatus(s.slotCode));
        if (activeStatusFilter === 'ALERTS') return st.isViolation;
        if (activeStatusFilter === 'VALID') return st.isValidParked;
        if (activeStatusFilter === 'EMPTY') return st.isTrulyAvailable;
        return true;
      })
      .sort((a, b) => {
        const stA = surveillanceSlotState(resolveSlotStatus(a.slotCode));
        const stB = surveillanceSlotState(resolveSlotStatus(b.slotCode));

        if (stA.isViolation !== stB.isViolation) return stA.isViolation ? -1 : 1;
        if (stA.isTransit !== stB.isTransit) return stA.isTransit ? -1 : 1;
        if (stA.isOccupied !== stB.isOccupied) return stA.isOccupied ? -1 : 1;
        if (stA.isReservedEmpty !== stB.isReservedEmpty) return stA.isReservedEmpty ? -1 : 1;

        return a.slotCode.localeCompare(b.slotCode, undefined, { numeric: true });
      });
  }, [slotRois, activeZoneFilter, activeStatusFilter, resolveSlotStatus]);

  // Precise Video Render Rect to eliminate letterboxing distortions (supports both local video and remote Staff snapshot)
  const getVideoRenderRect = useCallback(() => {
    const container = containerRef.current;
    if (!container) return { x: 0, y: 0, width: 1, height: 1 };
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    let vw = 0;
    let vh = 0;
    if (remoteViewMode) {
      const img = remoteImgRef.current;
      if (img && img.naturalWidth && img.naturalHeight) {
        vw = img.naturalWidth;
        vh = img.naturalHeight;
      }
    } else {
      const video = videoRef.current;
      if (video && video.videoWidth && video.videoHeight) {
        const swapDims = cameraRotation === 90 || cameraRotation === 270;
        vw = swapDims ? video.videoHeight : video.videoWidth;
        vh = swapDims ? video.videoWidth : video.videoHeight;
      }
    }
    if (!vw || !vh) {
      return { x: 0, y: 0, width: cw || 1, height: ch || 1 };
    }
    const videoRatio = vw / vh;
    const containerRatio = cw / ch;

    let renderW, renderH, offsetX, offsetY;
    if (containerRatio > videoRatio) {
      renderH = ch;
      renderW = ch * videoRatio;
      offsetX = (cw - renderW) / 2;
      offsetY = 0;
    } else {
      renderW = cw;
      renderH = cw / videoRatio;
      offsetX = 0;
      offsetY = (ch - renderH) / 2;
    }
    return { x: offsetX, y: offsetY, width: renderW, height: renderH };
  }, [cameraRotation, remoteViewMode]);

  const videoStyle = useMemo(() => {
    const vr = getVideoRenderRect();
    if (!cameraRotation) {
      return {
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        objectFit: 'contain',
      };
    }
    if (cameraRotation === 180) {
      return {
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        objectFit: 'contain',
        transform: 'rotate(180deg)',
      };
    }
    return {
      position: 'absolute',
      left: `${vr.x + (vr.width - vr.height) / 2}px`,
      top: `${vr.y + (vr.height - vr.width) / 2}px`,
      width: `${vr.height}px`,
      height: `${vr.width}px`,
      objectFit: 'contain',
      transform: `rotate(${cameraRotation}deg)`,
    };
  }, [cameraRotation, getVideoRenderRect]);

  const toScreenCoords = useCallback((nx, ny) => {
    const vr = getVideoRenderRect();
    return [vr.x + nx * vr.width, vr.y + ny * vr.height];
  }, [getVideoRenderRect]);

  const toNormCoords = useCallback((clientX, clientY) => {
    const container = containerRef.current;
    if (!container) return [0, 0];
    const rect = container.getBoundingClientRect();
    const vr = getVideoRenderRect();
    const mx = Math.max(0, Math.min(1, (clientX - rect.left - vr.x) / vr.width));
    const my = Math.max(0, Math.min(1, (clientY - rect.top - vr.y) / vr.height));
    return [Number(mx.toFixed(4)), Number(my.toFixed(4))];
  }, [getVideoRenderRect]);

  // Draw overlays on Canvas (avoid reallocating GPU backing store when dimensions match)
  const drawOverlay = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, width, height);

    // If camera is misaligned and pointing away from parking diorama, don't draw slot polygons
    if (cameraMisalignedWarning && mode !== 'calibrate') {
      return;
    }

    // 1. In Calibrate mode: Draw 4 Board Corner Pins & Outer Quad
    if (mode === 'calibrate') {
      const cornerPts = boardCorners.map(([nx, ny]) => toScreenCoords(nx, ny));

      // Draw outer quad boundary
      ctx.beginPath();
      ctx.setLineDash([6, 6]);
      ctx.moveTo(cornerPts[0][0], cornerPts[0][1]);
      ctx.lineTo(cornerPts[1][0], cornerPts[1][1]);
      ctx.lineTo(cornerPts[2][0], cornerPts[2][1]);
      ctx.lineTo(cornerPts[3][0], cornerPts[3][1]);
      ctx.closePath();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.fillStyle = 'rgba(245, 158, 11, 0.04)';
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw 4 interactive corner pin handles
      const cornerLabels = ['TL (Top-Left)', 'TR (Top-Right)', 'BR (Bottom-Right)', 'BL (Bottom-Left)'];
      cornerPts.forEach(([cx, cy], cIdx) => {
        ctx.beginPath();
        ctx.arc(cx, cy, 9, 0, Math.PI * 2);
        ctx.fillStyle = activeCornerIndex === cIdx ? '#ef4444' : '#f59e0b';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        // Corner Label
        ctx.font = 'bold 10px Inter, sans-serif';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
        ctx.fillRect(cx - 35, cy - 26, 70, 16);
        ctx.fillStyle = '#fef08a';
        ctx.textAlign = 'center';
        ctx.fillText(cornerLabels[cIdx], cx, cy - 14);
        ctx.textAlign = 'left';
      });
    }

    // 2. Draw Slot Polygons
    slotRois.forEach((slot, sIdx) => {
      const result = resolveSlotStatus(slot.slotCode);
      const activePoly = slot.polygon;
      if (!activePoly || activePoly.length < 3) return;
      const pts = activePoly.map(([nx, ny]) => toScreenCoords(nx, ny));
      if (pts.length < 3) return;

      const stDraw = surveillanceSlotState(result);
      const isDoubleParking = stDraw.isDoubleParking;
      const isWrongSlot = stDraw.isWrongSlot;
      const isUnauthorized = stDraw.isUnauthorized;
      const isOverdueTransit = stDraw.isOverdueTransit;
      const isOverdueExit = stDraw.isOverdueExit;
      const isMisplacedHeld = stDraw.isMisplacedHeld;
      const isPendingPark = stDraw.isPendingPark;
      const isExiting = stDraw.isExiting;
      const isTransit = stDraw.isTransit;
      const isHeldSlot = stDraw.isHeldSlot;
      const isBookedSlot = stDraw.isBookedSlot;
      const isReservedEmpty = stDraw.isReservedEmpty;
      const isOccupied = stDraw.isOccupied;
      const isSelected = sIdx === selectedSlotIndex;

      // Giữ khung bám sát vạch sơn thực tế (hệ số 1.01), tránh phình sang ô bên cạnh khi nhìn góc nghiêng
      let drawPts = pts;
      if (isOccupied && mode !== 'calibrate') {
        const cx = pts.reduce((sum, p) => sum + p[0], 0) / pts.length;
        const cy = pts.reduce((sum, p) => sum + p[1], 0) / pts.length;
        drawPts = pts.map(([px, py]) => [
          cx + (px - cx) * 1.01,
          cy + (py - cy) * 1.01,
        ]);
      }

      ctx.beginPath();
      ctx.moveTo(drawPts[0][0], drawPts[0][1]);
      for (let i = 1; i < drawPts.length; i++) {
        ctx.lineTo(drawPts[i][0], drawPts[i][1]);
      }
      ctx.closePath();

      if (mode === 'calibrate') {
        ctx.strokeStyle = isSelected ? '#fbbf24' : 'rgba(255, 255, 255, 0.4)';
        ctx.lineWidth = isSelected ? 2.5 : 1.2;
        ctx.fillStyle = isSelected ? 'rgba(251, 191, 36, 0.18)' : 'rgba(255, 255, 255, 0.05)';
        ctx.fill();
        ctx.stroke();

        if (isSelected) {
          pts.forEach(([hx, hy], hIdx) => {
            ctx.beginPath();
            ctx.arc(hx, hy, 6, 0, Math.PI * 2);
            ctx.fillStyle = activeHandleIndex === hIdx ? '#ef4444' : '#fbbf24';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#000';
            ctx.stroke();
          });
        }
      } else {
        // Chế độ Live Monitor: Hiển thị với phong cách Neon Cyber sắc nét
        if (isDoubleParking) {
          ctx.strokeStyle = '#f97316';
          ctx.lineWidth = 3.5;
          ctx.fillStyle = 'rgba(249, 115, 22, 0.28)';
          ctx.fill();
          ctx.stroke();
        } else if (isWrongSlot) {
          ctx.strokeStyle = '#f43f5e';
          ctx.lineWidth = 3.5;
          ctx.fillStyle = 'rgba(244, 63, 94, 0.28)';
          ctx.fill();
          ctx.stroke();
        } else if (isUnauthorized) {
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 3.0;
          ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
          ctx.fill();
          ctx.stroke();
        } else if (isOverdueTransit || isOverdueExit) {
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 3.0;
          ctx.setLineDash([6, 4]);
          ctx.fillStyle = 'rgba(245, 158, 11, 0.24)';
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (isMisplacedHeld) {
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 2.0;
          ctx.setLineDash([4, 4]);
          ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (isPendingPark) {
          ctx.strokeStyle = '#a855f7';
          ctx.lineWidth = 3.0;
          ctx.setLineDash([6, 4]);
          ctx.fillStyle = 'rgba(168, 85, 247, 0.22)';
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (isExiting) {
          ctx.strokeStyle = '#06b6d4';
          ctx.lineWidth = 3.0;
          ctx.setLineDash([6, 4]);
          ctx.fillStyle = 'rgba(6, 182, 212, 0.22)';
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (isOccupied) {
          ctx.strokeStyle = '#10b981';
          ctx.lineWidth = 2.5;
          ctx.fillStyle = 'rgba(16, 185, 129, 0.20)';
          ctx.fill();
          ctx.stroke();
        } else if (isHeldSlot) {
          ctx.strokeStyle = '#f97316';
          ctx.lineWidth = 2.0;
          ctx.setLineDash([6, 4]);
          ctx.fillStyle = 'rgba(249, 115, 22, 0.14)';
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (isBookedSlot) {
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 2.0;
          ctx.setLineDash([6, 4]);
          ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (showGridOverlay) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
          ctx.lineWidth = 1;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.02)';
          ctx.fill();
          ctx.stroke();
        } else {
          // Ô trống và không bật hiện lưới -> Không vẽ gì để giữ màn hình camera sạch sẽ 100%
          return;
        }
      }

      // Vẽ HUD Brackets ngắm bắn theo đúng 4 cạnh phối cảnh nếu người dùng click chọn ô
      if (isSelected && mode === 'monitor' && selectedSlotIndex >= 0 && drawPts.length === 4) {
        const cxS = drawPts.reduce((sum, p) => sum + p[0], 0) / 4;
        const cyS = drawPts.reduce((sum, p) => sum + p[1], 0) / 4;
        const padPts = drawPts.map(([px, py]) => {
          const dx = px - cxS;
          const dy = py - cyS;
          const len = Math.hypot(dx, dy) || 1;
          return [px + (dx / len) * 5, py + (dy / len) * 5];
        });
        const bLen = 12;

        ctx.save();
        ctx.strokeStyle = isDoubleParking ? '#f97316' : isWrongSlot ? '#f43f5e' : (isUnauthorized || isOverdueTransit || isOverdueExit || isBookedSlot) ? '#f59e0b' : isHeldSlot ? '#f97316' : isMisplacedHeld ? '#94a3b8' : isPendingPark ? '#c084fc' : isExiting ? '#22d3ee' : isOccupied ? '#10b981' : '#38bdf8';
        ctx.lineWidth = 2.5;

        for (let ci = 0; ci < 4; ci++) {
          const curr = padPts[ci];
          const prev = padPts[(ci + 3) % 4];
          const next = padPts[(ci + 1) % 4];
          const prevLen = Math.hypot(prev[0] - curr[0], prev[1] - curr[1]) || 1;
          const nextLen = Math.hypot(next[0] - curr[0], next[1] - curr[1]) || 1;
          const arm1 = Math.min(bLen, prevLen * 0.35);
          const arm2 = Math.min(bLen, nextLen * 0.35);

          ctx.beginPath();
          ctx.moveTo(curr[0] + ((prev[0] - curr[0]) / prevLen) * arm1, curr[1] + ((prev[1] - curr[1]) / prevLen) * arm1);
          ctx.lineTo(curr[0], curr[1]);
          ctx.lineTo(curr[0] + ((next[0] - curr[0]) / nextLen) * arm2, curr[1] + ((next[1] - curr[1]) / nextLen) * arm2);
          ctx.stroke();
        }

        ctx.restore();
      }

      // High-tech Centered Cyber Slot Badge (Clamped to avoid overlap)
      ctx.save();
      ctx.font = 'bold 9.5px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
      const plateText = result?.plate || result?.detectedPlate;
      const pendingPlate = result?.expectedPlate || result?.session?.licensePlate;
      const slotText = isDoubleParking
        ? `⛔ ${slot.slotCode}${plateText ? ` • ${formatLicensePlateDisplay(plateText)}` : ' • 2 SLOTS'}`
        : isWrongSlot
          ? `🚨 ${slot.slotCode}${plateText ? ` • ${formatLicensePlateDisplay(plateText)}` : ''}`
          : isUnauthorized
            ? `⚠️ ${slot.slotCode}${plateText ? ` • ${formatLicensePlateDisplay(plateText)}` : ''}`
            : (isOverdueTransit || isOverdueExit)
              ? `⏰ ${slot.slotCode}${pendingPlate ? ` • ${formatLicensePlateDisplay(pendingPlate)}` : ''}`
              : isMisplacedHeld
                ? `📍 ${slot.slotCode}${pendingPlate ? ` • ${formatLicensePlateDisplay(pendingPlate)}` : ''}`
                : isPendingPark
                  ? `⏳ ${slot.slotCode}${pendingPlate ? ` • ${formatLicensePlateDisplay(pendingPlate)}` : ''}`
                  : isExiting
                    ? `↗ ${slot.slotCode}${pendingPlate ? ` • ${formatLicensePlateDisplay(pendingPlate)}` : ''}`
                    : isOccupied
                      ? `✅ ${slot.slotCode}${plateText ? ` • ${formatLicensePlateDisplay(plateText)}` : ''}`
                      : isHeldSlot
                        ? `⏳ ${slot.slotCode}${pendingPlate ? ` • ${formatLicensePlateDisplay(pendingPlate)}` : ' • HELD'}`
                        : isBookedSlot
                          ? `📅 ${slot.slotCode}${pendingPlate ? ` • ${formatLicensePlateDisplay(pendingPlate)}` : ' • BOOKED'}`
                          : slot.slotCode;

      const textMetrics = ctx.measureText(slotText);
      const pillW = textMetrics.width + 10;
      const pillH = 16;
      const topCenterX = (pts[0][0] + pts[1][0]) / 2;
      const topCenterY = (pts[0][1] + pts[1][1]) / 2;

      // Center horizontally on top edge of slot polygon and clamp within canvas bounds
      let pillX = topCenterX - pillW / 2;
      const canvasW = canvasRef.current?.width || 800;
      pillX = Math.max(4, Math.min(canvasW - pillW - 4, pillX));
      const pillY = Math.max(4, topCenterY - pillH - 3);

      // Pill backdrop (no shadowBlur to keep Canvas 2D rendering lag-free)
      ctx.fillStyle = isDoubleParking
        ? 'rgba(234, 88, 12, 0.95)'
        : isWrongSlot
          ? 'rgba(225, 29, 72, 0.95)'
          : (isUnauthorized || isOverdueTransit || isOverdueExit)
            ? 'rgba(217, 119, 6, 0.95)'
            : isMisplacedHeld
              ? 'rgba(71, 85, 105, 0.95)'
              : isPendingPark
                ? 'rgba(124, 58, 237, 0.95)'
                : isExiting
                  ? 'rgba(8, 145, 178, 0.95)'
                  : isOccupied
                    ? 'rgba(5, 150, 105, 0.95)'
                    : isHeldSlot
                      ? 'rgba(194, 65, 12, 0.92)'
                      : isBookedSlot
                        ? 'rgba(180, 83, 9, 0.92)'
                        : 'rgba(15, 23, 42, 0.88)';
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 4);
      ctx.fill();

      // Pill border
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = isDoubleParking
        ? 'rgba(255, 255, 255, 0.5)'
        : isWrongSlot
          ? 'rgba(255, 255, 255, 0.45)'
          : (isUnauthorized || isReservedEmpty)
            ? 'rgba(255, 255, 255, 0.4)'
            : isTransit
              ? 'rgba(255, 255, 255, 0.45)'
              : isOccupied
                ? 'rgba(255, 255, 255, 0.35)'
                : 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // White centered crisp text
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(slotText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
      ctx.restore();
    });
  }, [mode, boardCorners, toScreenCoords, slotRois, resolveSlotStatus, selectedSlotIndex, activeCornerIndex, activeHandleIndex, showGridOverlay, cameraMisalignedWarning]);

  // Event-driven canvas overlay draw + ResizeObserver (replaces heavy 60fps continuous loop)
  useEffect(() => {
    if (!isOpen) return undefined;
    drawOverlay();

    const container = containerRef.current;
    const ro = typeof ResizeObserver !== 'undefined' && container
      ? new ResizeObserver(() => {
        drawOverlay();
      })
      : null;
    if (ro && container) ro.observe(container);

    const isDragging = mode === 'calibrate' && (activeCornerIndex !== null || activeHandleIndex !== null);
    let animId = null;
    if (isDragging) {
      const renderDrag = () => {
        drawOverlay();
        animId = requestAnimationFrame(renderDrag);
      };
      animId = requestAnimationFrame(renderDrag);
    }

    return () => {
      if (ro) ro.disconnect();
      if (animId) cancelAnimationFrame(animId);
    };
  }, [isOpen, mode, activeCornerIndex, activeHandleIndex, drawOverlay, remoteViewMode, remoteFeed.image]);

  // Interactive Dragging on Calibrate & Selecting Slots
  const handleMouseDown = (e) => {
    const [mx, my] = toNormCoords(e.clientX, e.clientY);

    if (mode === 'calibrate') {
      // 1. Check if clicking on one of the 4 outer corner pins
      for (let cIdx = 0; cIdx < boardCorners.length; cIdx++) {
        const [cx, cy] = boardCorners[cIdx];
        const dist = Math.hypot(cx - mx, cy - my);
        if (dist < 0.055) {
          setActiveCornerIndex(cIdx);
          return;
        }
      }

      // 2. Check if clicking on individual slot handles
      const currentSlot = slotRois[selectedSlotIndex];
      if (currentSlot) {
        for (let i = 0; i < currentSlot.polygon.length; i++) {
          const [px, py] = currentSlot.polygon[i];
          const dist = Math.hypot(px - mx, py - my);
          if (dist < 0.04) {
            setActiveHandleIndex(i);
            return;
          }
        }
      }
    }

    // 3. Check if clicking inside a slot to select it (works in both monitor & calibrate modes)
    for (let sIdx = 0; sIdx < slotRois.length; sIdx++) {
      const slot = slotRois[sIdx];
      let inside = false;
      const poly = slot.polygon;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        const intersect = yi > my !== yj > my && mx < ((xj - xi) * (my - yi)) / (yj - yi) + xi;
        if (intersect) inside = !inside;
      }
      if (inside) {
        setSelectedSlotIndex((prev) => (mode === 'monitor' && prev === sIdx ? -1 : sIdx));
        return;
      }
    }
    setSelectedSlotIndex(-1);
  };

  const handleMouseMove = (e) => {
    if (mode !== 'calibrate') return;
    const [mx, my] = toNormCoords(e.clientX, e.clientY);

    // 1. Dragging outer corner pin
    if (activeCornerIndex !== null) {
      const newCorners = [...boardCorners];
      newCorners[activeCornerIndex] = [mx, my];
      setBoardCorners(newCorners);
      const updatedSlots = generateSlotsFromCorners(newCorners, activeFloor, slotScale);
      if (updatedSlots.length > 0) {
        setSlotRois(updatedSlots);
      }
      return;
    }

    // 2. Dragging individual slot vertex handle
    if (activeHandleIndex !== null && selectedSlotIndex !== null) {
      setSlotRois((prev) => {
        const next = [...prev];
        const slot = { ...next[selectedSlotIndex] };
        const poly = slot.polygon.map((pt) => [...pt]);
        poly[activeHandleIndex] = [mx, my];
        slot.polygon = poly;
        next[selectedSlotIndex] = slot;
        return next;
      });
    }
  };

  const handleMouseUp = () => {
    setActiveCornerIndex(null);
    setActiveHandleIndex(null);
  };

  if (!isOpen && !(keepAliveInBackground && autoScanEnabled)) return null;

  return createPortal(
    <div
      ref={modalRootRef}
      style={isOpen ? { zIndex: 9999 } : undefined}
      className={
        isOpen
          ? 'fixed inset-0 flex items-center justify-center bg-black/90 p-3 sm:p-6'
          : 'fixed -left-[9999px] top-0 w-[640px] h-[360px] opacity-0 pointer-events-none overflow-hidden'
      }
      aria-hidden={!isOpen}
    >
      <div className="w-full max-w-7xl h-[92vh] bg-[#0c0f14] border border-white/10 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-gray-100 font-sans">

        {/* Top Navigation Bar */}
        <div className="flex items-center justify-between px-6 py-3.5 bg-[#12161f] border-b border-white/10 select-none">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-amber-400/10 text-amber-400 border border-amber-400/20 shadow-sm">
              <Camera size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black tracking-wide text-white uppercase font-mono">Floor-Level AI Surveillance</h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-400/15 text-amber-300 border border-amber-400/30 font-mono">
                  {activeFloor?.name || 'Floor'} • {totalSlots} SLOTS
                </span>
                {violations.length > 0 && hasScanned && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 animate-pulse flex items-center gap-1 font-mono">
                    <ShieldAlert size={11} />
                    <span>{violations.length} ALERTS</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-400 mt-0.5">Autonomous Computer Vision • Automatic License Plate Recognition & Real-Time Slot Telemetry</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Compact Audio Toggle */}
            <button
              type="button"
              onClick={toggleSound}
              className={`p-2 rounded-xl border transition flex items-center justify-center shadow-sm ${isSoundEnabled
                ? 'bg-amber-400/15 border-amber-400/40 text-amber-300 hover:bg-amber-400/25'
                : 'bg-white/5 border-white/10 text-gray-400 hover:text-white'
                }`}
              title={isSoundEnabled ? 'Audio Alerts ON (Click to mute)' : 'Audio Alerts OFF (Click to enable)'}
              aria-label="Toggle audio alerts"
            >
              {isSoundEnabled ? <Volume2 size={16} className="text-amber-400" /> : <VolumeX size={16} />}
            </button>

            {/* Mode Switcher */}
            <div className="flex items-center bg-black/40 p-1 rounded-xl border border-white/10">
              <button
                type="button"
                onClick={() => setMode('monitor')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition flex items-center gap-1.5 ${mode === 'monitor' ? 'bg-amber-400 text-black shadow-md' : 'text-gray-400 hover:text-white'
                  }`}
              >
                <Sparkles size={13} />
                <span>Live Monitor</span>
              </button>
              {!remoteViewMode && (
                <button
                  type="button"
                  onClick={() => setMode('calibrate')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition flex items-center gap-1.5 ${mode === 'calibrate' ? 'bg-amber-400 text-black shadow-md' : 'text-gray-400 hover:text-white'
                    }`}
                >
                  <Sliders size={13} />
                  <span>Calibrate Floor</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition border border-white/10"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Floor & Camera Selector Header (2 fixed rows so toolbar never jumps/reflows during scans) */}
        <div className="flex flex-col gap-2 px-6 py-2.5 bg-[#151922] border-b border-white/10 text-xs shrink-0">
          <div className="flex items-center gap-3 flex-nowrap overflow-x-auto">
            <span className="text-gray-400 font-bold uppercase tracking-wider text-[11px]">Floor:</span>
            <div className="flex items-center gap-1 bg-black/40 p-1 rounded-lg border border-white/10">
              {floors.map((f) => (
                <button
                  key={f._id}
                  type="button"
                  onClick={() => {
                    setSelectedFloorId(f._id);
                    setActiveZoneFilter('ALL');
                    setActiveStatusFilter('ALL');
                  }}
                  className={`px-2.5 py-1 rounded text-xs font-bold transition ${selectedFloorId === f._id ? 'bg-amber-400 text-black shadow' : 'text-gray-400 hover:text-white'
                    }`}
                >
                  {f.name}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 bg-black/40 px-2.5 py-1.5 rounded-lg border border-white/10">
              <span className="text-gray-400 text-[11px]">Cam:</span>
              {remoteViewMode ? (
                <div className="flex items-center gap-2">
                  <span className="text-cyan-300 font-bold text-xs">
                    📡 Remote {remotePublisherRoleLabel} Camera{remoteFeed.ownerName ? ` (${remoteFeed.ownerName})` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => switchToLocalView(true)}
                    className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-gray-200 text-[10px] font-bold transition cursor-pointer"
                  >
                    Use Local Cam
                  </button>
                </div>
              ) : (
                <>
                  <select
                    value={selectedCameraId}
                    onChange={(e) => {
                      if (e.target.value === '__REMOTE_CAM__') {
                        switchToRemoteView(true);
                        return;
                      }
                      setSelectedCameraId(e.target.value);
                      try {
                        localStorage.setItem('valo_parking_lot_camera_id', e.target.value);
                        localStorage.setItem('valo_selected_camera_id', e.target.value);
                      } catch {
                        /* ignore localStorage write errors */
                      }
                    }}
                    className="w-[190px] truncate bg-transparent text-white font-mono text-xs focus:outline-none cursor-pointer"
                  >
                    {availableCameras.map((cam, i) => (
                      <option key={cam.deviceId || i} value={cam.deviceId} className="bg-[#151922] text-white">
                        {cam.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                    <option value="__REMOTE_CAM__" className="bg-[#151922] text-cyan-300">
                      📡 View Remote Camera{remoteFeed.status !== 'offline' && !remoteFeed.isSelf ? ` (${remotePublisherRoleLabel}: ${remoteFeed.ownerName || 'Live'})` : ''}
                    </option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void loadCameras({ announceNewMatch: true })}
                    className="p-1 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition cursor-pointer"
                    title="Refresh connected USB cameras"
                    aria-label="Refresh connected USB cameras"
                  >
                    <RefreshCw size={11} />
                  </button>
                </>
              )}
            </div>

            {/* Single Rotate Button (0° → 90° → 180° → 270°) — hidden in Remote View (publisher already orients frame) */}
            {!remoteViewMode && (
              <button
                type="button"
                onClick={() => handleRotateCamera(90)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer shrink-0 ${cameraRotation !== 0
                  ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                  : 'bg-black/40 border-white/10 text-gray-300 hover:text-white hover:border-white/20'
                  }`}
                title="Rotate Camera 90° clockwise (0° → 90° → 180° → 270°)"
              >
                <RotateCw size={13} className="text-amber-400" />
                <span>{cameraRotation}°</span>
              </button>
            )}

            {/* Unified Auto-Scan (8s) Toggle or Remote Camera Status Pill */}
            {remoteViewMode ? (
              <div
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-2 shrink-0 ${
                  remoteFeed.status === 'online'
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    : remoteFeed.status === 'stale'
                      ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                      : 'bg-black/40 border-white/10 text-gray-400'
                }`}
                title={`Status of the physical camera connected to ${remotePublisherRoleLabel}`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    remoteFeed.status === 'online'
                      ? 'bg-emerald-400 animate-pulse'
                      : remoteFeed.status === 'stale'
                        ? 'bg-amber-400'
                        : 'bg-gray-500'
                  }`}
                />
                <span>
                  {remotePublisherRoleLabel} Cam: {remoteFeed.status === 'online' ? 'ONLINE' : remoteFeed.status === 'stale' ? 'IDLE' : 'OFFLINE'}
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAutoScanEnabled(!autoScanEnabled)}
                role="switch"
                aria-checked={autoScanEnabled && !autoScanPausedForWrongCam}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition flex items-center gap-2 shrink-0 cursor-pointer ${autoScanPausedForWrongCam
                  ? 'bg-amber-500/15 border-amber-400/50 text-amber-300'
                  : isScanning
                    ? 'bg-amber-500/15 border-amber-400/50 text-amber-300'
                    : autoScanEnabled
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/25'
                      : 'bg-black/40 border-white/10 text-gray-400 hover:text-white hover:border-white/20'
                  }`}
                title={
                  autoScanPausedForWrongCam
                    ? `Auto-Scan paused because built-in webcam is active instead of ${savedFloorCamLabel}`
                    : autoScanEnabled
                      ? 'Auto-Scan (8s) is ON — click to pause'
                      : 'Auto-Scan (8s) is OFF — click to enable'
                }
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${autoScanPausedForWrongCam ? 'bg-amber-400' : isScanning ? 'bg-amber-400 animate-ping' : autoScanEnabled ? 'bg-emerald-400' : 'bg-gray-500'}`}
                />
                <span>
                  {autoScanPausedForWrongCam
                    ? 'Auto-Scan: PAUSED (Wrong Cam)'
                    : isScanning
                      ? 'Scanning...'
                      : autoScanEnabled
                        ? 'Auto-Scan (8s): ON'
                        : 'Auto-Scan: OFF'}
                </span>
              </button>
            )}

            {/* Clean View / Grid Toggle */}
            <button
              type="button"
              onClick={() => setShowGridOverlay(!showGridOverlay)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition flex items-center gap-1.5 shrink-0 ${showGridOverlay
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                : 'bg-black/40 border-white/10 text-gray-400 hover:text-white'
                }`}
              title="Toggle slot grid boundary overlay"
            >
              {showGridOverlay ? <Eye size={13} className="text-emerald-400" /> : <EyeOff size={13} />}
              <span>{showGridOverlay ? 'Grid: ON' : 'Grid: AUTO'}</span>
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-between">
            {mode === 'calibrate' ? (
              <>
                <button
                  type="button"
                  onClick={handleAutoDetectFloor}
                  disabled={isAutoDetecting}
                  className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-purple-500/20 to-indigo-500/20 border border-purple-400/50 text-purple-300 hover:bg-purple-500 hover:text-white font-extrabold text-xs transition flex items-center gap-1.5 shadow-sm active:scale-95 disabled:opacity-50"
                  title="Auto-align slots using YOLOv8-Seg & Homography perspective"
                >
                  <Wand2 size={13} className={isAutoDetecting ? 'animate-spin' : 'text-purple-400'} />
                  <span>{isAutoDetecting ? 'Calibrating...' : 'AI Auto-Align'}</span>
                </button>

                {/* Global Scale & Shift Controls */}
                <div className="flex items-center gap-1 bg-black/40 p-1 rounded-lg border border-white/10" title="Scale and nudge entire layout">
                  <button
                    type="button"
                    onClick={() => handleGlobalScale(1.05)}
                    className="p-1 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition"
                    title="Scale Up (+5%)"
                  >
                    <ZoomIn size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGlobalScale(0.95)}
                    className="p-1 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition"
                    title="Scale Down (-5%)"
                  >
                    <ZoomOut size={13} />
                  </button>
                  <div className="w-px h-3 bg-white/15 mx-0.5" />
                  <button
                    type="button"
                    onClick={() => handleSlotDimensionScale(1.08, 1.0)}
                    className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition font-mono text-[10px] font-bold"
                    title="Expand Width (+8%)"
                  >
                    ↔ W+
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSlotDimensionScale(0.92, 1.0)}
                    className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition font-mono text-[10px] font-bold"
                    title="Narrow Width (-8%)"
                  >
                    ↔ W-
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSlotDimensionScale(1.0, 1.08)}
                    className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition font-mono text-[10px] font-bold"
                    title="Extend Length (+8%)"
                  >
                    ↕ L+
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSlotDimensionScale(1.0, 0.92)}
                    className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition font-mono text-[10px] font-bold"
                    title="Shorten Length (-8%)"
                  >
                    ↕ L-
                  </button>
                  <div className="w-px h-3 bg-white/15 mx-0.5" />
                  <button
                    type="button"
                    onClick={() => handleGlobalMove(-0.02, 0)}
                    className="p-1 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition"
                    title="Nudge Left"
                  >
                    <ArrowLeft size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGlobalMove(0.02, 0)}
                    className="p-1 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition"
                    title="Nudge Right"
                  >
                    <ArrowRight size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGlobalMove(0, -0.02)}
                    className="p-1 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition"
                    title="Nudge Up"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGlobalMove(0, 0.02)}
                    className="p-1 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition"
                    title="Nudge Down"
                  >
                    <ArrowDown size={13} />
                  </button>
                </div>

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={handleResetToDiorama}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-bold text-xs transition border border-amber-500/30 flex items-center gap-1"
                    title="Restore default grid layout"
                  >
                    <RotateCcw size={13} />
                    <span>Reset</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveCalibration}
                    disabled={isSavingCalibration}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-black font-extrabold text-xs transition flex items-center gap-1.5 shadow-md active:scale-95"
                    title="Save calibration to database and lock layout"
                  >
                    <Save size={14} />
                    <span>{isSavingCalibration ? 'Saving...' : saveSuccess ? 'Saved & Locked!' : 'Save & Lock Layout'}</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between w-full gap-2.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={handleToggleLayoutLock}
                    className={`px-3 py-1.5 rounded-xl font-bold text-xs transition border flex items-center gap-1.5 cursor-pointer ${isLayoutLocked
                      ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300 hover:bg-emerald-500/25'
                      : 'bg-amber-500/15 border-amber-400/40 text-amber-300 hover:bg-amber-500/25'
                      }`}
                    title={isLayoutLocked ? 'Layout Locked in DB — click to unlock for auto-align' : 'Auto-Align active — click to lock current grid'}
                  >
                    {isLayoutLocked ? <Lock size={13} /> : <Unlock size={13} />}
                    <span>{isLayoutLocked ? 'Layout Locked' : 'Auto-Align Active'}</span>
                  </button>
                  {isCamMismatch && (
                    <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[11px] font-semibold">
                      <span>⚠️ Saved cam: {savedFloorCamLabel}</span>
                      {remoteFeed.status !== 'offline' && !remoteFeed.isSelf && (
                        <button
                          type="button"
                          onClick={() => switchToRemoteView(true)}
                          className="px-1.5 py-0.5 rounded bg-cyan-500/25 hover:bg-cyan-500/40 text-cyan-200 border border-cyan-400/40 text-[10px] font-bold transition cursor-pointer"
                        >
                          View {remotePublisherRoleLabel} Remote Cam
                        </button>
                      )}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2.5 ml-auto">
                {/* Custom Cyber Glassmorphism AI Engine Selector */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setIsAiDropdownOpen(!isAiDropdownOpen)}
                    className="flex items-center gap-2 bg-[#121622]/90 hover:bg-[#181d2a] border border-white/10 hover:border-amber-400/40 px-3 py-1.5 rounded-xl text-xs font-bold transition shadow-sm select-none"
                    title="Select AI Vision Engine"
                  >
                    <Sparkles size={13} className="text-amber-400" />
                    <span className="text-gray-200">
                      {aiMode === 'hybrid' ? '🚀 Smart Auto (Hybrid)' : aiMode === 'gemini' ? '✨ Gemini Vision (Cloud)' : '⚡ Edge ALPR (Offline)'}
                    </span>
                    <ChevronDown size={13} className={`text-gray-400 transition-transform duration-200 ${isAiDropdownOpen ? 'rotate-180 text-amber-400' : ''}`} />
                  </button>

                  {isAiDropdownOpen && (
                    <>
                      <div className="fixed inset-0 z-[55]" onClick={() => setIsAiDropdownOpen(false)} />
                      <div className="absolute right-0 top-full mt-1.5 z-[60] w-64 bg-[#0e121b] border border-white/15 rounded-xl p-1.5 shadow-2xl space-y-1">
                        <button
                          type="button"
                          onClick={() => {
                            setAiMode('hybrid');
                            setActiveAiEngine('hybrid_edge_gemini');
                            setIsAiDropdownOpen(false);
                            toast.success('Switched to 🚀 Smart Auto (Hybrid)', { id: 'ai-mode-toast', duration: 1500 });
                          }}
                          className={`w-full text-left p-2 rounded-lg text-xs transition flex items-start gap-2.5 cursor-pointer active:scale-95 ${aiMode === 'hybrid' ? 'bg-amber-400/15 border border-amber-400/40 text-amber-200' : 'hover:bg-white/5 text-gray-300'}`}
                        >
                          <span className="text-base leading-none">🚀</span>
                          <div>
                            <div className="font-bold flex items-center gap-1.5">
                              <span>Smart Auto</span>
                              <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 text-[9px] font-black uppercase">Recommended</span>
                            </div>
                            <div className="text-[10px] text-gray-400 mt-0.5">Edge ALPR + Cloud Gemini Verification</div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setAiMode('local');
                            setActiveAiEngine('local_edge_alpr');
                            setIsAiDropdownOpen(false);
                            toast.success('Switched to ⚡ Edge ALPR Engine', { id: 'ai-mode-toast', duration: 1500 });
                          }}
                          className={`w-full text-left p-2 rounded-lg text-xs transition flex items-start gap-2.5 cursor-pointer active:scale-95 ${aiMode === 'local' ? 'bg-emerald-500/15 border border-emerald-400/40 text-emerald-200' : 'hover:bg-white/5 text-gray-300'}`}
                        >
                          <span className="text-base leading-none">⚡</span>
                          <div>
                            <div className="font-bold">Edge ALPR Engine</div>
                            <div className="text-[10px] text-gray-400 mt-0.5">100% on-device YOLOv8, zero token cost</div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setAiMode('gemini');
                            setActiveAiEngine('gemini_2.5_flash_vision');
                            setIsAiDropdownOpen(false);
                            toast.success('Switched to ✨ Gemini 2.5 Flash Vision', { id: 'ai-mode-toast', duration: 1500 });
                          }}
                          className={`w-full text-left p-2 rounded-lg text-xs transition flex items-start gap-2.5 cursor-pointer active:scale-95 ${aiMode === 'gemini' ? 'bg-purple-500/15 border border-purple-400/40 text-purple-200' : 'hover:bg-white/5 text-gray-300'}`}
                        >
                          <span className="text-base leading-none">✨</span>
                          <div>
                            <div className="font-bold">Gemini 2.5 Flash Vision</div>
                            <div className="text-[10px] text-gray-400 mt-0.5">Cloud multimodal AI for complex perspective</div>
                          </div>
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* Main Action Button (always clickable when camera stream is live, or triggers remote scan in Remote View) */}
                <button
                  type="button"
                  onClick={() => (remoteViewMode ? handleTriggerRemoteScan() : captureAndScanSlots(null, aiMode === 'gemini'))}
                  disabled={remoteViewMode ? remoteFeed.requesting : isManualScanning}
                  className="min-w-[162px] justify-center px-4 py-2 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black font-black text-xs transition flex items-center gap-2 shadow-lg shadow-amber-400/20 active:scale-95 disabled:opacity-50 cursor-pointer"
                  title={remoteViewMode ? `Trigger ${remotePublisherRoleLabel} camera to capture & scan remotely` : 'Scan parking floor and verify vehicle states'}
                >
                  <RefreshCw size={14} className={(remoteViewMode ? remoteFeed.requesting : isManualScanning) ? 'animate-spin' : ''} />
                  <span>
                    {remoteViewMode
                      ? (remoteFeed.requesting ? 'Requesting...' : `⚡ Trigger ${remotePublisherRoleLabel} Scan`)
                      : (isManualScanning ? 'Analyzing...' : '⚡ Scan Parking Lot')}
                  </span>
                </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Main Content Area: Video Canvas + Side Status Panel */}
        <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-3 gap-0 min-h-[420px]">

          {/* Video & Interactive Canvas */}
          <div
            ref={containerRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            className="lg:col-span-2 relative bg-black flex items-center justify-center overflow-hidden border-r border-white/10 select-none cursor-crosshair transform-gpu"
          >
            {remoteViewMode ? (
              <div className="relative w-full h-full flex items-center justify-center bg-[#0a0c12]">
                {remoteFeed.image ? (
                  <>
                    <img
                      ref={remoteImgRef}
                      src={remoteFeed.image}
                      alt="Staff Remote Camera Feed"
                      onLoad={() => drawOverlay()}
                      className="w-full h-full object-contain"
                    />
                    <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none z-10" />
                  </>
                ) : (
                  <div className="text-center p-6 space-y-2 max-w-sm">
                    <Camera size={32} className="mx-auto text-cyan-400/70" />
                    <p className="text-sm font-bold text-white">Waiting for {remotePublisherRoleLabel} Camera Feed</p>
                    <p className="text-xs text-gray-400">
                      Remote camera status is <strong className="text-cyan-300 uppercase">{remoteFeed.status}</strong>. Connect a physical USB camera on either Staff or Admin workstation, or click <strong>Trigger {remotePublisherRoleLabel} Scan</strong>.
                    </p>
                  </div>
                )}
                <div className="absolute bottom-3 right-3 z-20 flex items-center gap-2 bg-black/85 px-3 py-1.5 rounded-xl border border-cyan-500/30 text-[11px] text-cyan-200">
                  <span>{remotePublisherRoleLabel} Cam: <strong className="uppercase">{remoteFeed.status}</strong></span>
                  {(remoteFeed.cameraLabel || activeFloor?.cameraCalibration?.cameraLabel) && (
                    <span className="text-gray-300 font-mono truncate max-w-[160px]">• {remoteFeed.cameraLabel || activeFloor.cameraCalibration.cameraLabel}</span>
                  )}
                  {remoteFeed.lastScanAt && (
                    <span className="text-gray-400 font-mono">• {new Date(remoteFeed.lastScanAt).toLocaleTimeString()}</span>
                  )}
                </div>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  onLoadedData={() => monitorSource.syncStream?.()}
                  style={videoStyle}
                />
                <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none z-10" />
              </>
            )}

            {/* Futuristic Viewfinder Target Brackets */}
            <div className="absolute top-3 right-3 w-4 h-4 border-t-2 border-r-2 border-cyan-400/40 pointer-events-none z-10 rounded-tr-sm" />
            <div className="absolute bottom-3 left-3 w-4 h-4 border-b-2 border-l-2 border-cyan-400/40 pointer-events-none z-10 rounded-bl-sm" />
            <div className="absolute bottom-3 right-3 w-4 h-4 border-b-2 border-r-2 border-cyan-400/40 pointer-events-none z-10 rounded-br-sm" />

            {/* Live Telemetry HUD Bar on Camera Feed (no backdrop-blur/animate-ping over live video) */}
            <div className="absolute top-3 left-3 z-20 flex items-center gap-2 bg-black/90 px-3 py-1.5 rounded-xl border border-white/15 text-xs shadow-lg">
              <span className="inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
              <span className="font-mono font-black text-emerald-400 uppercase tracking-wider text-[11px]">AI Computer Vision</span>
              <span className="text-gray-600">•</span>
              <span className="font-mono text-gray-300 text-[11px] flex items-center gap-1">
                {activeAiEngine.includes('gemini') ? (
                  <span className="text-purple-300 font-bold flex items-center gap-1">
                    <Sparkles size={11} className="text-purple-400" />
                    Gemini 2.5 Flash Active
                  </span>
                ) : activeAiEngine.includes('hybrid') ? (
                  <span className="text-cyan-300 font-bold flex items-center gap-1">
                    <Sparkles size={11} className="text-cyan-400" />
                    Hybrid Edge + Cloud Fusion
                  </span>
                ) : (
                  <span className="text-amber-300 font-bold flex items-center gap-1">
                    <Sparkles size={11} className="text-amber-400" />
                    Edge ALPR Engine
                  </span>
                )}
              </span>
              {lastScanDuration && (
                <>
                  <span className="text-gray-600">•</span>
                  <span className="text-gray-400 font-mono text-[10px]">{lastScanDuration}s</span>
                </>
              )}
              {cameraRotation !== 0 && (
                <>
                  <span className="text-gray-600">•</span>
                  <span className="font-mono text-amber-300 text-[10px] bg-amber-500/20 px-1.5 py-0.5 rounded border border-amber-400/30 flex items-center gap-1 font-bold">
                    <RotateCw size={9} />
                    {cameraRotation}°
                  </span>
                </>
              )}
            </div>

            {/* Camera Lease / Connection Status HUD Banner */}
            {cameraActive && monitorSource.error && (
              <div role="alert" className="absolute top-14 left-3 right-3 z-30 flex items-center justify-between gap-2 flex-wrap bg-rose-950/95 px-4 py-2.5 rounded-xl border border-rose-500/60 text-xs shadow-2xl">
                <div className="flex items-center gap-2 text-rose-200">
                  <AlertTriangle size={16} className="text-rose-400 shrink-0" />
                  <span>{monitorSource.error}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => switchToRemoteView(true)}
                    className="px-3 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black font-extrabold text-[11px] transition cursor-pointer"
                  >
                    📡 View {remotePublisherRoleLabel} Camera (Remote)
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await monitorSource.takeOver?.();
                      if (res?.ok) {
                        toast.success('Camera control claimed for this floor.', { id: 'cam-lease-claimed' });
                      }
                    }}
                    className="px-3 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-black font-extrabold text-[11px] transition cursor-pointer"
                  >
                    Take Over Camera
                  </button>
                </div>
              </div>
            )}
            {cameraActive && !monitorSource.ready && !monitorSource.error && mode === 'monitor' && !autoScanPausedForWrongCam && (
              <div role="status" className="absolute top-14 left-3 z-20 px-3 py-1.5 rounded-lg bg-black/85 border border-amber-400/30 text-xs text-amber-300 shadow-lg">
                Syncing shared monitor lease...
              </div>
            )}
            {cameraMisalignedWarning && (
              <div className="absolute top-14 left-3 right-3 z-30 flex items-center justify-between bg-rose-950/95 px-4 py-3 rounded-xl border border-rose-500/60 text-xs shadow-2xl">
                <div className="flex items-center gap-2.5 text-rose-200">
                  <ShieldAlert size={18} className="text-rose-400 shrink-0" />
                  <div>
                    <strong className="text-white block font-black uppercase tracking-wide text-[11px]">
                      CAMERA ANGLE MISALIGNED:
                    </strong>
                    <span>{cameraMisalignedWarning}</span>
                  </div>
                </div>
                <span className="font-mono text-[10px] bg-rose-500/30 text-rose-200 px-2.5 py-1 rounded-lg border border-rose-400/50 uppercase font-black tracking-wider shrink-0">
                  ALIGNMENT REQUIRED
                </span>
              </div>
            )}

            {/* Floor Mismatch HUD Warning Banner */}
            {floorMismatch && (
              <div className="absolute top-14 left-3 right-3 z-30 flex items-center justify-between bg-amber-950/95 px-4 py-3 rounded-xl border border-amber-500/60 text-xs shadow-2xl">
                <div className="flex items-center gap-3 text-amber-200">
                  <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-400/40 flex items-center justify-center shrink-0">
                    <Layers size={18} className="text-amber-400" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <strong className="text-amber-300 font-black uppercase tracking-wide text-[11px]">
                        FLOOR MISMATCH DETECTED:
                      </strong>
                      <span className="text-[10px] bg-amber-500/30 text-amber-200 px-2 py-0.5 rounded font-mono font-bold">
                        Viewing: {floorMismatch.detectedFloorName}
                      </span>
                      <span className="text-[10px] text-gray-400 font-mono">
                        (Selected: {floorMismatch.selectedFloorName})
                      </span>
                    </div>
                    <span className="text-gray-300 text-[11.5px] mt-0.5 block">{floorMismatch.warningMessage}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleAutoSwitchFloor(floorMismatch.detectedFloorNumber, floorMismatch.detectedFloorName)}
                  className="px-3.5 py-2 rounded-lg bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black font-black text-xs transition flex items-center gap-1.5 shadow-lg shadow-amber-500/20 active:scale-95 shrink-0 cursor-pointer"
                >
                  <ArrowRight size={14} className="stroke-[3]" />
                  <span>Switch to {floorMismatch.detectedFloorName}</span>
                </button>
              </div>
            )}

            {/* Bottom Status Telemetry */}
            <div className="absolute bottom-3 left-3 z-20 flex items-center gap-2 bg-black/90 px-3.5 py-2 rounded-xl border border-white/15 text-xs shadow-md">
              <span className="font-extrabold text-amber-400 font-mono">{activeFloor?.name || 'Floor'}</span>
              <span className="text-gray-600">•</span>
              {hasScanned ? (
                <span className="text-gray-300 flex items-center gap-2 font-medium">
                  <Layers size={13} className="text-cyan-400" />
                  <span>Parked: <strong className="text-emerald-400 font-black">{validCount}</strong></span>
                  <span className="text-gray-600">|</span>
                  <span>Alerts: <strong className={violations.length > 0 ? "text-rose-400 font-black" : "text-gray-400 font-black"}>{violations.length}</strong></span>
                  <span className="text-gray-600">|</span>
                  <span>Available: <strong className="text-sky-400 font-black">{availableCount}</strong></span>
                </span>
              ) : cameraMisalignedWarning ? (
                <span className="text-rose-300 flex items-center gap-1.5 font-bold">
                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                  <span>⚠️ Camera Misaligned • No physical parking layout detected</span>
                </span>
              ) : (
                <span className="text-gray-300 flex items-center gap-1.5 font-medium">
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                  <span>Ready • Click "⚡ Scan Parking Lot" to begin</span>
                </span>
              )}
            </div>
          </div>

          {/* Right Panel: Stats, Violations, Fast Reassign & Slot List */}
          <div className="flex flex-col bg-[#0f1219] overflow-hidden">
            {/* Summary KPI Cards */}
            <div className="grid grid-cols-4 gap-1.5 p-3 border-b border-white/10 bg-[#121622]">
              <div className="bg-white/5 p-2 rounded-xl border border-white/10 text-center">
                <span className="text-[9px] text-gray-400 uppercase font-bold tracking-wider block">Total Slots</span>
                <span className="text-base font-black text-white"><AnimatedNumber value={totalSlots} /></span>
              </div>
              <div className="bg-emerald-500/10 p-2 rounded-xl border border-emerald-500/20 text-center">
                <span className="text-[9px] text-emerald-300 uppercase font-bold tracking-wider block">Parked</span>
                <span className="text-base font-black text-emerald-400"><AnimatedNumber value={hasScanned ? validCount : '--'} /></span>
              </div>
              <div className={`p-2 rounded-xl border text-center transition ${hasScanned && violations.length > 0 ? 'bg-rose-500/15 border-rose-500/30' : 'bg-white/5 border-white/10'
                }`}>
                <span className={`text-[9px] uppercase font-bold tracking-wider block ${hasScanned && violations.length > 0 ? 'text-rose-300' : 'text-gray-400'
                  }`}>Alerts</span>
                <span className={`text-base font-black ${hasScanned && violations.length > 0 ? 'text-rose-400 animate-pulse' : 'text-gray-400'
                  }`}><AnimatedNumber value={hasScanned ? violations.length : '--'} /></span>
              </div>
              <div className="bg-sky-500/10 p-2 rounded-xl border border-sky-500/20 text-center">
                <span className="text-[9px] text-sky-300 uppercase font-bold tracking-wider block">Available</span>
                <span className="text-base font-black text-sky-400"><AnimatedNumber value={hasScanned ? availableCount : '--'} /></span>
              </div>
            </div>

            {/* Reassign Success Toast Notification */}
            {reassignSuccessMsg && (
              <div className="mx-3 mt-2.5 p-2 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-xs font-bold flex items-center gap-2 animate-in fade-in slide-in-from-top-2">
                <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
                <span>{reassignSuccessMsg}</span>
              </div>
            )}

            {/* Unified Cyber Surveillance Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#121622] border-b border-white/10 select-none">
              {/* Status Segmented Control */}
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveStatusFilter('ALL')}
                  className={`px-2.5 py-1 rounded-lg font-bold uppercase transition whitespace-nowrap text-[10px] sm:text-[11px] ${activeStatusFilter === 'ALL'
                    ? 'bg-amber-400 text-black shadow font-black'
                    : 'text-gray-400 hover:text-white bg-white/5'
                    }`}
                >
                  All ({totalSlots})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveStatusFilter('ALERTS')}
                  className={`px-2.5 py-1 rounded-lg font-bold uppercase transition whitespace-nowrap text-[10px] sm:text-[11px] flex items-center gap-1.5 ${activeStatusFilter === 'ALERTS'
                    ? 'bg-rose-500 text-white shadow font-black'
                    : violations.length > 0
                      ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25'
                      : 'text-gray-400 hover:text-white bg-white/5'
                    }`}
                >
                  <span>🚨 Alerts</span>
                  <span className={`font-mono font-black ${violations.length > 0 ? 'text-rose-200' : ''}`}>
                    ({hasScanned ? violations.length : 0})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveStatusFilter('VALID')}
                  className={`px-2.5 py-1 rounded-lg font-bold uppercase transition whitespace-nowrap text-[10px] sm:text-[11px] flex items-center gap-1.5 ${activeStatusFilter === 'VALID'
                    ? 'bg-emerald-500 text-black shadow font-black'
                    : 'text-emerald-400 hover:text-white bg-emerald-500/10 border border-emerald-500/20'
                    }`}
                >
                  <span>✅ Parked</span>
                  <span className="font-mono font-black">({hasScanned ? validCount : 0})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveStatusFilter('EMPTY')}
                  className={`px-2.5 py-1 rounded-lg font-bold uppercase transition whitespace-nowrap text-[10px] sm:text-[11px] flex items-center gap-1.5 ${activeStatusFilter === 'EMPTY'
                    ? 'bg-sky-500 text-black shadow font-black'
                    : 'text-sky-300 hover:text-white bg-sky-500/10 border border-sky-500/20'
                    }`}
                >
                  <span>🟢 Available</span>
                  <span className="font-mono font-black">({hasScanned ? availableCount : 0})</span>
                </button>
              </div>

              {/* Compact Zone Dropdown */}
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider hidden sm:inline">Zone:</span>
                <select
                  value={activeZoneFilter}
                  onChange={(e) => setActiveZoneFilter(e.target.value)}
                  className="bg-[#181d2a] hover:bg-[#1f2637] text-gray-200 text-xs font-bold px-2 py-1 rounded-lg border border-white/10 focus:outline-none focus:border-amber-400 transition cursor-pointer"
                >
                  <option value="ALL">All Zones</option>
                  {Object.keys(floorData.zones).map((zKey) => (
                    <option key={zKey} value={zKey}>
                      Zone {zKey} ({floorData.zones[zKey]?.length || 0})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Streamlined Slot List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              {floorMismatch ? (
                <div className="h-full flex flex-col items-center justify-center p-6 text-center text-gray-400 my-auto min-h-[300px]">
                  <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400 mb-3 shadow-inner">
                    <Layers size={28} className="animate-pulse" />
                  </div>
                  <h4 className="font-bold text-white text-sm mb-1.5 text-amber-300">Floor Mismatch Detected</h4>
                  <p className="text-xs text-amber-200/90 max-w-[260px] leading-relaxed mb-1">
                    Camera is currently viewing <strong className="text-white">{floorMismatch.detectedFloorName}</strong>, but <strong className="text-white">{floorMismatch.selectedFloorName}</strong> is selected.
                  </p>
                  <p className="text-[11px] text-gray-400 max-w-[260px] leading-relaxed mb-4">
                    Auto-switch to {floorMismatch.detectedFloorName} to correctly project slot boundaries and license telemetry.
                  </p>
                  <div className="flex flex-col gap-2 w-full max-w-[240px]">
                    <button
                      type="button"
                      onClick={() => handleAutoSwitchFloor(floorMismatch.detectedFloorNumber, floorMismatch.detectedFloorName)}
                      className="w-full px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-black text-xs transition flex items-center justify-center gap-2 shadow-lg shadow-amber-400/25 active:scale-95 cursor-pointer"
                    >
                      <ArrowRight size={15} className="stroke-[2.5]" />
                      <span>Switch to {floorMismatch.detectedFloorName} (Auto-Adjust)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFloorMismatch(null);
                        captureAndScanSlotsRef.current?.(null, aiMode === 'gemini');
                      }}
                      disabled={isScanning}
                      className="w-full px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 font-bold text-xs transition flex items-center justify-center gap-1.5 border border-white/10 cursor-pointer"
                    >
                      <RefreshCw size={12} className={isScanning ? 'animate-spin' : ''} />
                      <span>Re-scan Current Selection</span>
                    </button>
                  </div>
                </div>
              ) : cameraMisalignedWarning ? (
                <div className="h-full flex flex-col items-center justify-center p-6 text-center text-gray-400 my-auto min-h-[300px]">
                  <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 mb-3 shadow-inner">
                    <ShieldAlert size={28} className="animate-pulse" />
                  </div>
                  <h4 className="font-bold text-white text-sm mb-1.5 text-rose-300">Camera Angle Misaligned</h4>
                  <p className="text-xs text-rose-200/90 max-w-[240px] leading-relaxed mb-3">
                    {cameraMisalignedWarning}
                  </p>
                  <p className="text-[11px] text-gray-400 max-w-[240px] leading-relaxed mb-4">
                    Please point camera directly at the parking floor or select another video device.
                  </p>
                  <button
                    type="button"
                    onClick={() => captureAndScanSlots(null, aiMode === 'gemini')}
                    disabled={isScanning}
                    className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-extrabold text-xs transition flex items-center gap-2 shadow-lg shadow-amber-400/20 active:scale-95 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw size={14} className={isScanning ? 'animate-spin' : ''} />
                    <span>{isScanning ? 'Analyzing...' : '⚡ Retry Scan'}</span>
                  </button>
                </div>
              ) : !hasScanned ? (
                <div className="h-full flex flex-col items-center justify-center p-6 text-center text-gray-400 my-auto min-h-[300px]">
                  <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 mb-3 shadow-inner">
                    <Camera size={26} />
                  </div>
                  <h4 className="font-bold text-white text-sm mb-1.5">Surveillance Ready</h4>
                  <p className="text-xs text-gray-400 max-w-[240px] leading-relaxed mb-4">
                    Select floor and camera, then click <span className="text-amber-400 font-bold">"⚡ Scan Parking Lot"</span> to analyze vehicle occupancy and license plates.
                  </p>
                  <button
                    type="button"
                    onClick={() => (remoteViewMode ? handleTriggerRemoteScan() : captureAndScanSlots(null, aiMode === 'gemini'))}
                    disabled={remoteViewMode ? remoteFeed.requesting : isScanning}
                    className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-extrabold text-xs transition flex items-center gap-2 shadow-lg shadow-amber-400/20 active:scale-95 disabled:opacity-50 cursor-pointer"
                  >
                    <Zap size={14} />
                    <span>
                      {remoteViewMode
                        ? (remoteFeed.requesting ? 'Requesting...' : `⚡ Trigger ${remotePublisherRoleLabel} Scan Now`)
                        : (isScanning ? 'Analyzing...' : '⚡ Scan Parking Lot Now')}
                    </span>
                  </button>
                </div>
              ) : sortedAndFilteredSlots.length === 0 ? (
                <div className="py-12 text-center text-gray-400">
                  <p className="text-xs">No parking slots found matching the selected filter.</p>
                </div>
              ) : (
                sortedAndFilteredSlots.map((slot) => {
                  const originalIndex = slotRois.findIndex((s) => s.slotCode === slot.slotCode);
                  const result = resolveSlotStatus(slot.slotCode);
                  const stCard = surveillanceSlotState(result);
                  const isDoubleParking = stCard.isDoubleParking;
                  const isBookingConflict = stCard.isBookingConflict;
                  const isWrongSlot = stCard.isWrongSlot;
                  const isUnauthorized = stCard.isUnauthorized;
                  const isOverdueTransit = stCard.isOverdueTransit;
                  const isOverdueExit = stCard.isOverdueExit;
                  const isMisplacedHeld = stCard.isMisplacedHeld;
                  const isPendingPark = stCard.isPendingPark;
                  const isExiting = stCard.isExiting;
                  const isHeldSlot = stCard.isHeldSlot;
                  const isBookedSlot = stCard.isBookedSlot;
                  const isOccupied = stCard.isOccupied;
                  const isSelected = originalIndex === selectedSlotIndex;
                  const conflictTag = formatConflictSummary(result?.slotConflict);
                  const cardPlate = isUnauthorized
                    ? (result?.plate || result?.detectedPlate || null)
                    : (result?.plate || result?.detectedPlate || result?.expectedPlate || result?.session?.licensePlate);

                  return (
                    <div
                      key={slot.slotCode}
                      onClick={() => setSelectedSlotIndex(originalIndex !== -1 ? originalIndex : 0)}
                      className={`p-3 rounded-xl border transition cursor-pointer flex flex-col gap-2 ${isDoubleParking
                        ? 'bg-orange-950/35 border-orange-500/55 hover:bg-orange-950/50 shadow-[0_0_12px_rgba(249,115,22,0.14)]'
                        : isWrongSlot
                          ? 'bg-rose-950/30 border-rose-500/50 hover:bg-rose-950/45 shadow-[0_0_12px_rgba(244,63,94,0.12)]'
                          : (isUnauthorized || isOverdueTransit || isOverdueExit)
                            ? 'bg-amber-950/30 border-amber-500/50 hover:bg-amber-950/45'
                            : isMisplacedHeld
                              ? 'bg-slate-800/60 border-slate-500/40 hover:bg-slate-800/80'
                              : isPendingPark
                                ? 'bg-purple-950/30 border-purple-500/50 hover:bg-purple-950/45'
                                : isExiting
                                  ? 'bg-cyan-950/30 border-cyan-500/50 hover:bg-cyan-950/45'
                                  : isOccupied
                                    ? 'bg-emerald-950/20 border-emerald-500/35 hover:bg-emerald-950/35'
                                    : isHeldSlot
                                      ? 'bg-orange-950/25 border-orange-500/40 hover:bg-orange-950/35'
                                      : isBookedSlot
                                        ? 'bg-amber-950/20 border-amber-500/35 hover:bg-amber-950/30'
                                        : isSelected
                                          ? 'bg-amber-400/10 border-amber-400/50'
                                          : 'bg-white/5 border-white/5 hover:bg-white/10'
                        }`}
                    >
                      {/* Card Header */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-sm font-black text-white">{slot.slotCode}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${isDoubleParking
                              ? 'bg-orange-500 text-white shadow-sm'
                              : isWrongSlot
                                ? 'bg-rose-500 text-white shadow-sm'
                                : (isUnauthorized || isOverdueTransit || isOverdueExit)
                                  ? 'bg-amber-500 text-black font-black'
                                  : isMisplacedHeld
                                    ? 'bg-slate-600 text-slate-100 font-bold'
                                    : isPendingPark
                                      ? 'bg-purple-500 text-white font-black'
                                      : isExiting
                                        ? 'bg-cyan-500 text-black font-black'
                                        : isOccupied
                                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold'
                                          : isHeldSlot
                                            ? 'bg-orange-500/20 text-orange-300 border border-orange-500/35 font-bold'
                                            : isBookedSlot
                                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/35 font-bold'
                                              : 'bg-sky-500/20 text-sky-300 border border-sky-500/30 font-bold'
                              }`}
                          >
                            {isDoubleParking
                              ? 'Double Parked'
                              : isBookingConflict
                                ? 'Booking Conflict'
                                : isWrongSlot
                                  ? 'Wrong Slot'
                                  : isUnauthorized
                                    ? 'Unregistered'
                                    : isOverdueTransit
                                      ? 'Overdue Transit'
                                      : isOverdueExit
                                        ? 'Overdue Exit'
                                        : isMisplacedHeld
                                          ? 'Held (Parked Elsewhere)'
                                          : isPendingPark
                                            ? 'In Transit'
                                            : isExiting
                                              ? 'Exiting Gate'
                                              : isOccupied
                                                ? 'Parked'
                                                : isHeldSlot
                                                  ? 'Held'
                                                  : isBookedSlot
                                                    ? 'Booked'
                                                    : 'Available'}
                          </span>
                          {conflictTag && (
                            <span className="px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/40">
                              ⚠️ {conflictTag}
                            </span>
                          )}
                        </div>

                        {cardPlate && (
                          <span
                            className={`font-mono font-black text-xs px-2 py-0.5 rounded border shrink-0 ${isPendingPark
                              ? 'bg-purple-950/60 border-purple-400/40 text-purple-200'
                              : isExiting
                                ? 'bg-cyan-950/60 border-cyan-400/40 text-cyan-200'
                                : isDoubleParking
                                  ? 'bg-orange-950/60 border-orange-400/40 text-orange-200'
                                  : isWrongSlot
                                    ? 'bg-rose-950/60 border-rose-400/40 text-rose-200'
                                    : (isUnauthorized || isBookedSlot)
                                      ? 'bg-amber-950/60 border-amber-400/40 text-amber-200'
                                      : isHeldSlot
                                        ? 'bg-orange-950/60 border-orange-400/40 text-orange-200'
                                        : 'bg-black/60 border-white/20 text-white'
                              }`}
                          >
                            {formatLicensePlateDisplay(cardPlate)}
                          </span>
                        )}
                      </div>

                      {/* Card Session Info */}
                      {result?.session && (
                        <div className="text-[11px] text-gray-300 space-y-1 bg-black/30 p-2 rounded-lg border border-white/5">
                          {result.session.userId?.phone && (
                            <div className="flex items-center gap-1.5 text-gray-400">
                              <Phone size={11} />
                              <span>{result.session.userId.phone}</span>
                            </div>
                          )}
                          {result.session.checkInTime && (
                            <div className="flex items-center gap-1.5 text-gray-400">
                              <Clock size={11} />
                              <span>Check-in: {new Date(result.session.checkInTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Card Alerts & Action Buttons */}
                      {isDoubleParking ? (
                        <div className="mt-1 pt-1.5 border-t border-orange-500/25">
                          <div className="text-[11px] font-bold text-orange-300 flex items-start gap-1.5 leading-snug">
                            <AlertTriangle size={13} className="text-orange-400 shrink-0 mt-0.5 animate-pulse" />
                            <span>{formatViolationEnglish(result, slot.slotCode)}</span>
                          </div>
                        </div>
                      ) : isWrongSlot ? (
                        <div className="mt-1 pt-1.5 border-t border-rose-500/20 space-y-2">
                          <div className="text-[11px] font-bold text-rose-300 flex items-start gap-1.5 leading-snug">
                            <ShieldAlert size={13} className="text-rose-400 shrink-0 mt-0.5" />
                            <span>{formatViolationEnglish(result, slot.slotCode)}</span>
                          </div>
                          {!isBookingConflict && (result?.session || result?.expectedSession) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleQuickReassignSlot(result.session || result.expectedSession, slot.slotCode, result?.slotConflict);
                              }}
                              disabled={reassigningSlot === slot.slotCode}
                              className="w-full py-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-extrabold text-xs transition flex items-center justify-center gap-1.5 shadow-md active:scale-95 disabled:opacity-50 cursor-pointer"
                            >
                              {reassigningSlot === slot.slotCode ? (
                                <RefreshCw size={12} className="animate-spin text-emerald-200" />
                              ) : (
                                <Zap size={12} className="text-amber-300" />
                              )}
                              <span>Accept vehicle at {slot.slotCode} (Reassign Slot)</span>
                            </button>
                          )}
                        </div>
                      ) : isUnauthorized ? (
                        <div className="mt-1 pt-1.5 border-t border-amber-500/20">
                          <div className="text-[11px] font-bold text-amber-300 flex items-start gap-1.5 leading-snug">
                            <AlertTriangle size={13} className="text-amber-400 shrink-0 mt-0.5" />
                            <span>{formatViolationEnglish(result, slot.slotCode)}</span>
                          </div>
                        </div>
                      ) : (isOverdueTransit || isOverdueExit) ? (
                        <div className="mt-1 pt-1.5 border-t border-amber-500/25">
                          <div className="text-[11px] font-bold text-amber-300 flex items-start gap-1.5 leading-snug">
                            <Clock size={13} className="text-amber-400 shrink-0 mt-0.5" />
                            <span>{formatViolationEnglish(result, slot.slotCode)}</span>
                          </div>
                        </div>
                      ) : isMisplacedHeld ? (
                        <div className="mt-1 pt-1.5 border-t border-slate-500/25">
                          <div className="text-[11px] font-bold text-slate-300 flex items-start gap-1.5 leading-snug">
                            <Clock size={13} className="text-slate-400 shrink-0 mt-0.5" />
                            <span>{formatViolationEnglish(result, slot.slotCode)}</span>
                          </div>
                        </div>
                      ) : isPendingPark ? (
                        <div className="mt-1 pt-1.5 border-t border-purple-500/30">
                          <div className="text-[11px] font-bold text-purple-300 flex items-start gap-1.5 leading-snug">
                            <Clock size={13} className="text-purple-400 shrink-0 mt-0.5" />
                            <span>{formatViolationEnglish(result, slot.slotCode)}</span>
                          </div>
                        </div>
                      ) : isExiting ? (
                        <div className="mt-1 pt-1.5 border-t border-cyan-500/30 space-y-2">
                          <div className="text-[11px] font-bold text-cyan-300 flex items-start gap-1.5 leading-snug">
                            <ArrowRight size={13} className="text-cyan-400 shrink-0 mt-0.5" />
                            <span>{formatViolationEnglish(result, slot.slotCode)}</span>
                          </div>
                          {result?.session && onCheckoutSlot && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onCheckoutSlot(result.session);
                              }}
                              className="w-full py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 font-extrabold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <LogOut size={13} className="text-cyan-300" />
                              <span>Complete Gate Checkout</span>
                            </button>
                          )}
                        </div>
                      ) : isOccupied && result?.session && onCheckoutSlot ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCheckoutSlot(result.session);
                          }}
                          className="w-full mt-1 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-extrabold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <LogOut size={13} className="text-amber-400" />
                          <span>Process Check-out</span>
                        </button>
                      ) : isHeldSlot ? (
                        <div className="mt-1 pt-1.5 border-t border-orange-500/20 text-[11px] text-orange-200/90">
                          {result?.holdInfo?.expiresAt
                            ? `Temporary hold active until ${new Date(result.holdInfo.expiresAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}.`
                            : 'Slot is temporarily held for a pending booking.'}
                        </div>
                      ) : isBookedSlot ? (
                        <div className="mt-1 pt-1.5 border-t border-amber-500/20 text-[11px] text-amber-200/90">
                          {result?.bookingInfo?.scheduledStart && result?.bookingInfo?.scheduledEnd
                            ? `Reserved ${new Date(result.bookingInfo.scheduledStart).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })} – ${new Date(result.bookingInfo.scheduledEnd).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}.`
                            : 'Booked / reserved slot awaiting customer arrival.'}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div >
    </div >,
    document.body
  );
}
