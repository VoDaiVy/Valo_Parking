import { useLanguage } from '../../i18n/hooks/useLanguage';
import { bookingClarification } from '../../utils/aiBookingClarification';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Bot, CalendarDays, CheckCircle2, Loader2, MapPin, Mic, MicOff, RefreshCw, Send, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import ParkingMapViewer from '../ParkingMapViewer';
import PolicyAcceptancePrompt from '../policies/PolicyAcceptancePrompt';
import AiChatHistorySidebar from './AiChatHistorySidebar';
import ResizableAssistantShell from './ResizableAssistantShell';
import './AiBookingAssistant.css';
import { bookingSlotSuggestions, bookingContextSummary, bookingHistoryBeforeTurn, isInformationalAssistantTurn } from '../../utils/aiBookingContext';
import { extractMissingPolicies, isPolicyAcceptanceRequired } from '../../utils/policyErrors';
import {
  completeAiBookingSession,
  createAiBookingSession,
  discardAiBookingSession,
  getLatestAiBookingSession,
  getAiBookingSession, listAiBookingSessions, renameAiBookingSession, deleteAiBookingHistory,
  localizeAiBookingReply, transcribeAiBookingVoice,
  interpretAiBooking,
  updateAiBookingSession,
} from '../../services/aiBookingService';
import {
  cancelBooking, createBookingHold, createBulkBooking, extendBooking, modifyAiBookingTime,
  getAvailableBookingSlots, getBookingCancellationQuote, getMyBookings, getPricingConfig,
  quoteBookingExtension, quoteBookingTimeModification, quoteBulkBooking, releaseBookingHold, validateBookingVehicleAvailability,
} from '../../services/bookingService';
import { createTopUpUrl, getTopUpStatus, getWalletInfo } from '../../services/walletService';
import { usePaymentTimeLeft } from '../../utils/usePaymentTimeLeft';
import { getMyParkingHistory } from '../../services/sessionService';
import { getLiveMapData } from '../../services/parkingFloorService';
import { getServices } from '../../services/extraServiceApi';
import { getMyVouchers } from '../../services/loyaltyService';
import { findAiBookingVoucherOffer, aiVoucherOfferMessage, aiVoucherEligibilityMessage, applyAiVoucherToDraft, routeAiVoucherOfferReply, isAiVoucherOfferCurrent, matchesAiVoucherCheckout, clarifyAiVoucherOffer } from '../../utils/aiBookingVouchers';
import { activeAiBookingServices, hasAiBookingServices, createAiBookingServiceOffer, isAiBookingServiceOfferCurrent, withAiBookingServiceOffer, routeAiBookingServiceOfferReply, resolveAiBookingServiceNameReply, aiBookingServiceOfferMessage } from '../../utils/aiBookingServices';
import { addVehicle, deleteVehicle, updateVehicle } from '../../services/vehicleService';
import { aiAvailabilityReply, checkAiAvailability, confirmAiBooking, confirmAiExistingAction, findAiActionBookings, isVipBookingRestriction, prepareAiBooking, prepareAiExistingAction, removeAiBookingVouchers } from '../../utils/aiBookingFlow';
import {
  createAiBookingSpeaker,
} from '../../utils/aiBookingVoice';
import { createAutoLanguageVoiceSession } from '../../utils/aiBookingAutoVoice';
import { createBookingTurnQueue, mayConfirmQueuedBooking } from '../../utils/aiBookingTurnQueue';
import { applyBookingDraftField, applyMapSlotSelectionToDraft, applySingleVehicleSelectionToDraft, applySlotSuggestionToDraft, bookingPreviewSummary, bookingSuccessSummary, isUnchangedBookingContinuation, isUnclearAiFailure, resolveContextualVehicleReply, routeAssistantActionReply, routeBookingReply, routeParkingContinuationReply, vipPlatePrompt, isVipDecline } from '../../utils/aiBookingConversation';
import VipPackageModal from './VipPackageModal';
import { localizeAiBookingMessage, prepareAiBookingReply } from '../../utils/aiBookingMessages';
import { detectRequestedConversationLanguage, resolveBookingTurnLanguage, isLanguageOnlyRequest } from '../../utils/aiBookingLanguage';
import { clearPendingBookingPayment, expiredBookingPaymentMessage, readPendingBookingPayment, writePendingBookingPayment } from '../../utils/pendingBookingPayment';
import {
  BOOKING_TIME_STEP_MINUTES,
  addBookingCalendarDays,
  alignBookingClockValue,
} from '../../utils/bookingTimePolicy';
import { detectDirectParkingLookup, detectParkingAvailabilityFollowUp, getLiveParkingSlots, isLiveParkingSlotBookable, parkingAvailabilityReply, parkingStatusReply, slotStatusReply } from '../../utils/aiParkingLookup';
import {
  aiBookingStepLabel,
  chooseNewestAiBookingSession,
  clearLocalAiBookingSession,
  createAiBookingSnapshot,
  getAiBookingOwnerKey,
  normalizeAiBookingSession,
  readLocalAiBookingSession,
  saveLocalAiBookingSession,
} from '../../utils/aiBookingSession';

const gateway = {
  getMyVouchers,
  cancelBooking, createBookingHold, createBulkBooking, extendBooking, modifyBookingTime: modifyAiBookingTime,
  getAvailableBookingSlots, getBookingCancellationQuote, getMyBookings,
  getWalletInfo, quoteBookingExtension, quoteBookingTimeModification, quoteBulkBooking, releaseBookingHold,
  validateBookingVehicleAvailability,
};
const money = (amount) => `${Number(amount || 0).toLocaleString('en-US')} VND`;
const unclearRequestReply = (language, prompt, draft) => bookingClarification(prompt, draft, language);
const durationText = (minutes) => {
  const value = Number(minutes || 0);
  if (!Number.isFinite(value) || value <= 0) return '';
  const days = Math.floor(value / 1440);
  const hours = Math.floor((value % 1440) / 60);
  const rest = Math.round(value % 60);
  return [days ? `${days} day${days === 1 ? '' : 's'}` : '', hours ? `${hours} hour${hours === 1 ? '' : 's'}` : '', rest ? `${rest} minute${rest === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
};
const dayText = (day) => day?.split('-').reverse().join('/') || '';
const locationLabel = (value) => String(value || '').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')
  .replace(/\b(?:floor|tang)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const sameLocationLabel = (left, right) => locationLabel(left) === locationLabel(right);
const requestsUnsupportedBookingEdit = (value) => {
  const text = String(value || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  return /\b(?:doi|chuyen|sua|change|move|switch)\s+(?:sang\s+)?(?:o|slot|tang|floor|xe|vehicle|bien|license|dich vu|service|voucher)\b/.test(text);
};
const bookingTargetsOverlap = (left = {}, right = {}) => {
  const leftStart = new Date(`${left.startDate}T${left.startTime}:00+07:00`);
  const leftEnd = new Date(`${left.endDate || left.startDate}T${left.endTime}:00+07:00`);
  const rightStart = new Date(`${right.startDate}T${right.startTime}:00+07:00`);
  const rightEnd = new Date(`${right.endDate || right.startDate}T${right.endTime}:00+07:00`);
  if ([leftStart, leftEnd, rightStart, rightEnd].some((value) => Number.isNaN(value.getTime()))) return true;
  return leftStart < rightEnd && leftEnd > rightStart;
};
const nowInVietnam = () => {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const part = (name) => parts.find((item) => item.type === name)?.value || '';
  return {
    today: `${part('year')}-${part('month')}-${part('day')}`,
    currentTime: `${part('hour')}:${part('minute')}`,
  };
};
const vnParts = (value) => {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const part = (name) => parts.find((item) => item.type === name)?.value || '';
  return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
};
const bookingStart = (booking) => booking.scheduledStart || booking.startTime;
const bookingEnd = (booking) => booking.scheduledEnd || booking.endTime;
const labelBooking = (booking) => {
  const time = vnParts(bookingStart(booking));
  return `${dayText(time.date)} · ${time.time} · ${booking.licensePlate} · ${booking.parkingSlot || booking.slotCode}`;
};
const vehicleSelectionPrompt = (draft, vehicles, fallback, language = 'vi') => {
  if (draft.pendingLicensePlate || draft.pendingReservationEditField === 'biển số') return fallback;
  const count = Number(draft.requestedVehicleCount || 0);
  const plates = [...new Set([
    ...(Array.isArray(draft.licensePlates) ? draft.licensePlates : []),
    ...(Array.isArray(draft.reservationItems) ? draft.reservationItems.map((item) => item?.licensePlate) : []),
  ].filter(Boolean))];
  if (count < 2 || plates.length >= count) return fallback;
  const registered = vehicles.filter((vehicle) => vehicle.status === 'approved')
    .map((vehicle) => vehicle.licensePlate).filter(Boolean);
  if (language === 'en') {
    const choices = registered.length ? ` Registered vehicles: ${registered.join(', ')}.` : '';
    if (!plates.length && draft.startDate && draft.startTime && draft.endTime) {
      return `Okay. I will reserve ${count} spaces on ${dayText(draft.startDate)}, from ${draft.startTime} to ${draft.endTime}. Which ${count} vehicles would you like to use?${choices}`;
    }
    return `${fallback}${choices}`;
  }
  const choices = registered.length ? ` Xe đã đăng ký: ${registered.join(', ')}.` : '';
  if (!plates.length && draft.startDate && draft.startTime && draft.endTime) {
    return `Được ạ. Mình sẽ đặt ${count} chỗ ngày ${dayText(draft.startDate)}, từ ${draft.startTime} đến ${draft.endTime}. Bạn muốn dùng ${count} xe nào?${choices}`;
  }
  return `${fallback}${choices}`;
};
const phaseLabelKeys = {
  IDLE: "aiBookingUi.ready", LISTENING: "aiBookingUi.listening", PROCESSING: "aiBookingUi.processing",
  WAITING_CONFIRMATION: "aiBookingUi.waitingForConfirmation", CONFIRMING: "aiBookingUi.checkingAgain",
  WAITING_PAYMENT: "aiBookingUi.waitingForPayment", BOOKING: "aiBookingUi.creatingBooking",
  SUCCESS: "aiBookingUi.bookingCompleted", ERROR: "aiBookingUi.somethingWentWrongPleaseTryAgain",
};
const assistantIntentLabelKeys = {
  CHECK_VEHICLE_PARKING_STATUS: "aiBookingUi.vehicleStatus", CHECK_VEHICLE_ENTRY_TIME: "aiBookingUi.entryTime",
  CHECK_VEHICLE_EXIT_TIME: "aiBookingUi.exitTime", CHECK_VEHICLE_LOCATION: "aiBookingUi.vehicleLocation",
  CHECK_VEHICLE_DURATION: "aiBookingUi.parkingDuration", CHECK_PARKING_FEE: "aiBookingUi.parkingFee",
  CHECK_BOOKING_STATUS: "aiBookingUi.bookingStatus",
  CHECK_PARKING_AVAILABILITY: "aiBookingUi.availability", CHECK_SLOT_STATUS: "aiBookingUi.slotStatus",
  CHECK_WALLET_BALANCE: "aiBookingUi.walletBalance", CHECK_PAYMENT_STATUS: "aiBookingUi.payment",
  CHECK_TRANSACTION_HISTORY: "aiBookingUi.transactions", LIST_MY_VEHICLES: "aiBookingUi.yourVehicles",
  ADD_VEHICLE: "aiBookingUi.addVehicle", UPDATE_VEHICLE: "aiBookingUi.updateVehicle", REMOVE_VEHICLE: "aiBookingUi.removeVehicle",
  CHECK_SERVICES: "aiBookingUi.services", BOOK_SERVICE: "aiBookingUi.bookService", CHECK_VOUCHERS: "aiBookingUi.vouchers", USE_VOUCHER: "aiBookingUi.applyVoucher",
  CHECK_PARKING_POLICY: "aiBookingUi.policies", CHECK_TICKET_PACKAGES: "aiBookingUi.vipPackages", HELP: "aiBookingUi.help",
};
const welcomeMessage = {
  role: 'assistant',
  text: 'Hello! I can book a parking space or check your vehicle location, parking fee, bookings, wallet, and availability.',
  content: 'Hello! I can book a parking space or check your vehicle location, parking fee, bookings, wallet, and availability.',
  language: 'en',
  speak: false,
  intent: 'UNKNOWN',
  state: 'IDLE',
  createdAt: new Date().toISOString(),
};
const historyItemFromSession = (session) => {
  if (!session) return null;
  const language = session.language === 'vi' || session.bookingDraft?.__language === 'vi' ? 'vi' : 'en';
  const firstUserMessage = (session.messages || []).find((message) => message.role === 'user');
  const generatedTitle = String(firstUserMessage?.content ?? firstUserMessage?.text ?? '')
    .replace(/\s+/g, ' ').trim().slice(0, 80);
  return {
    sessionId: String(session.sessionId || session._id || ''),
    title: session.title || generatedTitle || (language === 'vi' ? 'Cuộc trò chuyện mới' : 'New chat'),
    language,
    status: session.status,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt || new Date().toISOString(),
  };
};
const newClientSessionId = () => globalThis.crypto?.randomUUID?.()
  || `ai-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const toVietnamBookingIso = (date, time) => {
  if (!date || !time) return '';
  const value = new Date(`${date}T${time}:00+07:00`);
  return Number.isNaN(value.getTime()) ? '' : value.toISOString();
};
const isReadyAssistantAction = (action) => Boolean(action && (
  (action.type === 'ADD_VEHICLE' && action.licensePlate && action.brand && action.vehicleType)
  || (action.type === 'REMOVE_VEHICLE' && action.vehicleId)
  || (action.type === 'UPDATE_VEHICLE' && action.vehicleId && Object.keys(action.changes || {}).length)
));
const withoutPendingSlotSuggestion = (value = {}) => {
  const next = { ...value };
  delete next.pendingSlotSuggestion;
  delete next.pendingSlotSuggestions;
  return next;
};

export default function AiBookingPanel({
  initialLanguage = 'en',
  vehicles = [], onSwitchToManual, onVehiclesChanged,
  mapFloors = [], mapFloorId = null, onMapFloorSelect,
  mapActiveSessions = [], mapDbSlots = [], mapActiveHolds = [],
  bookingRestriction,
}) {
  const { language: uiLanguage, t } = useLanguage();
  const [prompt, setPrompt] = useState('');
  const [language, setLanguage] = useState(initialLanguage);
  const [draft, setDraft] = useState({ __language: initialLanguage, __languageLocked: false });
  const [intent, setIntent] = useState('UNKNOWN');
  const [messages, setMessages] = useState([{ ...welcomeMessage }]);
  const [preview, setPreview] = useState(null);
  const [conflicts, setConflicts] = useState([]);
  const [availability, setAvailability] = useState(null);
  const [choices, setChoices] = useState([]);
  const [target, setTarget] = useState(null);
  const [actionQuote, setActionQuote] = useState(null);
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const [voicePreparing, setVoicePreparing] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(null);
  const [policyItems, setPolicyItems] = useState([]);
  const [manualSuggestion, setManualSuggestion] = useState(false);
  const [assistantInfo, setAssistantInfo] = useState(null);
  const [pendingAssistantAction, setPendingAssistantAction] = useState(null);
  const [phase, setPhase] = useState('IDLE');
  const [speaking, setSpeaking] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [voicePlaybackError, setVoicePlaybackError] = useState('');
  const [hasStarted, setHasStarted] = useState(false);
  const [resumeCandidate, setResumeCandidate] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [sessionSaving, setSessionSaving] = useState('idle');
  const [historyItems, setHistoryItems] = useState([]);
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [selectedHistoryId, setSelectedHistoryId] = useState('');
  const [historyReadOnly, setHistoryReadOnly] = useState(false);
  const [replyPending, setReplyPending] = useState(false);
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [topUpData, setTopUpData] = useState(() => readPendingBookingPayment('quick'));
  const paymentTime = usePaymentTimeLeft(topUpData?.expiresAt);
  const [showTopUpModal, setShowTopUpModal] = useState(() => Boolean(readPendingBookingPayment('quick')));
  const [topUpLoading, setTopUpLoading] = useState(false);
  const [topUpSuccess, setTopUpSuccess] = useState(false);
  const [mapAvailableSlots, setMapAvailableSlots] = useState(null);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapError, setMapError] = useState('');
  const [liveMapSlots, setLiveMapSlots] = useState(null);
  const [liveMapError, setLiveMapError] = useState('');
  const [liveMapLoading, setLiveMapLoading] = useState(false);
  const [liveMapView, setLiveMapView] = useState(null);
  const [mapTargetIndex, setMapTargetIndex] = useState(0);
  const [showVipModal, setShowVipModal] = useState(false);
  const [services, setServices] = useState([]);
  const servicesRef = useRef([]);

  useEffect(() => {
    if (bookingRestriction?.blocked) {
      const notice = languageRef.current === 'en'
        ? 'New bookings are restricted for this account. Please contact support.'
        : 'Tài khoản này đang bị hạn chế tạo lượt đặt chỗ mới. Bạn vui lòng liên hệ hỗ trợ.';
      setError(notice);
      setMessages((current) => {
        if (current.some(m => m.role === 'assistant' && (m.content?.includes('hạn chế') || m.content?.includes('restricted')))) {
          return current;
        }
        return [
          {
            role: 'assistant',
            text: notice,
            content: notice,
            language: languageRef.current,
            speak: false,
            intent: 'UNKNOWN',
            state: 'IDLE',
            createdAt: new Date().toISOString(),
          },
        ];
      });
    }
  }, [bookingRestriction?.blocked]);
  const servicesRequestRef = useRef(null);
  const voiceSessionRef = useRef(null);
  const speakerRef = useRef(null);
  const draftRef = useRef({ __language: initialLanguage, __languageLocked: false });
  const previewRef = useRef(null);
  const vehiclesRef = useRef(vehicles);
  const speechPendingRef = useRef(false);
  const speakingRef = useRef(false);
  const handlingInputRef = useRef(false);
  const voiceHandlersRef = useRef({});
  const phaseRef = useRef('IDLE');
  const intentRef = useRef('UNKNOWN');
  const confirmationPendingRef = useRef(false);
  const parkingContinuationRef = useRef(null);
  const pendingAssistantActionRef = useRef(null);
  const voiceEnabledRef = useRef(true);
  const requestRef = useRef(0);
  const confirmationKeyRef = useRef(null);
  const pendingPolicyActionRef = useRef(null);
  const busyRef = useRef(false);
  const conversationRef = useRef(null);
  const messagesRef = useRef([{ ...welcomeMessage }]);
  const sessionIdRef = useRef('');
  const clientSessionIdRef = useRef('');
  const hasStartedRef = useRef(false);
  const sessionQueueRef = useRef(Promise.resolve());
  const lastSnapshotRef = useRef(null);
  const snapshotSaverRef = useRef(null);
  const ownerKeyRef = useRef(getAiBookingOwnerKey());
  const confirmCreationRef = useRef(null);
  const mapRequestRef = useRef(0);
  const liveMapRequestRef = useRef(null);
  const languageRef = useRef(initialLanguage);
  const navigatingRef = useRef(false);
  const replyQueueRef = useRef(Promise.resolve());
  const pendingRepliesRef = useRef(0);
  const conversationEpochRef = useRef(0);
  const resumeConversationRef = useRef(null);
  const turnQueueRef = useRef(null);
  const submittedLanguageRef = useRef(null);
  const [queuedTurns, setQueuedTurns] = useState(0);
  const [turnProcessing, setTurnProcessing] = useState(false);
  const upsertHistorySession = (session) => {
    const item = historyItemFromSession(session);
    if (!item?.sessionId) return;
    setHistoryItems((current) => {
      const index = current.findIndex((entry) => entry.sessionId === item.sessionId);
      if (index >= 0) {
        return current.map((entry, itemIndex) => itemIndex === index ? { ...entry, ...item } : entry);
      }
      if (historySearch.trim()) return current;
      return [item, ...current];
    });
  };

  const requestedVehicleTotal = Math.max(
    Number(draft.requestedVehicleCount || 0),
    Array.isArray(draft.licensePlates) ? draft.licensePlates.length : 0,
    Array.isArray(draft.reservationItems) ? draft.reservationItems.length : 0,
  );
  const mapSelectionTargetCount = Math.max(1, Math.min(5, requestedVehicleTotal || 1));
  const activeMapTargetIndex = Math.min(mapTargetIndex, mapSelectionTargetCount - 1);
  const draftItems = Array.isArray(draft.reservationItems) ? draft.reservationItems : [];
  const draftPlates = Array.isArray(draft.licensePlates) && draft.licensePlates.length
    ? draft.licensePlates : (draft.licensePlate ? [draft.licensePlate] : []);
  const mapSelectionTargets = Array.from({ length: mapSelectionTargetCount }, (_, index) => ({
    index,
    licensePlate: draftItems[index]?.licensePlate || draftPlates[index] || '',
    floorName: draftItems[index]?.floorName || (mapSelectionTargetCount === 1 ? draft.floorName : ''),
    slotCode: draftItems[index]?.slotCode || (mapSelectionTargetCount === 1 ? draft.slotCode : ''),
    startDate: draftItems[index]?.startDate || draft.startDate,
    endDate: draftItems[index]?.endDate || draft.endDate || draft.startDate,
    startTime: draftItems[index]?.startTime || draft.startTime,
    endTime: draftItems[index]?.endTime || draft.endTime,
  }));
  const activeMapTarget = mapSelectionTargets[activeMapTargetIndex];
  const previewMapItem = preview?.items?.[activeMapTargetIndex] || preview?.items?.[0] || null;
  const mapStartTime = String(previewMapItem?.startTime
    || toVietnamBookingIso(activeMapTarget?.startDate, activeMapTarget?.startTime) || '');
  const mapEndTime = String(previewMapItem?.endTime
    || toVietnamBookingIso(activeMapTarget?.endDate || activeMapTarget?.startDate, activeMapTarget?.endTime) || '');
  const mapRangeKey = mapStartTime && mapEndTime && new Date(mapEndTime) > new Date(mapStartTime)
    ? `${mapStartTime}/${mapEndTime}` : '';
  const showLiveMap = !mapRangeKey || liveMapView?.rangeKey === mapRangeKey;
  const hasMapFloor = Boolean(mapFloorId);
  const previewSelectedMapSlots = (preview?.items || []).map((item) => `${item.floorId}:${item.slotCode}`);
  const draftSelectedMapSlots = !previewSelectedMapSlots.length && Array.isArray(mapAvailableSlots)
    ? mapSelectionTargets.map((target) => mapAvailableSlots.find((slot) => (
      String(slot.slotCode || '').toUpperCase() === String(target.slotCode || '').toUpperCase()
      && (!target.floorName || sameLocationLabel(slot.floorName, target.floorName))
    ))).filter(Boolean).map((slot) => `${slot.floorId}:${slot.slotCode}`)
    : [];
  const selectedMapSlots = previewSelectedMapSlots.length
    ? previewSelectedMapSlots
    : draftSelectedMapSlots;
  const targetVehicle = vehicles.find((vehicle) => String(vehicle.licensePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase()
    === String(activeMapTarget?.licensePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase());
  const mapVehicleType = draft.vehicleType || targetVehicle?.vehicleType || targetVehicle?.type || 'car';
  const liveMapVehicleType = liveMapView?.rangeKey === mapRangeKey && typeof liveMapView.electricCar === 'boolean'
    ? (liveMapView.electricCar ? 'electric_car' : 'car')
    : mapVehicleType;

  const refreshLiveMap = useCallback(() => {
    if (liveMapRequestRef.current) return liveMapRequestRef.current;
    setLiveMapLoading(true);
    liveMapRequestRef.current = getLiveMapData().then((response) => {
      setLiveMapSlots(getLiveParkingSlots(response));
      setLiveMapError('');
      return response;
    }).catch((error) => {
      setLiveMapSlots(null);
      setLiveMapError('Unable to load the current parking status. Try refreshing the map.');
      throw error;
    }).finally(() => {
      liveMapRequestRef.current = null;
      setLiveMapLoading(false);
    });
    return liveMapRequestRef.current;
  }, []);

  const refreshMapAvailability = useCallback(async ({ silent = false } = {}) => {
    if (!mapStartTime || !mapEndTime || new Date(mapEndTime) <= new Date(mapStartTime)) {
      mapRequestRef.current += 1;
      setMapAvailableSlots(null);
      setMapError('');
      setMapLoading(false);
      return;
    }
    const request = ++mapRequestRef.current;
    if (!silent) setMapLoading(true);
    try {
      const response = await getAvailableBookingSlots({
        startTime: mapStartTime,
        endTime: mapEndTime,
        bookingSource: 'AI_QUICK',
      });
      if (request !== mapRequestRef.current) return;
      if (!response.ok) {
        setMapError(localizeAiBookingMessage(
          response.data?.message || 'Unable to load the availability map.',
          'en',
        ));
        return;
      }
      setMapAvailableSlots(response.data?.data?.slots || []);
      setMapError('');
    } catch {
      if (request === mapRequestRef.current) setMapError('Unable to update the live parking map.');
    } finally {
      if (request === mapRequestRef.current && !silent) setMapLoading(false);
    }
  }, [mapEndTime, mapStartTime]);

  useEffect(() => {
    if (!showLiveMap || !hasMapFloor) return;
    const refresh = () => { refreshLiveMap().catch(() => {}); };
    const initialTimer = window.setTimeout(refresh, 0);
    const intervalId = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refresh);
    };
  }, [refreshLiveMap, showLiveMap, hasMapFloor]);

  useEffect(() => {
    const selectedFloorId = previewMapItem?.floorId;
    if (selectedFloorId && onMapFloorSelect) onMapFloorSelect(selectedFloorId);
  }, [onMapFloorSelect, previewMapItem?.floorId]);

  useEffect(() => {
    const initialTimer = window.setTimeout(() => refreshMapAvailability(), 0);
    const refreshSilently = () => refreshMapAvailability({ silent: true });
    const intervalId = window.setInterval(refreshSilently, 15000);
    window.addEventListener('focus', refreshSilently);
    return () => {
      mapRequestRef.current += 1;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshSilently);
    };
  }, [refreshMapAvailability]);

  const setConversationPhase = (value) => { phaseRef.current = value; setPhase(value); };
  const expectsLicensePlateInput = (nextDraft = draftRef.current) => {
    const plates = Array.isArray(nextDraft?.licensePlates) ? nextDraft.licensePlates : [];
    return intentRef.current === 'CREATE_BOOKING'
      && (!nextDraft?.licensePlate
        || Number(nextDraft?.requestedVehicleCount || 0) > plates.length
        || Boolean(nextDraft?.pendingLicensePlate));
  };
  const updateLanguage = (value) => {
    const next = value === 'en' ? 'en' : 'vi';
    // eslint-disable-next-line react-hooks/immutability
    languageRef.current = next;
    setLanguage(next);
    if (draftRef.current?.__language !== next || draftRef.current?.__languageLocked !== false) {
      const nextDraft = { ...draftRef.current, __language: next, __languageLocked: false };
      draftRef.current = nextDraft;
      setDraft(nextDraft);
    }
    voiceSessionRef.current?.setLanguage(next);
    voiceSessionRef.current?.setExpectLicensePlate(expectsLicensePlateInput());
  };
  const syncAppLanguage = useEffectEvent((next) => updateLanguage(next));
  useEffect(() => {
    const timer = setTimeout(() => syncAppLanguage(initialLanguage), 0);
    return () => clearTimeout(timer);
  }, [initialLanguage]);

  const updateDraft = (value) => {
    const next = typeof value === 'function' ? value(draftRef.current) : value;
    draftRef.current = next;
    setDraft(next);
    voiceSessionRef.current?.setExpectLicensePlate(expectsLicensePlateInput(next));
  };
  const setAwaitingField = (field = '') => updateDraft((current) => {
    if (field) return { ...current, __awaitingField: field };
    const rest = { ...current };
    delete rest.__awaitingField;
    return rest;
  });
  const updatePreview = (value) => { previewRef.current = value; setPreview(value); };
  const rememberSlotSuggestion = (result) => {
    const suggestions = result?.suggestions || [];
    updateDraft((current) => {
      const rest = withoutPendingSlotSuggestion(current);
      return suggestions.length ? { ...rest, pendingSlotSuggestion: suggestions[0], pendingSlotSuggestions: suggestions } : rest;
    });
  };
  const rememberBookingConflict = (result) => {
    const conflict = result?.bookingConflicts?.[0] || null;
    updateDraft((current) => {
      const assistantContext = { ...(current.assistantContext || {}) };
      if (conflict) assistantContext.lastBookingConflict = conflict;
      else delete assistantContext.lastBookingConflict;
      return { ...current, assistantContext };
    });
  };
  const selectMapSlot = (slot, floorId) => {
    if (busyRef.current || !slot?.id) return;
    const selected = Array.isArray(mapAvailableSlots)
      ? mapAvailableSlots.find((item) => String(item.floorId) === String(floorId)
        && String(item.slotCode || '').toUpperCase() === String(slot.id).toUpperCase())
      : null;
    const floor = mapFloors.find((item) => String(item._id) === String(floorId));
    const floorName = selected?.floorName || floor?.name || '';
    const duplicatesAnotherVehicle = mapSelectionTargetCount > 1 && mapSelectionTargets.some((target) => (
      target.index !== activeMapTargetIndex
      && String(target.slotCode || '').toUpperCase() === String(slot.id).toUpperCase()
      && sameLocationLabel(target.floorName, floorName)
      && bookingTargetsOverlap(activeMapTarget, target)
    ));
    if (duplicatesAnotherVehicle) {
      setConflicts([`Space ${String(slot.id).toUpperCase()} is already selected for another vehicle. Please choose a different space.`]);
      return;
    }
    requestRef.current += 1;
    confirmationPendingRef.current = false;
    confirmationKeyRef.current = null;
    setConversationPhase('IDLE');
    updateDraft((current) => applyMapSlotSelectionToDraft(current, {
      floorName,
      slotCode: slot.id,
      sourceIndex: mapSelectionTargetCount > 1 ? activeMapTargetIndex : undefined,
    }));
    updatePreview(null);
    setConflicts([]);
    setAvailability(null);
    onMapFloorSelect?.(floorId);
  };
  const replaceMessages = (value) => {
    messagesRef.current = value;
    setMessages(value);
  };
  const appendMessage = (message) => {
    const next = [...messagesRef.current, {
      ...message,
      language: message.language || languageRef.current,
      content: message.content ?? message.text ?? '',
      createdAt: message.createdAt || new Date().toISOString(),
    }];
    messagesRef.current = next;
    setMessages(next);
  };
  const beginSession = () => {
    if (!clientSessionIdRef.current) clientSessionIdRef.current = newClientSessionId();
    if (!hasStartedRef.current) {
      hasStartedRef.current = true;
      setHasStarted(true);
    }
  };
  const buildSessionSnapshot = (status = 'ACTIVE') => createAiBookingSnapshot({
    clientSessionId: clientSessionIdRef.current,
    sessionId: sessionIdRef.current,
    messages: messagesRef.current.filter((message) => !message.pending),
    bookingDraft: { ...draftRef.current, __language: languageRef.current, __languageLocked: false, __confirmationKey: confirmationKeyRef.current },
    intent: intentRef.current,
    phase: phaseRef.current,
    preview: previewRef.current,
    status,
  });
  const saveSnapshot = (snapshot = buildSessionSnapshot()) => {
    lastSnapshotRef.current = snapshot;
    saveLocalAiBookingSession(ownerKeyRef.current, snapshot);
    setSessionSaving('saving');
    sessionQueueRef.current = sessionQueueRef.current.catch(() => null).then(async () => {
      const currentId = sessionIdRef.current;
      const response = currentId
        ? await updateAiBookingSession(currentId, snapshot)
        : await createAiBookingSession(snapshot);
      if (!response.ok || !response.data?.data) {
        setSessionSaving('offline');
        return null;
      }
      const saved = normalizeAiBookingSession(response.data.data);
      sessionIdRef.current = saved.sessionId;
      setSelectedHistoryId(saved.sessionId);
      upsertHistorySession(saved);
      const localSnapshot = { ...snapshot, sessionId: saved.sessionId, updatedAt: saved.updatedAt || snapshot.updatedAt };
      if (lastSnapshotRef.current?.status !== 'COMPLETED') {
        lastSnapshotRef.current = localSnapshot;
        saveLocalAiBookingSession(ownerKeyRef.current, localSnapshot);
        setSessionSaving('saved');
      }
      return saved;
    });
    return sessionQueueRef.current;
  };
  useEffect(() => { snapshotSaverRef.current = saveSnapshot; });
  const resumeVoiceIfReady = () => {
    if (!turnQueueRef.current?.busy && !busyRef.current && !handlingInputRef.current && !speechPendingRef.current && !speakingRef.current && pendingRepliesRef.current === 0) {
      voiceSessionRef.current?.resume();
    }
  };
  const speakAssistantText = (text, replyLanguage = languageRef.current) => {
    const fullText = String(text || '').trim();
    if (!fullText || turnQueueRef.current?.pendingCount > 0 || !voiceEnabledRef.current || !speakerRef.current) {
      resumeVoiceIfReady();
      return;
    }
    speechPendingRef.current = true;
    voiceSessionRef.current?.pause();
    setVoicePlaybackError('');
    speakerRef.current.speak(fullText, replyLanguage);
  };

  useEffect(() => {
    speakerRef.current = createAiBookingSpeaker(window, {
      onStart: () => {
        speakingRef.current = true;
        setSpeaking(true);
        voiceSessionRef.current?.pause();
      },
      onEnd: () => {
        speakingRef.current = false; speechPendingRef.current = pendingRepliesRef.current > 0;
        setSpeaking(false); resumeVoiceIfReady();
      },
      onError: (_error, replyLanguage) => {
        speakingRef.current = false; speechPendingRef.current = pendingRepliesRef.current > 0;
        setSpeaking(false);
        setVoicePlaybackError(replyLanguage === 'vi'
          ? 'Chưa phát được giọng đọc. Vui lòng kiểm tra âm thanh của trình duyệt.'
          : 'Speech playback failed. Please check your browser audio settings.');
        resumeVoiceIfReady();
      },
    });
    voiceSessionRef.current = createAutoLanguageVoiceSession(window, {
      transcribe: transcribeAiBookingVoice,
      onPreparingChange: setVoicePreparing,
      onTranscribingChange: setVoiceTranscribing,
      onTranscript: (text, recognizedLanguage) => {
        voiceHandlersRef.current.submitMessage?.(text, recognizedLanguage);
      },
      onClarification: (recognizedLanguage) => voiceHandlersRef.current.clarifySpeech?.(recognizedLanguage),
      onError: (message) => {
        setVoiceActive(voiceSessionRef.current?.isActive() || false);
        voiceHandlersRef.current.reportError?.(message, { inline: false });
      },
      onListeningChange: (value) => {
        setListening(value);
        if (value && !busyRef.current && !speakingRef.current) setConversationPhase('LISTENING');
        else if (!value && phaseRef.current === 'LISTENING') {
          setConversationPhase(confirmationPendingRef.current ? 'WAITING_CONFIRMATION' : 'IDLE');
        }
      },
    });
    voiceSessionRef.current?.setLanguage(languageRef.current);
    voiceSessionRef.current?.setExpectLicensePlate(expectsLicensePlateInput());
    return () => {
      conversationEpochRef.current += 1;
      requestRef.current += 1;
      voiceSessionRef.current?.stop();
      speakerRef.current?.cancel();
    };
  }, []);

  useEffect(() => { vehiclesRef.current = vehicles; }, [vehicles]);

  useEffect(() => {
    const expectsTime = ['startTime', 'endTime'].includes(draft.__awaitingField);
    voiceSessionRef.current?.setContextPhrases([
      ...vehicles.map((vehicle) => vehicle.licensePlate),
      ...services.map((service) => service.name),
      ...mapFloors.map((floor) => floor.name),
      ...(expectsTime ? ['gio sang', 'gio chieu', 'gio toi', 'gio ket thuc'] : []),
    ]);
  }, [draft.__awaitingField, mapFloors, services, vehicles]);

  useEffect(() => {
    let mounted = true;
    const request = getServices(true, { signal: globalThis.AbortSignal?.timeout?.(5000) });
    servicesRequestRef.current = request;
    request
      .then((res) => {
        if (mounted && res.ok && Array.isArray(res.data?.data)) {
          setServices(res.data.data);
          servicesRef.current = res.data.data;
        }
      })
      .catch(() => {})
      .finally(() => { if (servicesRequestRef.current === request) servicesRequestRef.current = null; });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setHistoryLoading(true);
      try {
        const response = await listAiBookingSessions({ search: historySearch, page: historyPage });
        if (cancelled) return;
        if (!response.ok) throw new Error(languageRef.current === 'vi' ? 'Không thể tải lịch sử. Vui lòng thử lại sau.' : 'Unable to load chat history. Please try again.');
        const data = response.data?.data || {};
        setHistoryItems((current) => historyPage === 1 ? data.items || [] : [...new Map([...current, ...(data.items || [])].map((item) => [item.sessionId, item])).values()]);
        setHistoryHasMore(Boolean(data.hasMore));
        setHistoryError('');
      } catch (caught) { if (!cancelled) setHistoryError(caught.message); }
      finally { if (!cancelled) setHistoryLoading(false); }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [historySearch, historyPage]);

  useEffect(() => {
    let cancelled = false;
    const loadSession = async () => {
      const ownerKey = ownerKeyRef.current;
      if (!ownerKey) {
        if (!cancelled) setSessionLoading(false);
        return;
      }
      const local = readLocalAiBookingSession(ownerKey);
      const pendingTerminal = ['COMPLETED', 'CANCELLED'].includes(local?.status) ? local : null;
      if (pendingTerminal?.sessionId) {
        const synced = pendingTerminal.status === 'COMPLETED'
          ? await completeAiBookingSession(pendingTerminal.sessionId, pendingTerminal)
          : await discardAiBookingSession(pendingTerminal.sessionId);
        if (synced.ok || synced.status === 404) {
          clearLocalAiBookingSession(undefined, ownerKey);
        }
      }
      const response = await getLatestAiBookingSession();
      if (cancelled) return;
      let backend = response.ok ? normalizeAiBookingSession(response.data?.data) : null;
      const normalizedLocal = local && !pendingTerminal
        ? normalizeAiBookingSession(local) : null;
      if (response.ok && !backend && normalizedLocal && ['DRAFT', 'ACTIVE'].includes(normalizedLocal.status)) {
        let synced = normalizedLocal.sessionId
          ? await updateAiBookingSession(normalizedLocal.sessionId, normalizedLocal)
          : await createAiBookingSession(normalizedLocal);
        if (synced.status === 404) synced = await createAiBookingSession(normalizedLocal);
        if (synced.ok && synced.data?.data) {
          backend = normalizeAiBookingSession(synced.data.data);
          saveLocalAiBookingSession(ownerKey, {
            ...normalizedLocal,
            sessionId: backend.sessionId,
            updatedAt: backend.updatedAt || normalizedLocal.updatedAt,
          });
        }
      }
      const candidate = pendingTerminal?.status === 'CANCELLED' ? null
        : chooseNewestAiBookingSession(backend, normalizedLocal || (pendingTerminal?.status === 'COMPLETED' ? normalizeAiBookingSession(pendingTerminal) : null));
      setResumeCandidate(candidate && !['COMPLETED', 'CANCELLED'].includes(candidate.status) ? candidate : null);
      if (candidate?.messages?.length && candidate.status !== 'CANCELLED') {
        replaceMessages(normalizeAiBookingSession(candidate).messages);
        setSelectedHistoryId(candidate.sessionId);
        setHistoryReadOnly(!['DRAFT', 'ACTIVE'].includes(candidate.status));
        if (['DRAFT', 'ACTIVE'].includes(candidate.status)) await resumeConversationRef.current?.(candidate);
      }
      setSessionLoading(false);
      if (!response.ok && normalizedLocal) setSessionSaving('offline');
    };
    loadSession();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!hasStarted || !hasStartedRef.current || navigatingRef.current || historyReadOnly || sessionLoading || replyPending) return;
    snapshotSaverRef.current?.(buildSessionSnapshot());
  }, [messages, draft, intent, phase, preview, hasStarted, historyReadOnly, sessionLoading, replyPending]);

  useEffect(() => {
    const conversation = conversationRef.current;
    const frame = window.requestAnimationFrame(() => { if (conversation) conversation.scrollTop = conversation.scrollHeight; });
    return () => window.cancelAnimationFrame(frame);
  }, [messages, busy, error, historyCollapsed, replyPending, voiceTranscribing]);

  const say = (text, { speak = true, responseIntent = intentRef.current, services } = {}) => {
    const replyLanguage = languageRef.current;
    const epoch = conversationEpochRef.current;
    const { text: localizedText, needsTranslation } = prepareAiBookingReply(text, replyLanguage);
    if (!needsTranslation) {
      appendMessage({ role: 'assistant', text: localizedText, speak, services, language: replyLanguage, intent: responseIntent, state: phaseRef.current });
      if (speak) speakAssistantText(localizedText, replyLanguage); else resumeVoiceIfReady();
      return Promise.resolve(localizedText);
    }
    const id = newClientSessionId();
    appendMessage({ id, role: 'assistant', text: '…', pending: true, services, language: replyLanguage, intent: responseIntent, state: phaseRef.current });
    pendingRepliesRef.current++; setReplyPending(true); speechPendingRef.current = true;
    const task = async () => {
      let output = replyLanguage === 'vi' ? 'Chưa thể tải câu trả lời bằng tiếng Việt. Vui lòng thử lại.' : 'Unable to display this reply in English. Please try again.';
      try {
        const response = await localizeAiBookingReply(text, replyLanguage);
        if (response.ok && response.data?.data?.text) output = response.data.data.text;
      } catch { /* Keep a clear fallback in the user's language. */ }
      if (epoch !== conversationEpochRef.current) return output;
      replaceMessages(messagesRef.current.map((message) => message.id === id ? { ...message, text: output, content: output, pending: false } : message));
      pendingRepliesRef.current--; setReplyPending(pendingRepliesRef.current > 0);
      speechPendingRef.current = pendingRepliesRef.current > 0;
      if (speak) speakAssistantText(output, replyLanguage); else resumeVoiceIfReady();
      return output;
    };
    replyQueueRef.current = replyQueueRef.current.catch(() => null).then(task);
    return replyQueueRef.current;
  };
  const reportError = (message, { inline = true } = {}) => {
    const source = message || 'Đã xảy ra lỗi. Vui lòng thử lại.';
    const { text, needsTranslation } = prepareAiBookingReply(source, languageRef.current);
    const epoch = conversationEpochRef.current;
    setError(!inline ? '' : needsTranslation
      ? (languageRef.current === 'vi' ? 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.' : 'Unable to complete this request. Please try again.') : text);
    setConversationPhase('ERROR');
    say(source).then((translated) => { if (inline && epoch === conversationEpochRef.current) setError(translated); });
  };
  const presentBookingPreview = async (checked, currentDraft, { prefix = '', services, vouchers, offer = true, includeSummary = true } = {}) => {
    const request = requestRef.current;
    const epoch = conversationEpochRef.current;
    if (checked.removedVoucherIndexes?.length) {
      currentDraft = removeAiBookingVouchers(currentDraft, checked.removedVoucherIndexes);
      updateDraft(currentDraft);
      const voucherNotice = languageRef.current === 'en'
        ? 'The previous voucher no longer meets the updated booking conditions, so it was removed.'
        : 'Mã giảm giá trước đó không còn đủ điều kiện sau khi cập nhật booking nên đã được gỡ bỏ.';
      prefix = [prefix, voucherNotice].filter(Boolean).join('\n');
    }
    const catalogTask = servicesRef.current.length
      ? Promise.resolve(servicesRef.current)
      : (servicesRequestRef.current || getServices(true, { signal: globalThis.AbortSignal?.timeout?.(5000) }))
        .then(response => response.ok && Array.isArray(response.data?.data) ? response.data.data : [])
        .catch(() => []);
    if (pendingAssistantActionRef.current?.type === 'APPLY_VOUCHER') {
      pendingAssistantActionRef.current = null; setPendingAssistantAction(null); setAssistantInfo(null);
      updateDraft((current) => ({ ...current, assistantContext: { ...(current.assistantContext || {}), pendingAction: null } }));
    }
    updatePreview(checked);
    confirmationKeyRef.current = crypto.randomUUID();
    confirmationPendingRef.current = true;
    setConversationPhase('WAITING_CONFIRMATION');
    let suggestion = null;
    let eligibilityMessage = '';
    if (offer) {
      try {
        if (!vouchers) {
          const inventory = await gateway.getMyVouchers('available');
          if (inventory.ok && Array.isArray(inventory.data?.data)) vouchers = inventory.data.data;
        }
        if (vouchers) {
          suggestion = await findAiBookingVoucherOffer(checked, currentDraft, gateway, { vouchers });
          if (!suggestion && !currentDraft.voucherId && !currentDraft.reservationItems?.some((item) => item.voucherId)) {
            eligibilityMessage = aiVoucherEligibilityMessage(checked, vouchers, languageRef.current);
          }
        }
      }
      catch { /* Voucher lookup must not block an otherwise valid booking. */ }
    }
    const catalog = activeAiBookingServices(await catalogTask);
    if (request !== requestRef.current || epoch !== conversationEpochRef.current || previewRef.current !== checked) return;
    if (catalog.length) { servicesRef.current = catalog; setServices(catalog); }
    if (suggestion) {
      const action = { ...suggestion, previewKey: confirmationKeyRef.current, checkoutOffered: true };
      pendingAssistantActionRef.current = action; setPendingAssistantAction(action);
      updateDraft((current) => ({ ...current, assistantContext: { ...(current.assistantContext || {}), pendingAction: action } }));
      setAssistantInfo({ intent: 'CHECK_VOUCHERS', intents: ['CHECK_VOUCHERS'], message: aiVoucherOfferMessage(action, languageRef.current, checked.items.length) });
    }
    const serviceOffer = createAiBookingServiceOffer(checked, draftRef.current, catalog, confirmationKeyRef.current, { pendingVoucher: Boolean(suggestion) });
    if (serviceOffer) updateDraft(current => withAiBookingServiceOffer(current, serviceOffer));
    else if (hasAiBookingServices(checked, draftRef.current) && draftRef.current.assistantContext?.serviceOffer) {
      updateDraft(current => withAiBookingServiceOffer(current, { status: 'done' }));
    }
    const summary = includeSummary ? bookingPreviewSummary(checked, currentDraft, languageRef.current, { askConfirmation: !suggestion && !serviceOffer }) : '';
    const serviceQuestion = serviceOffer ? aiBookingServiceOfferMessage(languageRef.current, { selecting: serviceOffer.status === 'selecting' }) : '';
    await say([prefix, summary, suggestion ? aiVoucherOfferMessage(suggestion, languageRef.current, checked.items.length) : eligibilityMessage, serviceQuestion].filter(Boolean).join('\n'), { services: serviceOffer ? catalog : services });
  };
  const cancelPreview = () => {
    if (pendingAssistantActionRef.current?.type === 'APPLY_VOUCHER') {
      pendingAssistantActionRef.current = null; setPendingAssistantAction(null); setAssistantInfo(null);
      updateDraft((current) => ({ ...current, assistantContext: { ...(current.assistantContext || {}), pendingAction: null } }));
    }
    updatePreview(null); setConflicts([]); setError('');
    updateDraft((current) => withoutPendingSlotSuggestion(current));
    confirmationPendingRef.current = false;
    confirmationKeyRef.current = null;
    setConversationPhase('IDLE');
    say('Đã hủy bản xem trước. Chưa có booking nào được tạo.');
  };
  const cancelExistingSelection = () => {
    setTarget(null); setActionQuote(null); setEdit(null);
    confirmationPendingRef.current = false;
    confirmationKeyRef.current = null;
    parkingContinuationRef.current = null;
    updateDraft(current => ({ ...current, assistantContext: {
      ...(current.assistantContext || {}), parkingContinuationPending: false,
    } }));
    confirmationKeyRef.current = null;
    setConversationPhase('IDLE');
    say('Đã dừng thao tác. Booking hiện tại chưa bị thay đổi.');
  };
  const clearResult = () => {
    parkingContinuationRef.current = null;
    confirmationPendingRef.current = false;
    updateDraft((current) => withoutPendingSlotSuggestion(current));
    updatePreview(null); setConflicts([]); setAvailability(null); setChoices([]); setTarget(null);
    setActionQuote(null); setEdit(null); setSuccess(null); setError(''); setManualSuggestion(false);
    setAssistantInfo(null); setPendingAssistantAction(null); pendingAssistantActionRef.current = null;
    confirmationKeyRef.current = null;
  };
  const prepareBookingPreview = (current = draftRef.current) =>
    prepareAiBooking(current, gateway, vehiclesRef.current, undefined, { offerContinuation: true });

  const presentParkingContinuation = async (result) => {
    clearResult();
    setConversationPhase('IDLE');
    const proposal = result.parkingContinuation;
    parkingContinuationRef.current = proposal ? { ...proposal, request: requestRef.current } : null;
    updateDraft(current => ({ ...current, assistantContext: {
      ...(current.assistantContext || {}), parkingContinuationPending: Boolean(proposal),
    } }));
    if (result.existingBooking) {
      const booking = result.existingBooking;
      await say(languageRef.current === 'en'
        ? `${booking.licensePlate} already has a booking for that time in space ${booking.parkingSlot}.`
        : `Xe ${booking.licensePlate} đã có lượt đặt trong khung giờ đó ở ô ${booking.parkingSlot}.`);
      return;
    }
    const { booking, direction, previousStart, previousEnd, start, end } = proposal;
    const startTime = vnParts(direction === 'PREPEND' ? previousStart : previousEnd);
    const endTime = vnParts(direction === 'PREPEND' ? start : end);
    const bookingDescription = languageRef.current === 'en'
      ? (booking.isCurrentlyParked
        ? `${booking.licensePlate} is still in the parking lot and has a reservation for space ${booking.parkingSlot}.`
        : `${booking.licensePlate} already has a paid reservation in space ${booking.parkingSlot}.`)
      : (booking.isCurrentlyParked
        ? `Xe ${booking.licensePlate} vẫn đang trong bãi và có lượt đặt ở ô ${booking.parkingSlot}.`
        : `Xe ${booking.licensePlate} đã có lượt đặt được thanh toán ở ô ${booking.parkingSlot}.`);
    if (direction === 'PREPEND') {
      await say(languageRef.current === 'en'
        ? `${bookingDescription} That booking starts at ${startTime.time} on ${startTime.date}. Would you like to join the earlier time to it, or make a new booking? Say "join times" or "new booking".`
        : `${bookingDescription} Booking bắt đầu lúc ${startTime.time} ngày ${startTime.date}. Bạn muốn nối thêm thời gian phía trước từ ${endTime.time} ngày ${endTime.date}, hay tạo lượt đặt riêng? Hãy nói "nối giờ" hoặc "đặt mới".`);
      return;
    }
    await say(languageRef.current === 'en'
      ? `${bookingDescription} That booking ends at ${startTime.time} on ${startTime.date}. Would you like to join the following time until ${endTime.time}, or make a new booking? Say “join times” or “new booking”.`
      : `${bookingDescription} Lượt đó kết thúc lúc ${startTime.time} ngày ${startTime.date}. Bạn muốn nối thêm thời gian đến ${endTime.time} ngày ${endTime.date}, hay tạo lượt đặt riêng? Hãy nói “nối giờ” hoặc “đặt mới”.`);
  };

  const selectParkingExtension = async (proposal) => {
    if (busyRef.current) return;
    const { booking, direction, previousStart, previousEnd, start, end } = proposal;
    const request = requestRef.current;
    const originalStart = vnParts(bookingStart(booking));
    const originalEnd = vnParts(booking.scheduledEnd || booking.endTime);
    const requestedStart = vnParts(start);
    const requestedEnd = vnParts(end);
    const prepend = direction === 'PREPEND';
    const extensionEdit = {
      startDate: prepend ? requestedStart.date : originalStart.date,
      startTime: prepend ? requestedStart.time : originalStart.time,
      endDate: prepend ? originalEnd.date : requestedEnd.date,
      endTime: prepend ? originalEnd.time : requestedEnd.time,
      expectedPreviousStart: previousStart,
      expectedPreviousEnd: previousEnd,
      operation: 'ADJACENT_MERGE',
      adjacentStart: start,
      adjacentEnd: end,
    };
    busyRef.current = true;
    setBusy(true);
    try {
      const quote = await prepareAiExistingAction('MODIFY_BOOKING', booking, gateway, extensionEdit);
      if (request !== requestRef.current) return;
      intentRef.current = 'MODIFY_BOOKING';
      setIntent('MODIFY_BOOKING');
      setTarget(booking);
      setEdit(extensionEdit);
      setActionQuote({ ...quote, editKey: JSON.stringify(extensionEdit) });
      confirmationKeyRef.current = newClientSessionId();
      confirmationPendingRef.current = true;
      setConversationPhase('WAITING_CONFIRMATION');
      const adjustment = languageRef.current === 'en'
        ? (quote.extraAmount > 0 ? `Additional fee ${money(quote.extraAmount)}.` : quote.refundAmount > 0 ? `Estimated refund ${money(quote.refundAmount)}.` : 'No price difference.')
        : (quote.extraAmount > 0 ? `Phí thêm ${money(quote.extraAmount)}.` : quote.refundAmount > 0 ? `Dự kiến hoàn ${money(quote.refundAmount)}.` : 'Không phát sinh chênh lệch.');
      if (prepend) {
        await say(languageRef.current === 'en'
          ? `Join the earlier time to booking ${booking.parkingSlot}, starting at ${requestedStart.time} on ${requestedStart.date}. ${adjustment} Say "confirm" to join or "new booking" to switch.`
          : `Bắt đầu booking ô ${booking.parkingSlot} sớm hơn từ ${requestedStart.time} ngày ${requestedStart.date}. ${adjustment} Hãy nói "đồng ý" để nối giờ hoặc "đặt mới" để chuyển lựa chọn.`);
      } else await say(languageRef.current === 'en'
        ? `Join the following time to booking ${booking.parkingSlot} until ${requestedEnd.time} on ${requestedEnd.date}. ${adjustment} Say “confirm” to join or “new booking” to switch.`
        : `Nối thêm thời gian cho booking ô ${booking.parkingSlot} đến ${requestedEnd.time} ngày ${requestedEnd.date}. ${adjustment} Hãy nói “đồng ý” để nối giờ hoặc “đặt mới” để chuyển lựa chọn.`);
    } catch (caught) {
      if (request !== requestRef.current) return;
      await say(languageRef.current === 'en'
        ? `I could not prepare the booking-time join. ${caught.message} Say “new booking” to check a separate booking.`
        : `Chưa thể nối giờ booking. ${caught.message} Bạn có thể nói “đặt mới” để kiểm tra lượt đặt riêng.`);
    } finally {
      busyRef.current = false;
      setBusy(false);
      resumeVoiceIfReady();
    }
  };
  const resetConversation = ({ keepMessages = false, keepLocal = false } = {}) => {
    setVoicePlaybackError('');
    if (!keepMessages) { turnQueueRef.current?.clear(); submittedLanguageRef.current = null; }
    conversationEpochRef.current++; pendingRepliesRef.current = 0; setReplyPending(false);
    requestRef.current += 1;
    clearResult();
    updateDraft({});
    updateLanguage(languageRef.current);
    intentRef.current = 'UNKNOWN';
    setIntent('UNKNOWN');
    updatePreview(null);
    setConversationPhase('IDLE');
    if (!keepMessages) replaceMessages([{ ...welcomeMessage, createdAt: new Date().toISOString() }]);
    sessionIdRef.current = '';
    clientSessionIdRef.current = '';
    hasStartedRef.current = false;
    setHasStarted(false);
    setResumeCandidate(null);
    setSessionSaving('idle');
    setSelectedHistoryId('');
    setHistoryReadOnly(false);
    if (!keepLocal) clearLocalAiBookingSession(undefined, ownerKeyRef.current);
  };
  const discardCurrentSession = async ({ keepMessages = false, candidateId = '' } = {}) => {
    setSessionSaving('saving');
    await sessionQueueRef.current.catch(() => null);
    const id = candidateId || sessionIdRef.current;
    const response = id ? await discardAiBookingSession(id) : { ok: true };
    const pendingDiscard = !response.ok && id
      ? { ...(lastSnapshotRef.current || buildSessionSnapshot()), sessionId: id, status: 'CANCELLED', updatedAt: new Date().toISOString() }
      : null;
    resetConversation({ keepMessages, keepLocal: Boolean(pendingDiscard) });
    if (pendingDiscard) saveLocalAiBookingSession(ownerKeyRef.current, pendingDiscard);
  };
  const stopChatAudio = () => {
    voiceSessionRef.current?.stop(); speakerRef.current?.cancel();
    speechPendingRef.current = false; speakingRef.current = false;
    setVoiceActive(false); setListening(false); setSpeaking(false);
  };
  const saveBeforeNavigation = async () => {
    await turnQueueRef.current?.whenIdle();
    await replyQueueRef.current.catch(() => null);
    if (hasStartedRef.current && !historyReadOnly) {
      const saved = await saveSnapshot();
      if (!saved) throw new Error(languageRef.current === 'vi' ? 'Chưa lưu được cuộc trò chuyện hiện tại. Vui lòng kiểm tra kết nối và thử lại.' : 'Your current conversation could not be saved. Please check your connection and try again.');
    } else await sessionQueueRef.current.catch(() => null);
  };
  const handleNewBooking = async () => {
    if (navigatingRef.current || busyRef.current || topUpLoading || showTopUpModal) return;
    navigatingRef.current = true; setSessionLoading(true); stopChatAudio();
    try {
      await saveBeforeNavigation();
      resetConversation(); setPrompt('');
      beginSession();
      await saveSnapshot();
    } catch (caught) { setHistoryError(caught.message); }
    finally { navigatingRef.current = false; setSessionLoading(false); }
  };
  const openHistoryChat = async (item) => {
    if (navigatingRef.current || item.sessionId === selectedHistoryId || busyRef.current || topUpLoading || showTopUpModal) return;
    navigatingRef.current = true; setSessionLoading(true); stopChatAudio();
    try {
      await saveBeforeNavigation();
      const response = await getAiBookingSession(item.sessionId);
      if (!response.ok || !response.data?.data) throw new Error(languageRef.current === 'vi' ? 'Không thể mở cuộc trò chuyện.' : 'Unable to open this conversation.');
      const restored = normalizeAiBookingSession(response.data.data);
      resetConversation(); setPrompt('');
      replaceMessages(restored.messages); setSelectedHistoryId(restored.sessionId);
      if (['DRAFT', 'ACTIVE'].includes(restored.status)) await continueBooking(restored);
      else { setHistoryReadOnly(true); setResumeCandidate(null); }
      setHistoryError('');
    } catch (caught) { setHistoryError(caught.message); }
    finally { navigatingRef.current = false; setSessionLoading(false); }
  };
  const renameHistoryChat = async (item, title) => {
    const response = await renameAiBookingSession(item.sessionId, title);
    if (!response.ok) throw new Error(languageRef.current === 'vi' ? 'Không thể đổi tên. Vui lòng thử lại.' : 'Unable to rename this conversation. Please try again.');
    upsertHistorySession(response.data?.data || { ...item, title });
  };
  const deleteHistoryChat = async (item) => {
    navigatingRef.current = true; setSessionLoading(true);
    try {
      await sessionQueueRef.current.catch(() => null);
      const response = await deleteAiBookingHistory(item.sessionId);
      if (!response.ok && response.status !== 404) throw new Error(languageRef.current === 'vi' ? 'Không thể xóa. Vui lòng thử lại.' : 'Unable to delete this conversation. Please try again.');
      const local = readLocalAiBookingSession(ownerKeyRef.current);
      if (local?.sessionId === item.sessionId) clearLocalAiBookingSession(undefined, ownerKeyRef.current);
      if (selectedHistoryId === item.sessionId || sessionIdRef.current === item.sessionId) {
        stopChatAudio(); resetConversation(); setPrompt('');
      }
      setHistoryItems((current) => current.filter((entry) => entry.sessionId !== item.sessionId));
    } finally { navigatingRef.current = false; setSessionLoading(false); }
  };
  const completeCurrentSession = async (completedIntent = intentRef.current) => {
    const epoch = conversationEpochRef.current;
    hasStartedRef.current = false;
    setHasStarted(false);
    await replyQueueRef.current.catch(() => null);
    if (epoch !== conversationEpochRef.current) return;
    const completedSnapshot = { ...buildSessionSnapshot('COMPLETED'), intent: completedIntent };
    setHistoryReadOnly(true);
    lastSnapshotRef.current = completedSnapshot;
    saveLocalAiBookingSession(ownerKeyRef.current, completedSnapshot);
    hasStartedRef.current = false;
    setHasStarted(false);
    setResumeCandidate(null);
    sessionQueueRef.current = sessionQueueRef.current.catch(() => null).then(async () => {
      const id = sessionIdRef.current;
      if (!id) {
        setSessionSaving('offline');
        return null;
      }
      const response = await completeAiBookingSession(id, completedSnapshot);
      if (response.ok) {
        clearLocalAiBookingSession(undefined, ownerKeyRef.current);
        setSessionSaving('saved');
        setHistoryReadOnly(true);
        upsertHistorySession(normalizeAiBookingSession(response.data?.data));
        return response.data?.data;
      }
      setSessionSaving('offline');
      return null;
    });
    return sessionQueueRef.current;
  };
  const continueBooking = async (candidate) => {
    const restored = normalizeAiBookingSession(candidate?.bookingDraft ? candidate : resumeCandidate);
    if (!restored || restored.status === 'EXPIRED') return;
    setHistoryReadOnly(false);
    setSelectedHistoryId(restored.sessionId);
    const restoredLanguage = restored.bookingDraft?.__language === 'vi' ? 'vi' : 'en';
    const restoredMessages = restored.messages?.length
      ? restored.messages
      : [{ ...welcomeMessage, createdAt: new Date().toISOString() }];
    replaceMessages(restoredMessages);
    updateDraft(restored.bookingDraft || {});
    updateLanguage(restoredLanguage);
    intentRef.current = restored.intent || 'UNKNOWN';
    setIntent(intentRef.current);
    sessionIdRef.current = restored.sessionId || '';
    clientSessionIdRef.current = restored.clientSessionId || newClientSessionId();
    hasStartedRef.current = true;
    setHasStarted(true);
    setResumeCandidate(null);
    clearResult();
    if (restored.bookingDraft?.assistantContext?.parkingContinuationPending) {
      await refreshPreview();
      return;
    }
    const restoredAction = restored.bookingDraft?.assistantContext?.pendingAction;
    if (isReadyAssistantAction(restoredAction)) {
      const lastReply = [...restoredMessages].reverse().find((message) => message.role === 'assistant');
      pendingAssistantActionRef.current = restoredAction;
      setPendingAssistantAction(restoredAction);
      setAssistantInfo({
        intent: restoredAction.type,
        intents: [restoredAction.type],
        message: lastReply?.text || lastReply?.content || (languageRef.current === 'vi'
          ? 'Hãy xác nhận để thực hiện thao tác.'
          : 'Please confirm to continue with this action.'),
      });
      confirmationPendingRef.current = true;
      setConversationPhase('WAITING_CONFIRMATION');
      return;
    }
    const needsConfirmation = ['CONFIRM_BOOKING', 'PAYMENT'].includes(restored.currentStep);
    setConversationPhase(needsConfirmation ? 'PROCESSING' : 'IDLE');
    if (!needsConfirmation || restored.intent !== 'CREATE_BOOKING') return;

    busyRef.current = true;
    setBusy(true);
    try {
      const checked = await prepareBookingPreview(restored.bookingDraft || {});
      if (checked.parkingContinuation || checked.existingBooking) await presentParkingContinuation(checked);
      else if (checked.items) {
        rememberSlotSuggestion(null);
        updatePreview(checked);
        confirmationKeyRef.current = restored.bookingDraft?.__confirmationKey || newClientSessionId();
        confirmationPendingRef.current = true;
        setConversationPhase('WAITING_CONFIRMATION');
        if (restoredAction?.type === 'APPLY_VOUCHER') await presentBookingPreview(checked, restored.bookingDraft);
      } else {
        rememberSlotSuggestion(checked);
        setConflicts(checked.conflicts || []);
        setConversationPhase('IDLE');
        if (checked.vipPlateRequired) askForAnotherPlate(checked.vipPlateRequired);
        else if (checked.missing || checked.conflicts) {
          if (checked.missing) setAwaitingField(checked.awaitingField);
          say((checked.missing || checked.conflicts).join('\n'));
        }
      }
    } catch (caught) {
      reportError(caught.message || 'Không thể kiểm tra lại chỗ. Dữ liệu hội thoại vẫn được giữ.');
    } finally {
      busyRef.current = false;
      setBusy(false);
      resumeVoiceIfReady();
    }
  };
  useEffect(() => { resumeConversationRef.current = continueBooking; });
  const askForAnotherPlate = (plate) => {
    const blocked = String(plate || draftRef.current.licensePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    updatePreview(null); setConflicts([]); setError(''); confirmationPendingRef.current = false;
    confirmationKeyRef.current = null;
    updateDraft((current) => {
      const remaining = [...new Set((current.licensePlates || [])
        .map((value) => String(value).replace(/[^A-Z0-9]/gi, '').toUpperCase())
        .filter((value) => value && value !== blocked))];
      const reservationItems = Array.isArray(current.reservationItems)
        ? current.reservationItems.map((item) => (
          String(item?.licensePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase() === blocked
            ? { ...item, vehicleId: '', licensePlate: '' } : item
        ))
        : current.reservationItems;
      return {
        ...current, vehicleId: '', licensePlate: remaining[0] || '', licensePlates: remaining,
        reservationItems, blockedVipPlate: blocked,
      };
    });
    setConversationPhase('IDLE');
    say(vipPlatePrompt(blocked, languageRef.current));
  };

  const cancelAssistantAction = async () => {
    const voucherAction = pendingAssistantActionRef.current?.type === 'APPLY_VOUCHER' ? pendingAssistantActionRef.current : null;
    pendingAssistantActionRef.current = null;
    setPendingAssistantAction(null);
    confirmationPendingRef.current = Boolean(voucherAction && previewRef.current);
    updateDraft((current) => ({
      ...current,
      assistantContext: { ...(current.assistantContext || {}), pendingAction: null,
        ...(voucherAction ? { declinedVoucherIds: [...new Set([...(current.assistantContext?.declinedVoucherIds || []), voucherAction.voucherId])] } : {}),
      },
    }));
    setConversationPhase(voucherAction && previewRef.current ? 'WAITING_CONFIRMATION' : 'IDLE');
    if (voucherAction) {
      setAssistantInfo(null);
      if (previewRef.current) await presentBookingPreview(previewRef.current, draftRef.current, {
        offer: false,
        prefix: languageRef.current === 'en' ? 'Okay, I will keep this booking without applying the voucher.' : 'Được, mình giữ booking và không áp dụng mã giảm giá.',
      });
    } else say('Đã hủy thao tác. Chưa có dữ liệu nào được thay đổi.');
  };

  const vehicleActionError = (response, fallback) => {
    const validation = response?.data?.errors?.map((item) => item.msg).filter(Boolean).join(' ');
    if (validation) return validation;
    if (response?.data?.code === 'VEHICLE_LIMIT_REACHED') return 'Tài khoản đã đạt giới hạn số xe được đăng ký.';
    if (response?.data?.code === 'VEHICLE_ACTIVE_SESSION') return 'Xe đang ở trong bãi. Hãy cho xe ra bãi trước khi xóa.';
    if (response?.data?.code === 'VEHICLE_ACTIVE_BOOKING') return 'Xe có booking đang hoạt động hoặc sắp tới. Hãy hoàn tất hoặc hủy booking trước khi xóa.';
    const message = response?.data?.message || fallback;
    if (/already registered/i.test(message)) return 'Biển số này đã được đăng ký.';
    if (/not found/i.test(message)) return 'Không tìm thấy xe trong tài khoản.';
    return localizeAiBookingMessage(message);
  };

  const confirmAssistantAction = async ({ bookWithVoucher = false } = {}) => {
    const action = pendingAssistantActionRef.current;
    if (!action || busyRef.current) return;
    if (action.type === 'APPLY_VOUCHER') {
      const offeredPreview = previewRef.current;
      const epoch = conversationEpochRef.current;
      let checkoutReady = false;
      pendingAssistantActionRef.current = null; setPendingAssistantAction(null); setAssistantInfo(null);
      updateDraft((current) => ({ ...current, assistantContext: { ...(current.assistantContext || {}), pendingAction: null } }));
      if (!isAiVoucherOfferCurrent(action, previewRef.current, confirmationKeyRef.current)) {
        clearResult();
        setConversationPhase('IDLE');
        await say(languageRef.current === 'en' ? 'Please check the latest booking price before selecting a voucher.' : 'Vui lòng kiểm tra lại giá booking mới nhất trước khi chọn mã giảm giá.');
        return;
      }
      const withoutVoucher = draftRef.current;
      const withVoucher = applyAiVoucherToDraft(withoutVoucher, action);
      // Revalidate the actual quote. No hold, payment or voucher consumption.
      busyRef.current = true; setBusy(true);
      try {
        const checked = await prepareAiBooking(withVoucher, gateway, vehiclesRef.current);
        if (epoch !== conversationEpochRef.current || previewRef.current !== offeredPreview) return;
        if (!checked.items || checked.removedVoucherIndexes?.length) {
          clearResult();
          setConversationPhase('IDLE');
          await say(languageRef.current === 'en' ? 'This voucher can no longer be applied. Please check the booking again.' : 'Mã giảm giá hiện không thể áp dụng. Vui lòng kiểm tra lại booking.');
          return;
        }
        updateDraft(withVoucher);
        checkoutReady = bookWithVoucher && action.checkoutOffered && matchesAiVoucherCheckout(offeredPreview, action, checked);
        if (checkoutReady) updatePreview(checked);
        else await presentBookingPreview(checked, withVoucher, { offer: false, prefix: languageRef.current === 'en'
          ? `Selected voucher ${action.voucherName}. The booking has not been created.`
          : `Đã chọn mã ${action.voucherName}. Chưa tạo booking.` });
      } catch (caught) {
        if (epoch !== conversationEpochRef.current) return;
        updateDraft(withoutVoucher);
        clearResult();
        setConversationPhase('IDLE');
        reportError(caught.message);
      } finally { busyRef.current = false; setBusy(false); resumeVoiceIfReady(); }
      if (checkoutReady) await confirmCreation();
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setConversationPhase('CONFIRMING');
    voiceSessionRef.current?.pause();
    try {
      let response;
      if (action.type === 'ADD_VEHICLE') {
        response = await addVehicle({
          licensePlate: action.licensePlate,
          vehicleType: action.vehicleType,
          brand: action.brand,
          model: action.model || '', color: action.color || '', nickname: action.nickname || '',
        });
      } else if (action.type === 'UPDATE_VEHICLE') {
        response = await updateVehicle(action.vehicleId, action.changes || {});
      } else if (action.type === 'REMOVE_VEHICLE') {
        response = await deleteVehicle(action.vehicleId);
      } else throw new Error('Thao tác xe không hợp lệ.');
      if (!response.ok) throw new Error(vehicleActionError(response, 'Không thể cập nhật xe.'));
      pendingAssistantActionRef.current = null;
      setPendingAssistantAction(null);
      confirmationPendingRef.current = false;
      updateDraft((current) => ({
        ...current,
        assistantContext: { ...(current.assistantContext || {}), pendingAction: null },
      }));
      if (onVehiclesChanged) await onVehiclesChanged();
      setConversationPhase('IDLE');
      const verb = languageRef.current === 'vi'
        ? (action.type === 'ADD_VEHICLE' ? 'Đã gửi xe để xét duyệt'
          : action.type === 'REMOVE_VEHICLE' ? 'Đã xóa xe' : 'Đã cập nhật xe')
        : (action.type === 'ADD_VEHICLE' ? 'Submitted vehicle for approval'
          : action.type === 'REMOVE_VEHICLE' ? 'Removed vehicle' : 'Updated vehicle');
      say(`${verb} ${action.licensePlate}.`);
    } catch (caught) {
      reportError(caught.message);
    } finally {
      busyRef.current = false;
      setBusy(false);
      resumeVoiceIfReady();
    }
  };

  const findTargetBookings = async (nextIntent, nextDraft) => {
    const bookings = await findAiActionBookings(nextIntent, nextDraft, gateway);
    if (!bookings.length) {
      say(languageRef.current === 'vi'
        ? 'Mình không tìm thấy booking phù hợp trong tài khoản của bạn. Hãy kiểm tra ngày hoặc biển số.'
        : 'I could not find a matching booking in your account. Please check the date or license plate.');
      return;
    }
    if (nextIntent === 'VIEW_BOOKING') {
      setChoices(bookings.slice(0, 10));
      say(languageRef.current === 'vi'
        ? `Bạn có ${bookings.length} booking phù hợp. Chọn một booking bên phải để xem chi tiết.`
        : `You have ${bookings.length} matching bookings. Select one on the right to view its details.`);
      return;
    }
    setChoices(bookings);
    say(languageRef.current === 'vi'
      ? (bookings.length === 1 ? 'Mình đã tìm thấy booking. Hãy xem kỹ trước khi tiếp tục.' : 'Có nhiều booking phù hợp. Hãy chọn đúng booking cần thao tác.')
      : (bookings.length === 1 ? 'I found the booking. Please review it before continuing.' : 'I found multiple matching bookings. Please select the correct one.'));
    if (bookings.length === 1) await selectTarget(bookings[0], nextIntent, nextDraft);
  };

  const selectTarget = async (booking, nextIntent = intent, nextDraft = draft) => {
    setTarget(booking);
    setError('');
    setActionQuote(null);
    if (nextIntent === 'CANCEL_BOOKING') {
      setActionQuote(await prepareAiExistingAction(nextIntent, booking, gateway));
    }
    if (nextIntent === 'MODIFY_BOOKING') {
      const start = vnParts(bookingStart(booking));
      const end = vnParts(bookingEnd(booking));
      setEdit({
        startDate: booking.status === 'PAID' ? nextDraft.startDate || start.date : start.date,
        startTime: booking.status === 'PAID' ? nextDraft.startTime || start.time : start.time,
        endDate: nextDraft.endDate || end.date,
        endTime: nextDraft.endTime || end.time,
      });
    }
    if (['CANCEL_BOOKING', 'MODIFY_BOOKING'].includes(nextIntent)) {
      confirmationPendingRef.current = true;
      setConversationPhase('WAITING_CONFIRMATION');
    }
  };

  const confirmationContext = () => ({
    ready: !busyRef.current && pendingRepliesRef.current === 0 && (confirmationPendingRef.current || Boolean(pendingAssistantActionRef.current)),
    key: confirmationKeyRef.current || (pendingAssistantActionRef.current
      ? JSON.stringify(pendingAssistantActionRef.current)
      : target ? JSON.stringify({ target, edit, actionQuote, intent: intentRef.current }) : ''),
  });
  const submitMessage = (spokenText, spokenLanguage) => {
    const displayedText = String(spokenText ?? prompt).trim();
    if (!displayedText || sessionLoading || historyReadOnly || navigatingRef.current) return;
    const turnLanguage = resolveBookingTurnLanguage(displayedText, submittedLanguageRef.current || languageRef.current, spokenLanguage);
    submittedLanguageRef.current = turnLanguage;
    const id = newClientSessionId();
    appendMessage({ id, role: 'user', text: displayedText, language: turnLanguage });
    setPrompt('');
    const confirmation = confirmationContext();
    confirmation.ready = confirmation.ready && !turnQueueRef.current?.busy;
    const queued = turnQueueRef.current?.enqueue({
      id, text: displayedText, language: turnLanguage, confirmation,
      continuationKey: turnQueueRef.current?.busy ? null : parkingContinuationRef.current?.key,
    });
    voiceSessionRef.current?.pause(); speakerRef.current?.cancel();
    speechPendingRef.current = pendingRepliesRef.current > 0; speakingRef.current = false; setSpeaking(false);
    return queued;
  };
  const processMessage = async (turn) => {
    const displayedText = turn.text;
    const requestedLanguage = detectRequestedConversationLanguage(displayedText);
    updateLanguage(turn.language);
    if (historyReadOnly) {
      await say(turn.language === 'vi' ? 'Cuộc trò chuyện này đã hoàn tất. Vui lòng tạo chat mới để tiếp tục.' : 'This conversation is complete. Please start a new chat to continue.');
      return;
    }
    if (bookingRestriction?.blocked) {
      const allowedInquiryRegex = /\b(ví|balance|xe của tôi|my vehicle|danh sách xe|giao dịch|transaction|hủy|cancel)\b/i;
      if (!allowedInquiryRegex.test(displayedText)) {
        const notice = languageRef.current === 'en'
          ? 'New bookings are restricted for this account. Please contact support.'
          : 'Tài khoản này đang bị hạn chế tạo lượt đặt chỗ mới. Bạn vui lòng liên hệ hỗ trợ.';
        setError(notice);
        updatePreview(null);
        confirmationPendingRef.current = false;
        confirmationKeyRef.current = null;
        setConversationPhase('IDLE');
        await say(notice);
        return;
      }
    }
    beginSession();
    let text = resolveContextualVehicleReply(
      displayedText, vehiclesRef.current, draftRef.current, languageRef.current,
    );
    if (requestedLanguage && isLanguageOnlyRequest(displayedText)) {
      say(requestedLanguage === 'en' ? 'I will reply in English.' : '\u004d\u00ecnh s\u1ebd tr\u1ea3 l\u1eddi b\u1eb1ng ti\u1ebfng Vi\u1ec7t.');
      return;
    }
    handlingInputRef.current = true;
    voiceSessionRef.current?.pause();
    speakerRef.current?.cancel();
    const pendingContinuation = parkingContinuationRef.current;
    const continuation = pendingContinuation?.request === requestRef.current ? pendingContinuation : null;
    const continuationReply = continuation ? routeParkingContinuationReply(text) : 'other';
    const hasExtensionQuote = Boolean(target && edit?.expectedPreviousEnd && confirmationPendingRef.current);
    if (continuation && (continuationReply === 'new' || (!hasExtensionQuote && continuationReply !== 'other'))) {
      handlingInputRef.current = false;
      if (continuationReply === 'clarify' || turn.continuationKey !== continuation.key) {
        await say(languageRef.current === 'en' ? 'Please choose “join times” or “new booking”.' : 'Bạn muốn nối giờ hay đặt mới? Hãy nói “nối giờ” hoặc “đặt mới”.');
      } else if (continuationReply === 'extend') {
        await selectParkingExtension(continuation);
      } else {
        updateDraft(current => ({ ...current, assistantContext: {
          ...(current.assistantContext || {}), newBookingContinuationKey: continuation.key, parkingContinuationPending: false,
        } }));
        await refreshPreview({ separateBooking: true });
      }
      resumeVoiceIfReady();
      return;
    }
    const hasPendingServiceSelection = Boolean(draftRef.current.assistantContext?.pendingServiceSelection);
    const contextRoute = routeBookingReply(confirmationPendingRef.current ? 'WAITING_CONFIRMATION' : phaseRef.current, text, {
      hasSlotSuggestion: bookingSlotSuggestions(draftRef.current).length > 0,
      hasPendingServiceSelection,
      hasBookingContext: Boolean(draftRef.current.startDate || draftRef.current.licensePlate || draftRef.current.licensePlates?.length || draftRef.current.reservationItems?.length),
      readyCreation: confirmationPendingRef.current && Boolean(previewRef.current?.items?.length)
        && (!pendingAssistantActionRef.current || pendingAssistantActionRef.current.type === 'APPLY_VOUCHER')
        && !['CANCEL_BOOKING', 'MODIFY_BOOKING'].includes(intentRef.current),
    });
    const isQuestion = /\?\s*$/.test(text);
    const voucherReply = pendingAssistantActionRef.current?.type === 'APPLY_VOUCHER' ? (isQuestion ? 'other' : routeAiVoucherOfferReply(text)) : null;
    const pendingServiceOffer = draftRef.current.assistantContext?.serviceOffer;
    const serviceOfferCurrent = !pendingAssistantActionRef.current && !hasPendingServiceSelection
      && isAiBookingServiceOfferCurrent(pendingServiceOffer, previewRef.current, confirmationKeyRef.current);
    const namedService = serviceOfferCurrent ? resolveAiBookingServiceNameReply(text, pendingServiceOffer, servicesRef.current) : null;
    const serviceReply = serviceOfferCurrent && !isQuestion ? routeAiBookingServiceOfferReply(text) : 'other';
    const confirmBooking = contextRoute === 'confirm_booking' && (serviceReply !== 'accept' || pendingServiceOffer.checkoutOffered);
    if (namedService) text = `${languageRef.current === 'en' ? 'add service' : 'thêm dịch vụ'} ${namedService.name}`;
    const route = hasExtensionQuote && (continuationReply === 'extend' || continuationReply === 'clarify') ? 'confirm'
      : contextRoute === 'recall_context' || confirmBooking ? contextRoute : namedService ? 'interpret' : serviceReply === 'accept' ? 'choose_service' : serviceReply === 'decline' ? 'skip_services'
      : voucherReply === 'accept' ? 'confirm' : voucherReply === 'decline' ? 'cancel'
      : voucherReply === 'other' && routeAssistantActionReply(text) === 'confirm' ? 'clarify_voucher' : pendingAssistantActionRef.current
      ? routeAssistantActionReply(text)
      : contextRoute;
    if (route !== 'interpret') {
      if (phaseRef.current === 'LISTENING') setConversationPhase(confirmationPendingRef.current ? 'WAITING_CONFIRMATION' : 'IDLE');
      if (route === 'choose_service') {
        handlingInputRef.current = false;
        updateDraft(current => withAiBookingServiceOffer(current, { ...pendingServiceOffer, status: 'selecting' }));
        await say(aiBookingServiceOfferMessage(languageRef.current, { selecting: true }), {
          services: activeAiBookingServices(servicesRef.current).filter(service => pendingServiceOffer.serviceIds.includes(String(service._id))),
        });
      }
      else if (route === 'skip_services') {
        handlingInputRef.current = false;
        updateDraft(current => withAiBookingServiceOffer(current, { status: 'declined' }));
        await presentBookingPreview(previewRef.current, draftRef.current, { offer: false,
          prefix: languageRef.current === 'en' ? 'Okay, I will keep your booking without extra services.' : 'Được, mình giữ nguyên lượt đặt chỗ và không thêm dịch vụ.',
        });
      }
      else if (route === 'confirm' || route === 'confirm_booking') {
        handlingInputRef.current = false;
        if (!mayConfirmQueuedBooking(turn.confirmation, confirmationContext())) {
          await say(languageRef.current === 'en'
            ? 'Please review the latest details and confirm again. Your earlier confirmation was not applied because the request was still processing or has changed.'
            : 'Vui lòng xem lại thông tin mới nhất rồi xác nhận lại. Xác nhận trước đó chưa được áp dụng vì yêu cầu vẫn đang xử lý hoặc đã thay đổi.');
        }
        else if (pendingAssistantActionRef.current) await confirmAssistantAction({ bookWithVoucher: route === 'confirm_booking' });
        else if (target && ['CANCEL_BOOKING', 'MODIFY_BOOKING'].includes(intentRef.current)) await confirmExistingAction();
        else await confirmCreation();
      }
      else if (route === 'clarify_voucher') {
        say(clarifyAiVoucherOffer(languageRef.current));
      }
      else if (route === 'recall_context') {
        handlingInputRef.current = false;
        await say(bookingContextSummary(draftRef.current, languageRef.current));
      }
      else if (route === 'continue_context') {
        handlingInputRef.current = false;
        await refreshPreview();
      }
      else if (route === 'accept_suggestion') {
        const suggestions = bookingSlotSuggestions(draftRef.current);
        updateDraft((current) => applySlotSuggestionToDraft(current, suggestions));
        handlingInputRef.current = false;
        say(languageRef.current === 'en'
          ? `Okay, I will recheck the suggested spaces: ${suggestions.map((item) => item.slotCode).join(', ')}. Your vehicles, schedules and services are kept.`
          : `Được, mình sẽ kiểm tra lại các ô gợi ý: ${suggestions.map((item) => item.slotCode).join(', ')}. Mình giữ nguyên các xe, ngày giờ và dịch vụ.`);
        await refreshPreview();
      }
      else if (route === 'top_up') {
        handlingInputRef.current = false;
        const currentPreview = previewRef.current;
        const shortfall = Math.max(Number(currentPreview?.total || 0) - Number(currentPreview?.walletBalance || 0), 0);
        if (shortfall > 0) await startTopUpForShortfall(shortfall);
        else say('Số dư ví hiện đã đủ cho booking này. Hãy nói “Đặt” hoặc “Đồng ý” để xác nhận.');
      }
      else if (route === 'view_vip_packages') {
        handlingInputRef.current = false;
        setShowVipModal(true);
        say(languageRef.current === 'en'
          ? 'I have opened the VIP packages window for you to review benefits and rates. You can also say “Confirm” anytime to proceed with this booking.'
          : 'Mình đã mở bảng Gói VIP để bạn xem đúng quyền lợi, điều kiện và giá của từng gói. Bạn vẫn có thể nói “Đặt” để tiếp tục booking hiện tại.');
      }
      else if (route === 'pricing_info') {
        handlingInputRef.current = false;
        const response = await getPricingConfig();
        const config = response.ok ? response.data?.data : null;
        if (!config) {
          say(languageRef.current === 'en'
            ? 'I cannot load the current parking rates right now. Please try again shortly or enter a schedule to receive an exact quote.'
            : 'Mình chưa tải được bảng giá đang áp dụng. Bạn hãy thử lại sau hoặc nhập ngày giờ để hệ thống báo giá chính xác.');
        } else {
          const blocks = (config.timeBlocks || []).map((block) => (
            languageRef.current === 'en'
              ? `${String(block.startHour).padStart(2, '0')}:00–${String(block.endHour).padStart(2, '0')}: ${money(block.price)}/hour`
              : `${String(block.startHour).padStart(2, '0')}:00–${String(block.endHour).padStart(2, '0')}: ${money(block.price)}/giờ`
          ));
          const caps = languageRef.current === 'en' ? [
            Number(config.cap12h) > 0 ? `12 hours: maximum ${money(config.cap12h)}` : '',
            Number(config.cap24h) > 0 ? `24 hours: maximum ${money(config.cap24h)}` : '',
          ].filter(Boolean) : [
            Number(config.cap12h) > 0 ? `12 giờ: tối đa ${money(config.cap12h)}` : '',
            Number(config.cap24h) > 0 ? `24 giờ: tối đa ${money(config.cap24h)}` : '',
          ].filter(Boolean);
          const hasAdjustments = (config.pricePolicies || []).some((policy) => policy?.isActive)
            || config.dayNightPricing?.day?.isActive || config.dayNightPricing?.night?.isActive;
          const adjustmentNote = hasAdjustments
            ? '\nMức điều chỉnh theo ngày/khung giờ sẽ được áp dụng tự động trong báo giá.' : '';
          say(languageRef.current === 'en'
            ? `Current hourly rates:\n${blocks.join('\n')}${caps.length ? `\nCaps: ${caps.join('; ')}` : ''}${hasAdjustments ? '\nActive date/time adjustments are applied automatically to your quote.' : ''}`
            : `Bảng giá hiện đang áp dụng:\n${blocks.join('\n')}${caps.length ? `\n${caps.join('; ')}` : ''}${adjustmentNote}`);
        }
      }
      else if (route === 'service_info') {
        handlingInputRef.current = false;
        let list = servicesRef.current;
        if (!list || !list.length) {
          try {
            const res = await (servicesRequestRef.current || getServices(true));
            if (res.ok && Array.isArray(res.data?.data)) {
              list = res.data.data;
              setServices(list);
              servicesRef.current = list;
            }
          } catch {
            list = [];
          }
        }
        if (list && list.length > 0) {
          const serviceLines = list.map((s) => `• ${s.name}: ${money(s.price)} (${s.timeCost || 30} ${languageRef.current === 'en' ? 'minutes' : 'phút'})`).join('\n');
          const replyText = languageRef.current === 'en'
            ? `VALO offers the following vehicle care services:\n${serviceLines}\n\nYou can click on any service below or type its name (e.g. “Car wash”) to add it to your booking.`
            : `VALO hiện có các dịch vụ chăm sóc xe sau:\n${serviceLines}\n\nBạn có thể nhấn trực tiếp vào các nút dịch vụ bên dưới hoặc nói/nhắn tên dịch vụ (ví dụ: “Rửa xe”) để thêm vào đơn đặt chỗ.`;

          say(replyText, { services: list });
        } else {
          say(languageRef.current === 'en'
            ? 'I cannot load the currently available services. Please try again shortly.'
            : 'Mình chưa tải được danh sách dịch vụ đang hoạt động. Bạn hãy thử lại sau ít phút.');
        }
      }
      else if (route === 'peak_times_info') {
        handlingInputRef.current = false;
        say(languageRef.current === 'en'
          ? 'Parking demand changes with live and forecast data. Please check the 24-hour occupancy forecast below the parking map for the selected date.'
          : 'Mật độ bãi thay đổi theo dữ liệu thực tế và ngày bạn chọn. Bạn hãy xem biểu đồ dự báo mật độ 24 giờ bên dưới bản đồ để biết khung giờ dự kiến đông nhất.');
      }
      else if (route === 'help') {
        handlingInputRef.current = false;
        say(languageRef.current === 'en'
          ? 'I can create, edit or cancel a booking; check spaces, vehicle location and parking fees; and show your vehicles, wallet, transactions, extra services, policies and VIP packages. What would you like help with?'
          : 'Mình có thể đặt, sửa hoặc hủy booking; kiểm tra chỗ trống, vị trí xe và phí đỗ; xem xe, ví, giao dịch, dịch vụ, chính sách và các gói VIP. Bạn muốn hỗ trợ nội dung nào?');
      }
      else if (route === 'greeting') {
        handlingInputRef.current = false;
        say(languageRef.current === 'en'
          ? 'Hello! I can help with parking bookings, spaces, vehicles, fees, services and VIP packages. What would you like to do?'
          : 'Chào bạn! Mình có thể hỗ trợ booking, chỗ trống, xe, phí đỗ, dịch vụ và các gói VIP. Bạn muốn làm gì?');
      }
      else if (route === 'thanks') {
        handlingInputRef.current = false;
        const stillWaiting = confirmationPendingRef.current;
        say(languageRef.current === 'en'
          ? `You are welcome.${stillWaiting ? ' Your current booking is still waiting for confirmation.' : ' Let me know if you need anything else about VALO Parking.'}`
          : `Không có gì.${stillWaiting ? ' Booking hiện tại vẫn đang chờ bạn xác nhận.' : ' Bạn cứ nói nếu cần hỗ trợ thêm về bãi đỗ VALO.'}`);
      }
      else if (route === 'out_of_scope') {
        handlingInputRef.current = false;
        say(unclearRequestReply(languageRef.current, text, draftRef.current));
      }
      else if (route === 'unrecognized') {
        handlingInputRef.current = false;
        say(unclearRequestReply(languageRef.current, text, draftRef.current));
      }
      else if (route === 'cancel') {
        if (pendingAssistantActionRef.current) await cancelAssistantAction();
        else if (target && ['CANCEL_BOOKING', 'MODIFY_BOOKING'].includes(intentRef.current)) cancelExistingSelection();
        else cancelPreview();
      }
      else if (route === 'cancel_draft') {
        await discardCurrentSession({ keepMessages: true });
        setConversationPhase('IDLE'); say('Đã dừng yêu cầu đặt chỗ này. Bạn có thể bắt đầu yêu cầu mới khi sẵn sàng.');
      }
      else if (route === 'no_preview') say('Chưa có bản xem trước để xác nhận. Bạn hãy cho mình biết ngày, giờ và xe muốn đặt.');
      else say(languageRef.current === 'en'
        ? 'I am not sure whether you want to confirm, cancel or change this booking. Please tell me the action or the information to change.'
        : 'Mình chưa rõ bạn muốn xác nhận, hủy hay thay đổi booking này. Hãy nói hành động hoặc thông tin bạn muốn đổi.');
      handlingInputRef.current = false;
      resumeVoiceIfReady();
      return;
    }
    const previousDraft = draftRef.current;
    const previousPreview = previewRef.current;
    const previousConfirmationKey = confirmationKeyRef.current;
    const wasWaitingForConfirmation = confirmationPendingRef.current;
    const previousPhase = phaseRef.current;
    const previousIntent = intentRef.current;
    const previousConflicts = conflicts;
    const previousAvailability = availability;
    const previousChoices = choices;
    const previousAssistantInfo = assistantInfo;
    const previousManualSuggestion = manualSuggestion;
    const previousTarget = target;
    const previousEdit = edit;
    const previousActionQuote = actionQuote;
    const previousPendingAction = pendingAssistantActionRef.current;
    const previousContinuation = parkingContinuationRef.current;
    const previousSuccess = success;
    const restorePreviousConversationState = () => {
      intentRef.current = previousIntent;
      setIntent(previousIntent);
      setTarget(previousTarget);
      setEdit(previousEdit);
      setActionQuote(previousActionQuote);
      pendingAssistantActionRef.current = previousPendingAction;
      parkingContinuationRef.current = previousContinuation ? { ...previousContinuation, request: requestRef.current } : null;
      setPendingAssistantAction(previousPendingAction);
      setSuccess(previousSuccess);
      updateDraft({ ...previousDraft, __language: languageRef.current, __languageLocked: false });
      updatePreview(previousPreview);
      setConflicts(previousConflicts);
      setAvailability(previousAvailability);
      setChoices(previousChoices);
      setAssistantInfo(previousAssistantInfo);
      setManualSuggestion(previousManualSuggestion);
      confirmationKeyRef.current = previousConfirmationKey;
      confirmationPendingRef.current = wasWaitingForConfirmation;
      setConversationPhase(previousPhase === 'LISTENING'
        ? (wasWaitingForConfirmation ? 'WAITING_CONFIRMATION' : 'IDLE')
        : previousPhase);
    };
    busyRef.current = true;
    handlingInputRef.current = false;
    const request = ++requestRef.current;
    clearResult();
    setConversationPhase('PROCESSING');
    setBusy(true);
    try {
      const directLookup = detectDirectParkingLookup(text)
        || (draftRef.current.assistantContext?.lastParkingLookupIntent === 'CHECK_PARKING_AVAILABILITY'
          ? detectParkingAvailabilityFollowUp(text)
          : null);
      // Booking lookups use the server's account/context-aware continuation.
      if (directLookup && directLookup.intent !== 'CHECK_BOOKING_STATUS') {
        const isVehicleLookup = directLookup.intent === 'CHECK_VEHICLE_PARKING_STATUS';
        const selectedFloorName = mapFloors.find((floor) => String(floor._id) === String(mapFloorId))?.name || '';
        const slotLookupFloorName = directLookup.floorName || selectedFloorName;
        const response = isVehicleLookup ? await getMyParkingHistory() : await refreshLiveMap();
        const message = isVehicleLookup
          ? parkingStatusReply(response, directLookup.licensePlate)
          : directLookup.intent === 'CHECK_SLOT_STATUS'
            ? slotStatusReply(response, directLookup.slotCode, slotLookupFloorName, languageRef.current)
            : parkingAvailabilityReply(response, directLookup.floorName, { ...directLookup, language: languageRef.current });
        if (request !== requestRef.current) return;
        if (!isVehicleLookup) setLiveMapView({ rangeKey: mapRangeKey, electricCar: directLookup.electricCar });
        const localizedMessage = localizeAiBookingMessage(message, languageRef.current);
        restorePreviousConversationState();
        updateDraft((currentDraft) => ({ ...currentDraft, assistantContext: {
          ...(currentDraft.assistantContext || {}),
          pendingLookupIntent: directLookup.intent === 'CHECK_VEHICLE_PARKING_STATUS' && !directLookup.licensePlate ? directLookup.intent : null,
          lastParkingLookupIntent: directLookup.intent,
        } }));
        const reply = await say(localizedMessage);
        if (request !== requestRef.current) return;
        setAssistantInfo({ intent: directLookup.intent, intents: [directLookup.intent], message: reply });
        return;
      }
      const current = nowInVietnam();
      const result = await interpretAiBooking(
        text,
        {
          ...draftRef.current,
          __intent: intentRef.current,
          __language: languageRef.current,
          __languageLocked: false,
        },
        current.today,
        current.currentTime,
        bookingHistoryBeforeTurn(messagesRef.current, turn.id),
      );
      if (!result.ok) {
        if (result.status === 404 && /Route .* not found/i.test(result.data?.message || '')) {
          throw new Error('Backend đang chạy phiên bản cũ chưa có AI Booking. Vui lòng khởi động lại backend rồi thử lại.');
        }
        throw new Error(result.data?.message || 'AI chưa xử lý được yêu cầu.');
      }
      if (request !== requestRef.current) return;
      if (result.data?.data?.bookingRestricted) {
        updatePreview(null);
        confirmationPendingRef.current = false;
        confirmationKeyRef.current = null;
        setConversationPhase('IDLE');
        updateDraft({ __language: languageRef.current, __languageLocked: false });
        const notice = result.data.data.clarification || result.data.data.error;
        setError(notice);
        say(notice);
        return;
      }
      if (result.data?.data?.validationError || result.data?.data?.unrecognized) {
        restorePreviousConversationState();
        if (result.data.data.validationError) {
          updatePreview(null);
          confirmationPendingRef.current = false;
          confirmationKeyRef.current = null;
          setConversationPhase('IDLE');
        }
        say(result.data.data.clarification || unclearRequestReply(languageRef.current, text, draftRef.current));
        return;
      }
      const nextIntent = result.data?.data?.intent || 'UNKNOWN';
      const nextDraft = {
        ...(result.data?.data?.draft || {}),
        __language: languageRef.current,
        __languageLocked: false,
        blockedVipPlate: draftRef.current.blockedVipPlate || '',
      };
      if (nextIntent === 'MODIFY_BOOKING' && requestsUnsupportedBookingEdit(text)) {
        setConversationPhase('IDLE');
        setManualSuggestion(Boolean(onSwitchToManual));
        say(languageRef.current === 'en'
          ? 'The AI assistant can safely change only the booking time. To change the vehicle, parking floor, space, services or voucher, please use the regular booking screen so the system can revalidate the full booking.'
          : 'Trợ lý AI hiện chỉ có thể đổi thời gian booking một cách an toàn. Để đổi xe, tầng, ô đỗ, dịch vụ hoặc voucher, bạn hãy dùng màn hình booking thường để hệ thống kiểm tra lại toàn bộ booking.');
        return;
      }
      const clarification = result.data?.data?.clarification;
      const assistantResult = result.data?.data?.assistantResult;
      intentRef.current = nextIntent;
      setIntent(nextIntent); updateDraft(nextDraft);
      if (clarification) {
        const preserveCurrentResult = isUnchangedBookingContinuation(
          previousIntent, nextIntent, previousDraft, nextDraft,
        );
        if (preserveCurrentResult) {
          restorePreviousConversationState();
        } else {
          setConversationPhase('IDLE');
        }
        say(vehicleSelectionPrompt(nextDraft, vehiclesRef.current, clarification, languageRef.current));
        setManualSuggestion(clarification.includes('Đặt chỗ thủ công'));
        return;
      }
      if (!assistantResult && isUnchangedBookingContinuation(previousIntent, nextIntent, previousDraft, nextDraft)) {
        restorePreviousConversationState();
        say(unclearRequestReply(languageRef.current, text, draftRef.current));
        return;
      }
      let localizedAssistantMessage = '';
      let attachedServices;
      if (assistantResult) {
        const canonicalIntent = result.data?.data?.canonicalIntent || nextIntent;
        if (['CHECK_PARKING_AVAILABILITY', 'CHECK_SLOT_STATUS'].includes(canonicalIntent)) {
          setLiveMapView({ rangeKey: mapRangeKey });
        }
        localizedAssistantMessage = localizeAiBookingMessage(assistantResult.message, languageRef.current);
        setAssistantInfo({
          intent: canonicalIntent,
          intents: result.data?.data?.intents || [nextIntent],
          message: localizedAssistantMessage,
        });
        if (!isVipDecline(text) && assistantResult.showVipModal) {
          setShowVipModal(true);
        }
        if (assistantResult.pendingAction) {
          pendingAssistantActionRef.current = assistantResult.pendingAction;
          setPendingAssistantAction(assistantResult.pendingAction);
          confirmationPendingRef.current = true;
          setConversationPhase('WAITING_CONFIRMATION');
          say(localizedAssistantMessage);
          return;
        }
        const isServiceRelated = ['CHECK_SERVICES', 'BOOK_SERVICE'].includes(result.data?.data?.canonicalIntent)
          || /dịch vụ/i.test(localizedAssistantMessage);
        attachedServices = isServiceRelated && servicesRef.current?.length ? servicesRef.current : undefined;
        if (nextDraft.assistantContext?.pendingServiceSelection) {
          // Asking which car a service belongs to must not restart booking
          // collection or replace that question with another booking preview.
          updatePreview(previousPreview);
          setConflicts(previousConflicts);
          confirmationPendingRef.current = false;
          confirmationKeyRef.current = null;
          setConversationPhase('IDLE');
          await say(localizedAssistantMessage, { services: attachedServices });
          return;
        }
        if (nextIntent !== 'CREATE_BOOKING') {
          const informational = isInformationalAssistantTurn(nextIntent);
          if (informational) {
            restorePreviousConversationState();
            updateDraft((currentDraft) => ({ ...currentDraft, assistantContext: {
              ...(currentDraft.assistantContext || {}), ...(nextDraft.assistantContext || {}),
              pendingAction: previousPendingAction || null,
            } }));
            setAssistantInfo({ intent: result.data?.data?.canonicalIntent || nextIntent,
              intents: result.data?.data?.intents || [nextIntent], message: localizedAssistantMessage });
          }
          if ((result.data?.data?.canonicalIntent || nextIntent) === 'CHECK_VOUCHERS' && previousPreview?.items) {
            await presentBookingPreview(previousPreview, draftRef.current, { prefix: localizedAssistantMessage, vouchers: assistantResult.voucherOptions, includeSummary: false });
            return;
          }
          say(localizedAssistantMessage, { services: attachedServices });
          if (!informational) setConversationPhase('IDLE');
          return;
        }
      }
      if (nextIntent === 'CREATE_BOOKING') {
        const nextPreview = await prepareBookingPreview(nextDraft);
        if (request !== requestRef.current) return;
        if (nextPreview.parkingContinuation || nextPreview.existingBooking) await presentParkingContinuation(nextPreview);
        else if (nextPreview.vipPlateRequired) askForAnotherPlate(nextPreview.vipPlateRequired);
        else if (nextPreview.missing) {
          setAwaitingField(nextPreview.awaitingField);
          setConversationPhase('IDLE');
          if (assistantResult) {
            say(localizedAssistantMessage, { services: attachedServices });
          } else {
            say(nextPreview.missing.join(' '));
          }
        }
        else if (nextPreview.conflicts) {
          rememberSlotSuggestion(nextPreview);
          rememberBookingConflict(nextPreview);
          setConflicts(nextPreview.conflicts);
          setConversationPhase('IDLE');
          say(nextPreview.conflicts.join('\n'));
        }
        else {
          setAwaitingField('');
          updateDraft((current) => {
            const rest = withoutPendingSlotSuggestion(current);
            const assistantContext = { ...(rest.assistantContext || {}) };
            delete assistantContext.lastBookingConflict;
            return { ...rest, assistantContext, vehicleId: nextPreview.items[0]?.vehicleId || '', licensePlate: nextPreview.items[0]?.licensePlate || current.licensePlate };
          });
          await presentBookingPreview(nextPreview, draftRef.current, { services: attachedServices });
        }
      } else if (nextIntent === 'CHECK_AVAILABILITY') {
        const checked = await checkAiAvailability(nextDraft, gateway);
        if (request !== requestRef.current) return;
        restorePreviousConversationState();
        if (checked.missing) say(checked.missing.join(' '));
        else {
          setAvailability(checked.availability);
          say(aiAvailabilityReply(checked.availability, languageRef.current));
        }
      } else if (['CANCEL_BOOKING', 'MODIFY_BOOKING', 'VIEW_BOOKING'].includes(nextIntent)) {
        await findTargetBookings(nextIntent, nextDraft);
        if (request !== requestRef.current) return;
      } else {
        setConversationPhase('IDLE');
        say(unclearRequestReply(languageRef.current, text, draftRef.current));
      }
    } catch (caught) {
      if (request !== requestRef.current) return;
      if (isVipBookingRestriction(caught.responseData || caught)) askForAnotherPlate(draftRef.current.licensePlate);
      else if (isUnclearAiFailure(caught.message)) {
        restorePreviousConversationState();
        setError('');
        say(unclearRequestReply(languageRef.current, text, draftRef.current));
      }
      else { reportError(caught.message); restorePreviousConversationState(); setPrompt((current) => current || text); }
    } finally {
      busyRef.current = false;
      setBusy(false);
      resumeVoiceIfReady();
    }
  };

  const refreshPreview = async ({ separateBooking = false } = {}) => {
    if (busyRef.current || pendingRepliesRef.current > 0) return;
    beginSession();
    parkingContinuationRef.current = null;
    setTarget(null); setActionQuote(null); setEdit(null);
    updateDraft(current => ({ ...current, assistantContext: {
      ...(current.assistantContext || {}), parkingContinuationPending: false,
    } }));
    intentRef.current = 'CREATE_BOOKING';
    setIntent('CREATE_BOOKING');
    busyRef.current = true;
    const request = ++requestRef.current;
    voiceSessionRef.current?.pause();
    setBusy(true); setError(''); updatePreview(null); setConflicts([]);
    confirmationKeyRef.current = null;
    confirmationPendingRef.current = false;
    setConversationPhase('PROCESSING');
    try {
      const checked = await prepareBookingPreview();
      if (request !== requestRef.current) return;
      if (checked.parkingContinuation || checked.existingBooking) await presentParkingContinuation(checked);
      else if (checked.vipPlateRequired) askForAnotherPlate(checked.vipPlateRequired);
      else if (checked.missing) { setAwaitingField(checked.awaitingField); setConversationPhase('IDLE'); say(checked.missing.join(' ')); }
      else if (checked.conflicts) { rememberSlotSuggestion(checked); rememberBookingConflict(checked); setConflicts(checked.conflicts); setConversationPhase('IDLE'); say(checked.conflicts.join('\n')); }
      else {
        setAwaitingField('');
        updateDraft((current) => {
          const rest = withoutPendingSlotSuggestion(current);
          const assistantContext = { ...(rest.assistantContext || {}) };
          delete assistantContext.lastBookingConflict;
          return { ...rest, assistantContext, vehicleId: checked.items[0]?.vehicleId || '', licensePlate: checked.items[0]?.licensePlate || current.licensePlate };
        });
        await presentBookingPreview(checked, draftRef.current, { prefix: separateBooking
          ? (languageRef.current === 'en' ? 'This is a separate booking.' : 'Đây là lượt đặt riêng.')
          : '' });
      }
    } catch (caught) {
      if (request === requestRef.current) {
        if (isVipBookingRestriction(caught.responseData || caught)) askForAnotherPlate(draftRef.current.licensePlate);
        else reportError(caught.message);
      }
    }
    finally { busyRef.current = false; setBusy(false); resumeVoiceIfReady(); }
  };

  const toggleDraftService = async (service) => {
    if (busyRef.current) return;
    const serviceId = String(service._id);
    const currentIds = Array.isArray(draftRef.current.serviceIds) ? draftRef.current.serviceIds : [];
    const currentNames = Array.isArray(draftRef.current.serviceNames) ? draftRef.current.serviceNames : [];
    const isSelected = currentIds.includes(serviceId);
    const nextIds = isSelected ? currentIds.filter((id) => id !== serviceId) : [...currentIds, serviceId];
    const nextNames = isSelected ? currentNames.filter((name) => name !== service.name) : [...currentNames, service.name];

    const nextDraft = {
      ...draftRef.current,
      serviceIds: nextIds,
      serviceNames: nextNames,
    };
    draftRef.current = nextDraft;
    setDraft(nextDraft);

    const hasBookingTiming = Boolean(
      (nextDraft.startDate || nextDraft.reservationItems?.[0]?.startDate)
      && (nextDraft.startTime || nextDraft.reservationItems?.[0]?.startTime)
      && (nextDraft.endTime || nextDraft.reservationItems?.[0]?.endTime)
      && (nextDraft.licensePlate || nextDraft.licensePlates?.length || nextDraft.reservationItems?.[0]?.licensePlate)
    );

    if (previewRef.current || hasBookingTiming) {
      await refreshPreview();
    } else {
      const actionText = isSelected
        ? (languageRef.current === 'en'
            ? `Removed ${service.name} from your selection.`
            : `Đã bỏ chọn dịch vụ ${service.name}.`)
        : (languageRef.current === 'en'
            ? `Selected ${service.name} (+${money(service.price)}). Please provide your date, time and vehicle to complete booking.`
            : `Đã chọn dịch vụ ${service.name} (+${money(service.price)}). Bạn hãy cung cấp ngày, giờ và xe để hoàn tất đặt chỗ.`);
      say(actionText);
    }
  };

  const selectChatService = (service) => {
    if (Math.max(previewRef.current?.items?.length || 0, draftRef.current.reservationItems?.length || 0,
      Number(draftRef.current.requestedVehicleCount || 0)) > 1) {
      // The assistant will ask which vehicle receives this service. The
      // booking form's separate "apply to each vehicle" control is unchanged.
      return submitMessage(`${languageRef.current === 'en' ? 'add service' : 'thêm dịch vụ'} ${service.name}`,
        { verifiedLanguage: languageRef.current });
    }
    return toggleDraftService(service);
  };

  const startTopUpForShortfall = async (shortfall) => {
    if (topUpLoading || showTopUpModal) return;
    const currentPreview = previewRef.current;
    if (!currentPreview?.items?.length) return;
    let amountToTopUp = Math.ceil(Number(shortfall));
    if (amountToTopUp > 0 && amountToTopUp < 2000) amountToTopUp = 2000;
    if (!Number.isFinite(amountToTopUp) || amountToTopUp <= 0) {
      reportError('Không thể xác định số tiền cần thanh toán thêm.');
      return;
    }

    voiceSessionRef.current?.pause();
    setTopUpLoading(true);
    setError('');
    setConversationPhase('PROCESSING');
    const checkoutItems = [];
    let paymentCreated = false;
    try {
      for (const item of currentPreview.items) {
        const held = await gateway.createBookingHold({ ...item, bookingSource: 'AI_QUICK' });
        const holdId = held.data?.data?._id;
        if (!held.ok || !holdId) throw new Error(held.data?.message || 'Không thể giữ ô đỗ để thanh toán.');
        checkoutItems.push({ ...item, holdId });
      }
      const response = await createTopUpUrl(amountToTopUp, {
        purpose: 'booking_shortfall',
        checkout: { bookingSource: 'AI_QUICK', expectedTotal: currentPreview.total, items: checkoutItems },
      });
      if (response.ok && response.data?.data) {
        paymentCreated = true;
        setTopUpData(response.data.data);
        writePendingBookingPayment('quick', response.data.data);
        setTopUpSuccess(false);
        setShowTopUpModal(true);
        setConversationPhase('WAITING_PAYMENT');
        return;
      }
      if (isPolicyAcceptanceRequired(response.data)) {
        pendingPolicyActionRef.current = () => startTopUpForShortfall(amountToTopUp);
        setPolicyItems(extractMissingPolicies(response.data));
        setConversationPhase('WAITING_CONFIRMATION');
        return;
      }
      const paymentError = String(response.data?.message || '');
      if (response.data?.code === 'PAYOS_CHANNEL_UNAVAILABLE'
        || /HTTP\s*200|code:\s*215|không có gói nào đang hoạt động|khong co goi nao dang hoat dong/i.test(paymentError)) {
        setError('');
        setConversationPhase('WAITING_CONFIRMATION');
        say(languageRef.current === 'en'
          ? 'The PayOS payment channel is not active, so I cannot create a top-up QR right now. Your booking preview is still preserved and no booking has been created. Please try again after the payment channel is enabled.'
          : 'Kênh thanh toán PayOS hiện chưa hoạt động nên mình chưa thể tạo mã QR nạp tiền. Bản xem trước booking vẫn được giữ nguyên và chưa tạo booking. Bạn hãy thử lại sau khi kênh thanh toán được kích hoạt.');
        return;
      }
      reportError(paymentError || 'Không thể tạo mã QR thanh toán.');
    } catch (error) {
      reportError(error.message || 'Lỗi mạng khi tạo mã QR thanh toán.');
    } finally {
      if (!paymentCreated) await Promise.allSettled(checkoutItems.map(item => gateway.releaseBookingHold(item.holdId)));
      setTopUpLoading(false);
    }
  };

  const cancelPendingTopUp = async () => {
    const orderCode = topUpData?.orderCode;
    setTopUpLoading(true);
    try {
      if (orderCode) {
        const response = await getTopUpStatus(orderCode, true);
        if (!response.ok || response.data?.data?.status !== 'CANCELLED') {
          setError(response.data?.message || 'Không thể hủy giao dịch đang chờ.');
          return;
        }
      }
      setShowTopUpModal(false);
      setTopUpData(null);
      clearPendingBookingPayment('quick');
      setTopUpSuccess(false);
      setConversationPhase('WAITING_CONFIRMATION');
      resumeVoiceIfReady();
    } catch {
      setError('Lỗi mạng khi hủy giao dịch đang chờ.');
    } finally {
      setTopUpLoading(false);
    }
  };

  const confirmCreation = async ({ skipWalletCheck = false } = {}) => {
    const currentPreview = previewRef.current;
    if (!currentPreview || busyRef.current || !confirmationPendingRef.current) return;
    if (pendingAssistantActionRef.current?.type === 'APPLY_VOUCHER') {
      await say(aiVoucherOfferMessage(pendingAssistantActionRef.current, languageRef.current, currentPreview.items.length));
      return;
    }
    busyRef.current = true;
    voiceSessionRef.current?.pause();
    setBusy(true); setError(''); setConversationPhase('CONFIRMING');
    try {
      const bookingGateway = { ...gateway, createBulkBooking: (...args) => {
        setConversationPhase('BOOKING');
        return gateway.createBulkBooking(...args);
      } };
      await saveSnapshot();
      const result = await confirmAiBooking(currentPreview, draftRef.current, bookingGateway, vehiclesRef.current, confirmationKeyRef.current);
      if (result.refreshed) {
        if (result.refreshed.parkingContinuation || result.refreshed.existingBooking) {
          await presentParkingContinuation(result.refreshed);
          return;
        }
        if (result.refreshed.vipPlateRequired) {
          askForAnotherPlate(result.refreshed.vipPlateRequired);
          return;
        }
        if (result.refreshed.removedVoucherIndexes?.length) {
          updateDraft((current) => removeAiBookingVouchers(current, result.refreshed.removedVoucherIndexes));
        }
        updatePreview(result.refreshed.items ? result.refreshed : null);
        setConflicts(result.refreshed.conflicts || []);
        rememberSlotSuggestion(result.refreshed);
        confirmationKeyRef.current = result.refreshed.items ? crypto.randomUUID() : null;
        confirmationPendingRef.current = Boolean(result.refreshed.items);
        setConversationPhase(result.refreshed.items ? 'WAITING_CONFIRMATION' : 'IDLE');
        say(result.refreshed.items
          ? `Thông tin chỗ hoặc giá đã thay đổi. ${bookingPreviewSummary(result.refreshed, draftRef.current, languageRef.current)} Hãy xác nhận lại nếu bạn đồng ý.`
          : result.refreshed.conflicts?.join('\n') || result.refreshed.missing?.join(' ') || 'Chỗ đã thay đổi. Vui lòng kiểm tra lại.');
      } else {
        setSuccess(result.success);
        updatePreview(null);
        confirmationPendingRef.current = false;
        setConversationPhase('SUCCESS');
        say(bookingSuccessSummary(currentPreview.items, languageRef.current));
        await completeCurrentSession();
      }
    } catch (caught) {
      if (!skipWalletCheck && caught.walletShortfall > 0) {
        await startTopUpForShortfall(caught.walletShortfall);
      } else if (isPolicyAcceptanceRequired(caught.responseData)) {
        // Resume the checkout interrupted by policy acceptance. Keep the
        // post-payment bypass because the preview still has the old balance.
        pendingPolicyActionRef.current = () => confirmCreationRef.current?.({ skipWalletCheck });
        setPolicyItems(extractMissingPolicies(caught.responseData));
        setConversationPhase('WAITING_CONFIRMATION');
      } else if (isVipBookingRestriction(caught.responseData || caught)) {
        askForAnotherPlate(currentPreview.items[0]?.licensePlate);
      } else {
        reportError(caught.message || 'Không thể tạo booking. Vui lòng thử lại.');
      }
    } finally { busyRef.current = false; setBusy(false); resumeVoiceIfReady(); }
  };
  useEffect(() => { confirmCreationRef.current = confirmCreation; });

  useEffect(() => {
    if (!showTopUpModal || !topUpData?.orderCode) return undefined;
    let cancelled = false;
    let polling = false;

    const checkPayment = async () => {
      if (polling) return;
      polling = true;
      try {
        const response = await getTopUpStatus(topUpData.orderCode);
        if (cancelled) return;
        const payment = response.data?.data;
        const status = String(payment?.status || '').toUpperCase();
        if (payment?.expiresAt && payment.expiresAt !== topUpData.expiresAt && payment.bookingStatus === 'waiting') {
          const updated = { ...topUpData, expiresAt: payment.expiresAt };
          writePendingBookingPayment('quick', updated);
          setTopUpData(updated);
        }
        if (payment?.bookingStatus === 'waiting') return;
        if (['COMPLETED', 'SUCCESS', 'PAID'].includes(status)) {
          setTopUpSuccess(true);
          if (payment.bookingStatus === 'booked') {
            const bookedItems = previewRef.current?.items;
            setSuccess(payment.booking || true);
            updatePreview(null);
            confirmationPendingRef.current = false;
            setConversationPhase('SUCCESS');
            if (bookedItems?.length) say(bookingSuccessSummary(bookedItems, languageRef.current));
            await completeCurrentSession();
          } else if (!payment.bookingStatus && previewRef.current && confirmationPendingRef.current) {
            await confirmCreationRef.current?.({ skipWalletCheck: true });
          } else {
            setConversationPhase('IDLE');
            setAssistantInfo({
              intent: 'WALLET_BALANCE',
              intents: ['WALLET_BALANCE'],
              message: payment.walletOnlyReason === 'expired'
                ? expiredBookingPaymentMessage(languageRef.current)
                : 'Tiền đã được cộng vào ví. Hãy tiếp tục yêu cầu đang lưu để hệ thống kiểm tra lại chỗ và giá trước khi đặt.',
            });
          }
          if (!cancelled) {
            setShowTopUpModal(false);
            setTopUpData(null);
            setTopUpSuccess(false);
            clearPendingBookingPayment('quick');
          }
        } else if (['CANCELLED', 'CANCELED', 'FAILED'].includes(status)) {
          setShowTopUpModal(false);
          setTopUpData(null);
          setTopUpSuccess(false);
          clearPendingBookingPayment('quick');
          voiceHandlersRef.current.reportError?.('Thanh toán đã bị hủy hoặc không thành công.');
        }
      } catch (caught) {
        console.error('AI booking payment polling error:', caught);
      } finally {
        polling = false;
      }
    };

    const intervalId = window.setInterval(checkPayment, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [showTopUpModal, topUpData]);

  const confirmExistingAction = async () => {
    if (!target || busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(''); setConversationPhase('CONFIRMING');
    try {
      const editKey = intent === 'MODIFY_BOOKING' ? JSON.stringify(edit || {}) : '';
      if (intent === 'MODIFY_BOOKING' && actionQuote?.editKey !== editKey) {
        const quote = await prepareAiExistingAction(intent, target, gateway, edit);
        setActionQuote({ ...quote, editKey });
        confirmationPendingRef.current = true;
        setConversationPhase('WAITING_CONFIRMATION');
        say(languageRef.current === 'vi'
          ? `Chi phí sau khi sửa là ${money(quote.newPrice)}. ${quote.extraAmount > 0
            ? `Cần thanh toán thêm ${money(quote.extraAmount)}.`
            : quote.refundAmount > 0 ? `Dự kiến hoàn ${money(quote.refundAmount)}.` : 'Không phát sinh chênh lệch.'} Hãy xác nhận lại nếu bạn đồng ý.`
          : `The updated booking total is ${money(quote.newPrice)}. ${quote.extraAmount > 0
            ? `An additional payment of ${money(quote.extraAmount)} is required.`
            : quote.refundAmount > 0 ? `The estimated refund is ${money(quote.refundAmount)}.` : 'There is no price difference.'} Please confirm again if you agree.`);
        return;
      }
      const result = await confirmAiExistingAction(intent, target, edit, gateway, actionQuote);
      setSuccess(result);
      setTarget(null); setChoices([]); setActionQuote(null);
      parkingContinuationRef.current = null;
      if (edit?.expectedPreviousEnd) updateDraft(current => ({ ...current, assistantContext: {
        ...(current.assistantContext || {}), parkingContinuationPending: false,
      } }));
      confirmationPendingRef.current = false;
      setConversationPhase('SUCCESS');
      say(edit?.expectedPreviousEnd
        ? (languageRef.current === 'en' ? 'Your adjacent booking times have been joined.' : 'Đã nối giờ cho booking hiện tại.')
        : intent === 'CANCEL_BOOKING' ? 'Booking đã được hủy.' : 'Booking đã được cập nhật.');
      await completeCurrentSession();
    } catch (caught) {
      if (!edit?.expectedPreviousEnd) reportError(caught.message);
      else if (caught.responseData?.code === 'BOOKING_MODIFICATION_PRICE_CHANGED' && caught.responseData.data) {
        const updatedQuote = caught.responseData.data;
        setActionQuote({ ...updatedQuote, editKey: JSON.stringify(edit) });
        confirmationKeyRef.current = newClientSessionId();
        confirmationPendingRef.current = true;
        setConversationPhase('WAITING_CONFIRMATION');
        await say(languageRef.current === 'en'
          ? `The booking-time join price changed. The new total is ${money(updatedQuote.newPrice)}. Please confirm again.`
          : `Phí nối giờ đã thay đổi. Tổng mới là ${money(updatedQuote.newPrice)}. Vui lòng xác nhận lại.`);
      } else {
        setTarget(null); setActionQuote(null); setEdit(null);
        confirmationPendingRef.current = false;
        confirmationKeyRef.current = null;
        setConversationPhase('IDLE');
        await say(languageRef.current === 'en'
          ? `I could not join the booking times. ${caught.message} Say “new booking” to check a separate booking.`
          : `Chưa thể nối giờ booking. ${caught.message} Bạn có thể nói “đặt mới” để kiểm tra lượt đặt riêng.`);
      }
    }
    finally { busyRef.current = false; setBusy(false); resumeVoiceIfReady(); }
  };

  const startVoice = () => {
    if (busyRef.current || pendingRepliesRef.current > 0) return;
    speakerRef.current?.cancel();
    setError('');
    const session = voiceSessionRef.current;
    if (!session) { reportError('Trình duyệt này chưa hỗ trợ nhận giọng nói. Bạn có thể nhập bằng bàn phím.'); return; }
    session.setExpectLicensePlate(expectsLicensePlateInput());
    session.start();
    setVoiceActive(session.isActive());
  };

  const handleVoiceControl = () => {
    const session = voiceSessionRef.current;
    if (speakingRef.current) {
      speechPendingRef.current = false;
      speakerRef.current?.cancel();
      setError('');
      if (!session) {
        reportError('This browser does not support speech recognition. You can type your request instead.');
        return;
      }
      session.setLanguage(languageRef.current);
      session.setExpectLicensePlate(expectsLicensePlateInput());
      if (session.isActive()) session.resume();
      else session.start();
      setVoiceActive(session.isActive());
      return;
    }
    if (session?.isActive()) {
      session.stop();
      setVoiceActive(false);
      setConversationPhase(confirmationPendingRef.current ? 'WAITING_CONFIRMATION' : 'IDLE');
      return;
    }
    startVoice();
  };

  const changeDraft = (field, value) => {
    requestRef.current += 1;
    confirmationPendingRef.current = false;
    confirmationKeyRef.current = null;
    setConversationPhase('IDLE');
    const sourceIndex = mapSelectionTargetCount > 1
      && ['startDate', 'endDate', 'startTime', 'endTime', 'floorName', 'slotCode'].includes(field)
      ? activeMapTargetIndex : undefined;
    updateDraft((current) => {
      if (!['startTime', 'endTime'].includes(field)) {
        return applyBookingDraftField(current, field, value, { sourceIndex });
      }
      const aligned = alignBookingClockValue(value);
      let next = applyBookingDraftField(current, field, aligned.time, { sourceIndex });
      if (aligned.dayOffset) {
        const dateField = field === 'startTime' ? 'startDate' : 'endDate';
        const source = Number.isInteger(sourceIndex) ? next.reservationItems?.[sourceIndex] : next;
        const baseDate = source?.[dateField] || source?.startDate || next[dateField] || next.startDate;
        next = applyBookingDraftField(
          next,
          dateField,
          addBookingCalendarDays(baseDate, aligned.dayOffset),
          { sourceIndex },
        );
      }
      return next;
    });
    updatePreview(null); setConflicts([]);
  };
  const changePlateInput = (value) => {
    const plates = [...new Set(String(value).split(/[,;]/)
      .map((plate) => plate.replace(/[^A-Z0-9]/gi, '').toUpperCase()).filter(Boolean))];
    requestRef.current += 1;
    confirmationPendingRef.current = false;
    confirmationKeyRef.current = null;
    setConversationPhase('IDLE');
    updateDraft((current) => ({
      ...current, vehicleId: '', licensePlate: plates[0] || '',
      licensePlates: plates.length > 1 ? plates : [],
      requestedVehicleCount: plates.length,
      blockedVipPlate: plates.includes(current.blockedVipPlate) ? current.blockedVipPlate : '',
      reservationItems: plates.length > 1 || (Array.isArray(current.reservationItems) && current.reservationItems.length)
        ? plates.map((plate, index) => ({
          ...(current.reservationItems?.[index] || {}), vehicleId: '', licensePlate: plate,
        }))
        : [],
    }));
    updatePreview(null); setConflicts([]); setAvailability(null);
    setMapTargetIndex((current) => Math.min(current, Math.max(plates.length - 1, 0)));
  };
  useEffect(() => {
    voiceHandlersRef.current = {
      submitMessage, reportError, processMessage,
      clarifySpeech: (recognizedLanguage) => {
        if (['vi', 'en'].includes(recognizedLanguage)) updateLanguage(recognizedLanguage);
        return say(languageRef.current === 'vi'
        ? 'Mình chưa nghe rõ câu vừa rồi. Bạn vui lòng nói lại rõ hơn hoặc nhập bằng bàn phím nhé.'
        : 'I could not hear that clearly. Please repeat more clearly or type your request.');
      },
      resumeVoiceIfReady,
    };
  });
  useEffect(() => {
    const queue = createBookingTurnQueue({
      process: async (turn) => {
        await voiceHandlersRef.current.processMessage(turn);
        await replyQueueRef.current.catch(() => null);
        // Let React commit the resulting preview/action before the next turn.
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      },
      onStateChange: ({ running, pending }) => {
        setQueuedTurns(pending); setTurnProcessing(running);
        if (!running && !pending) { submittedLanguageRef.current = null; voiceHandlersRef.current.resumeVoiceIfReady?.(); }
      },
      onError: async (error) => {
        busyRef.current = false; handlingInputRef.current = false; setBusy(false);
        voiceHandlersRef.current.reportError?.(error.message);
        await replyQueueRef.current.catch(() => null);
      },
    });
    turnQueueRef.current = queue;
    return () => { queue.dispose(); if (turnQueueRef.current === queue) turnQueueRef.current = null; };
  }, []);
  const fieldClass = 'w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm font-semibold text-gray-800 outline-none focus:border-yellow-400';
  const currentVietnam = nowInVietnam();
  const resumeDraft = resumeCandidate?.bookingDraft || {};
  const resumeSummary = resumeCandidate?.summary || {};
  const resumeDate = resumeSummary.date || resumeDraft.startDate || resumeDraft.date || '';
  const resumeStartTime = resumeSummary.startTime || resumeDraft.startTime || '';
  const resumeEndTime = resumeSummary.endTime || resumeDraft.endTime || '';
  const resumePlates = resumeSummary.vehicles?.length
    ? resumeSummary.vehicles
    : [...new Set([
      resumeDraft.licensePlate,
      ...(Array.isArray(resumeDraft.licensePlates) ? resumeDraft.licensePlates : []),
      ...(Array.isArray(resumeDraft.reservationItems) ? resumeDraft.reservationItems : []).map((item) => item?.licensePlate),
    ].filter(Boolean))];
  const resumeVehicle = resumePlates.join(', ')
    || vehicles.find((vehicle) => vehicle._id === resumeDraft.vehicleId)?.licensePlate
    || resumeDraft.assistantContext?.licensePlate
    || 'No vehicle selected';
  const resumeExpired = resumeCandidate?.status === 'EXPIRED';
  const resumeIsBooking = ['CREATE_BOOKING', 'CHECK_AVAILABILITY', 'CANCEL_BOOKING', 'MODIFY_BOOKING', 'VIEW_BOOKING']
    .includes(resumeCandidate?.intent);
  const mapFloorAvailableCount = showLiveMap
    ? liveMapSlots?.filter((slot) => String(slot.floorId) === String(mapFloorId)
      && isLiveParkingSlotBookable(slot, liveMapVehicleType === 'electric_car')).length ?? null
    : Array.isArray(mapAvailableSlots)
    ? mapAvailableSlots.filter((slot) => {
      if (mapFloorId && String(slot.floorId) !== String(mapFloorId)) return false;
      if (slot.isDedicatedToCurrentUser) return true;
      const type = String(slot.slotType || '').toLowerCase();
      return type === 'slot' || (mapVehicleType === 'electric_car' && type === 'slot-ev');
    }).length
    : null;
  const mapRangeStart = mapStartTime ? vnParts(mapStartTime) : null;
  const mapRangeEnd = mapEndTime ? vnParts(mapEndTime) : null;
  const mapRefreshing = showLiveMap ? liveMapLoading : mapLoading;
  const displayedMapError = showLiveMap ? liveMapError : mapError;
  const serviceVehicleCount = Math.max(
    Number(preview?.items?.length || 0),
    Number(draft.requestedVehicleCount || 0),
    Array.isArray(draft.reservationItems) ? draft.reservationItems.length : 0,
    Array.isArray(draft.licensePlates) ? draft.licensePlates.length : 0,
    draft.licensePlate || draft.vehicleId ? 1 : 0,
    1,
  );
  const serviceUnitTotal = (draft.serviceIds || []).reduce((sum, id) => {
    const service = services.find((item) => String(item._id) === String(id));
    return sum + Number(service?.price || 0);
  }, 0);
  const conversationUi = {
    title: t('aiBookingUi.valoParkingAssistant'), subtitle: t('aiBookingUi.bookAndSearchByVoiceOr'),
    speaking: t('aiBookingUi.speakingAShortReplyPressThe'),
    listening: t('aiBookingUi.listeningYouCanContinueSpeaking'), microphone: t('aiBookingUi.microphoneIsOn'),
    processing: t('aiBookingUi.processing'), placeholder: t('aiBookingUi.bookASpaceOrAskAbout'),
    preparing: t('aiBookingUi.preparingMicrophoneYouCanSpeakWhen'),
    inputLabel: t('aiBookingUi.requestForTheAiParkingAssistant'), stopVoice: t('aiBookingUi.stopVoiceConversation'),
    startVoice: t('aiBookingUi.startVoiceConversation'), stopTitle: t('aiBookingUi.microphoneIsOnClickToStop'),
    startTitle: t('aiBookingUi.startVoiceMicrophone'), interruptVoice: t('aiBookingUi.interruptAndSpeak'),
    interruptTitle: t('aiBookingUi.stopTheAiVoiceAndStart'), send: t('aiBookingUi.sendRequest'), confirm: t('aiBookingUi.confirm'), cancel: t('aiBookingUi.cancel'),
    insufficient: t('aiBookingUi.insufficientBalance'), topUpPrefix: t('aiBookingUi.youNeedToTopUp'), topUpSuffix: t('aiBookingUi.toCompleteThisCheckout'),
    noQr: t('aiBookingUi.noQrData'), scanQr: t('aiBookingUi.scanWithYourBankingAppOr'), alternatively: t('aiBookingUi.alternatively'),
    checkout: t('aiBookingUi.clickHereToCheckout'), received: t('aiBookingUi.paymentReceivedProcessingCheckout'),
    waitingPayment: t('aiBookingUi.waitingForYourPayment'), cancelling: t('aiBookingUi.cancelling'),
    sessionLoading: t('aiBookingUi.checkingSavedBookingSession'),
  };

  return (
    <div className="valo-assistant-page">
      <ResizableAssistantShell historyCollapsed={historyCollapsed}>
      <AiChatHistorySidebar items={historyItems} loading={historyLoading} error={historyError}
        search={historySearch} onSearch={(value) => { setHistorySearch(value); setHistoryPage(1); setHistoryItems([]); }}
        onNew={handleNewBooking} onOpen={openHistoryChat} onRename={renameHistoryChat} onDelete={deleteHistoryChat}
        selectedId={selectedHistoryId} disabled={sessionLoading || busy || turnProcessing || queuedTurns > 0 || replyPending || topUpLoading || showTopUpModal}
        hasMore={historyHasMore} onMore={() => setHistoryPage((value) => value + 1)} collapsed={historyCollapsed} onToggle={() => setHistoryCollapsed((value) => !value)} />
      <section className="valo-assistant-chat">
        <div className="valo-assistant-header">
          <div className="valo-assistant-brand"><img src="/assets/notification-mascots/success.png" alt="VALO AI" /></div>
          <div className="min-w-0 flex-1"><h2>{conversationUi.title}</h2><p>{conversationUi.subtitle}</p></div>
          <button type="button" onClick={() => {
            voiceEnabledRef.current = !voiceEnabledRef.current;
            setVoiceEnabled(voiceEnabledRef.current);
            if (!voiceEnabledRef.current) { speakerRef.current?.cancel(); setVoicePlaybackError(''); }
          }} className="valo-assistant-audio" aria-label={voiceEnabled ? t('aiBookingUi.turnOffAiVoice') : t('aiBookingUi.turnOnAiVoice')} title={voiceEnabled ? t('aiBookingUi.turnOffAiVoice') : t('aiBookingUi.turnOnAiVoice')}>{voiceEnabled ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
        </div>
        <div role="status" aria-live="polite" className="valo-assistant-status">
          {speaking ? conversationUi.speaking : voicePreparing ? conversationUi.preparing : voiceTranscribing || turnProcessing ? conversationUi.processing : busy ? t(phaseLabelKeys[phase] || phaseLabelKeys.IDLE) : listening ? conversationUi.listening : voiceActive ? conversationUi.microphone : t(phaseLabelKeys[phase] || phaseLabelKeys.IDLE)}
          {queuedTurns > 0 && <span> · {t('aiBookingUi.queued', { count: queuedTurns })}</span>}
        </div>
        {sessionLoading && <div className="mx-5 mt-4 flex items-center gap-2 rounded-2xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-500"><Loader2 size={16} className="animate-spin" /> {conversationUi.sessionLoading}</div>}
        {!sessionLoading && resumeCandidate && (
          <div className="mx-5 mt-3 rounded-2xl border border-yellow-300 bg-gradient-to-br from-yellow-50 to-amber-50 p-3 shadow-sm">
            <div className="flex items-start gap-2.5">
              <div className="rounded-xl bg-yellow-400 p-2 text-gray-900"><Bot size={17} /></div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-black text-gray-900">{resumeExpired ? t('aiBookingUi.conversationExpired') : resumeIsBooking ? t('aiBookingUi.continueBooking') : t('aiBookingUi.continueConversation')}</h3>
                {resumeExpired ? (
                  <p className="mt-1 text-xs leading-5 text-amber-900">{t('aiBookingUi.thePreviousSessionIsOver30')}</p>
                ) : (
                  <div className="mt-1.5 space-y-1 text-xs text-gray-700">
                    {(resumeDate || resumeStartTime || resumeEndTime) && (
                      <p className="font-semibold">
                        {resumeDate && (resumeDate.includes('-') && !resumeDate.includes(',') ? dayText(resumeDate) : resumeDate)}
                        {resumeDate && (resumeStartTime || resumeEndTime) ? ' · ' : ''}
                        {(resumeStartTime || resumeEndTime) && `${resumeStartTime || '--:--'}–${resumeEndTime || '--:--'}`}
                      </p>
                    )}
                    <p className="truncate"><span className="font-semibold">{t('aiBookingUi.vehicle')}</span> {resumeVehicle}</p>
                    {resumeIsBooking && <p><span className="font-semibold">{t('aiBookingUi.currentStep')}</span> {aiBookingStepLabel(resumeCandidate.currentStep)}</p>}
                    {resumeIsBooking && <div className="pt-0.5">
                      <div className="mb-1 flex justify-between text-[11px] font-bold text-gray-600"><span>{t('aiBookingUi.progress')}</span><span>{resumeCandidate.completionPercent || 0}%</span></div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-white"><div className="h-full rounded-full bg-yellow-400 transition-all" style={{ width: `${resumeCandidate.completionPercent || 0}%` }} /></div>
                    </div>}
                  </div>
                )}
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {!resumeExpired && <button type="button" onClick={continueBooking} className="rounded-xl bg-gray-900 px-3.5 py-1.5 text-xs font-black text-white">{t('aiBookingUi.continue')}</button>}
                  <button type="button" onClick={handleNewBooking} className="rounded-xl border border-yellow-400 bg-white px-3.5 py-1.5 text-xs font-black text-yellow-900">{t('aiBookingUi.startNew')}</button>
                </div>
              </div>
            </div>
          </div>
        )}
        <div ref={conversationRef} className="valo-assistant-messages" aria-live="polite">
          {messages.map((message, index) => (
            <div key={message.id || `${message.role}-${index}`} className={`valo-assistant-message-row ${message.role === 'user' ? 'is-user' : ''}`}>
              {message.role === 'assistant' && <img className="valo-assistant-avatar" src="/assets/notification-mascots/success.png" alt="VALO AI" />}
              <div className={`valo-assistant-bubble ${message.services?.length ? 'has-services' : ''}`} lang={message.role === 'assistant' && (message.text ?? message.content) === welcomeMessage.text ? uiLanguage : message.language === 'vi' ? 'vi' : message.language === 'en' ? 'en' : undefined}>
              <div>{message.pending ? <span className="valo-assistant-typing" role="status" aria-label={conversationUi.processing}><i /><i /><i /></span> : (message.role === 'assistant' && (message.text ?? message.content) === welcomeMessage.text ? t('aiBookingUi.welcome') : message.text ?? message.content)}</div>
              {message.services && Array.isArray(message.services) && message.services.length > 0 && (
                <div className="valo-assistant-service-list">
                  {message.services.map((service) => {
                    const isSelected = Array.isArray(draft.serviceIds) && draft.serviceIds.includes(service._id);
                    return (
                      <button
                        key={service._id}
                        type="button"
                        disabled={busy || historyReadOnly}
                        onClick={() => selectChatService(service)}
                        aria-pressed={isSelected}
                        className={`valo-assistant-service-option ${isSelected ? 'is-selected' : ''}`}
                      >
                        {isSelected ? <CheckCircle2 size={16} strokeWidth={2.5} className="valo-assistant-service-icon" /> : <Sparkles size={16} className="valo-assistant-service-icon" />}
                        <span className="valo-assistant-service-name">{service.name}</span>
                        <span className="valo-assistant-service-price">{money(service.price)}</span>
                        <span className="valo-assistant-service-action">
                          {isSelected ? (t('aiBookingUi.selected')) : (t('aiBookingUi.add'))}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              </div>
            </div>
          ))}
          {(busy || turnProcessing || voiceTranscribing) && !replyPending && <div className="valo-assistant-message-row"><img className="valo-assistant-avatar" src="/assets/notification-mascots/success.png" alt="VALO AI" /><div className="valo-assistant-bubble"><span className="valo-assistant-typing" role="status" aria-label={conversationUi.processing}><i /><i /><i /></span></div></div>}
        </div>
        {error && <div role="alert" className="mx-5 mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
        {voicePlaybackError && <div role="status" className="mx-5 mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">{voicePlaybackError}</div>}
        {historyReadOnly && <div className="mx-5 mb-3 flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600">
          <span>{t('aiBookingUi.youAreViewingChatHistoryStart')}</span>
          <button type="button" disabled={sessionLoading} onClick={handleNewBooking} className="shrink-0 rounded-lg bg-yellow-400 px-3 py-2 font-bold text-gray-900">{t('aiBookingUi.newChat')}</button>
        </div>}
        {sessionSaving === 'offline' && hasStarted && <div className="mx-5 mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">{t('aiBookingUi.thisConversationIsSafelyStoredOn')}</div>}
        {manualSuggestion && onSwitchToManual && <button type="button" onClick={onSwitchToManual} className="mx-5 mb-3 rounded-xl border border-yellow-300 bg-yellow-50 px-4 py-2 text-sm font-bold text-yellow-900">{t('aiBookingUi.switchToManualBooking')}</button>}
        <form className="valo-assistant-composer" onSubmit={(event) => { event.preventDefault(); submitMessage(); }}>
          <button type="button" disabled={historyReadOnly || sessionLoading || (replyPending && !speaking) || (busy && !voiceActive && !speaking)} onClick={handleVoiceControl} className={`valo-assistant-mic disabled:opacity-50 ${voiceActive ? "bg-rose-50 text-rose-600" : ""}`} aria-label={speaking ? conversationUi.interruptVoice : voiceActive ? conversationUi.stopVoice : conversationUi.startVoice} title={speaking ? conversationUi.interruptTitle : voiceActive ? conversationUi.stopTitle : conversationUi.startTitle}>{speaking ? <Mic size={19} /> : voiceActive ? <MicOff size={19} /> : <Mic size={19} />}</button>
          <input disabled={historyReadOnly || sessionLoading} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={conversationUi.placeholder} className="disabled:opacity-50" aria-label={conversationUi.inputLabel} />
          <button type="submit" disabled={!prompt.trim() || sessionLoading || historyReadOnly} className="valo-assistant-send disabled:opacity-40" aria-label={conversationUi.send}><Send size={19} /></button>
        </form>
      </section>

      <section className="valo-assistant-preview">
        <div className="mb-5 flex items-center gap-3"><Sparkles size={21} className="text-yellow-500" /><div><h2 className="text-lg font-black text-gray-900">{assistantInfo ? t('aiBookingUi.informationFromValo') : intent === 'CHECK_AVAILABILITY' ? t('aiBookingUi.availableSpaces') : intent === 'VIEW_BOOKING' ? t('aiBookingUi.yourBooking') : intent === 'CANCEL_BOOKING' ? t('aiBookingUi.confirmCancellation') : intent === 'MODIFY_BOOKING' ? t('aiBookingUi.editBooking') : t('aiBookingUi.bookingPreview')}</h2><p className="text-xs text-gray-500">{t('aiBookingUi.changesAreAppliedOnlyAfterYou')}</p></div></div>
        {preview?.items && <div className="mb-4 flex flex-wrap items-center gap-2"><div className="inline-flex rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-black text-amber-800">{t('aiBookingUi.waitingForConfirmationBookingNotCreated')}</div><span className="text-xs font-semibold text-gray-500">{t('aiBookingUi.theSpaceWillBeRecheckedAnd')}</span></div>}

        {success && <div className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-800"><div className="flex items-center gap-2 font-black"><CheckCircle2 size={20} /> {t('aiBookingUi.actionCompleted')}</div><Link to="/customer/booking" className="mt-2 inline-block text-sm font-bold underline">{t('aiBookingUi.viewMyBookings')}</Link></div>}

        {assistantInfo && <div className="mb-5 rounded-2xl border border-yellow-200 bg-yellow-50 p-5 text-sm leading-6 text-gray-800 whitespace-pre-line"><div className="mb-2 text-xs font-black uppercase tracking-wide text-yellow-800">{assistantInfo.intents.map((item) => assistantIntentLabelKeys[item] ? t(assistantIntentLabelKeys[item]) : item).join(' · ')}</div>{localizeAiBookingMessage(assistantInfo.message, language)}{pendingAssistantAction && <div className="mt-4 flex gap-3"><button type="button" disabled={busy || replyPending} onClick={confirmAssistantAction} className="rounded-xl bg-gray-900 px-4 py-2.5 font-black text-white">{pendingAssistantAction.type === 'APPLY_VOUCHER' ? (t('aiBookingUi.applyVoucher')) : conversationUi.confirm}</button><button type="button" disabled={busy || replyPending} onClick={cancelAssistantAction} className="rounded-xl border border-gray-300 bg-white px-4 py-2.5 font-bold">{pendingAssistantAction.type === 'APPLY_VOUCHER' ? (t('aiBookingUi.skip')) : conversationUi.cancel}</button></div>}</div>}

        {!historyReadOnly && !success && !assistantInfo && !target && (
          <div className="mb-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {mapSelectionTargetCount > 1 && <div className="sm:col-span-2 flex flex-wrap gap-2 rounded-xl border border-cyan-100 bg-cyan-50 p-3"><span className="w-full text-xs font-black text-cyan-900">{t('aiBookingUi.editingEachVehicleSeparately')}</span>{mapSelectionTargets.map((item) => <button key={item.index} type="button" onClick={() => setMapTargetIndex(item.index)} className={`rounded-full px-3 py-1.5 text-xs font-bold ${activeMapTargetIndex === item.index ? 'bg-cyan-600 text-white' : 'border border-cyan-200 bg-white text-cyan-800'}`}>{item.licensePlate || `Vehicle ${item.index + 1}`}</button>)}</div>}
            <label className="text-xs font-bold text-gray-500">{t('aiBookingUi.startDate')}<input type="date" min={currentVietnam.today} disabled={busy || replyPending} value={(mapSelectionTargetCount > 1 ? activeMapTarget?.startDate : draft.startDate) || ''} onChange={(event) => changeDraft('startDate', event.target.value)} className={fieldClass} /></label>
            <label className="text-xs font-bold text-gray-500">{t('aiBookingUi.endDate')}<input type="date" min={(mapSelectionTargetCount > 1 ? activeMapTarget?.startDate : draft.startDate) || currentVietnam.today} disabled={busy || replyPending} value={(mapSelectionTargetCount > 1 ? activeMapTarget?.endDate : (draft.endDate || draft.startDate)) || ''} onChange={(event) => changeDraft('endDate', event.target.value)} className={fieldClass} /></label>
            <label className="text-xs font-bold text-gray-500">{t('aiBookingUi.arrivalTime')}<input type="time" step={BOOKING_TIME_STEP_MINUTES * 60} min={(mapSelectionTargetCount > 1 ? activeMapTarget?.startDate : draft.startDate) === currentVietnam.today ? currentVietnam.currentTime : undefined} disabled={busy || replyPending} value={(mapSelectionTargetCount > 1 ? activeMapTarget?.startTime : draft.startTime) || ''} onChange={(event) => changeDraft('startTime', event.target.value)} className={fieldClass} /></label>
            <label className="text-xs font-bold text-gray-500">{t('aiBookingUi.departureTime')}<input type="time" step={BOOKING_TIME_STEP_MINUTES * 60} disabled={busy || replyPending} value={(mapSelectionTargetCount > 1 ? activeMapTarget?.endTime : draft.endTime) || ''} onChange={(event) => changeDraft('endTime', event.target.value)} className={fieldClass} /></label>
            <label className="text-xs font-bold text-gray-500">{t('aiBookingUi.vehicle2')}<select disabled={busy || replyPending || mapSelectionTargetCount > 1} value={mapSelectionTargetCount > 1 ? '' : (draft.vehicleId || '')} onChange={(event) => { const vehicle = vehicles.find((item) => item._id === event.target.value); requestRef.current += 1; confirmationPendingRef.current = false; confirmationKeyRef.current = null; setConversationPhase('IDLE'); updateDraft((current) => applySingleVehicleSelectionToDraft(current, vehicle)); updatePreview(null); setConflicts([]); setMapTargetIndex(0); }} className={fieldClass}><option value="">{mapSelectionTargetCount > 1 ? t('aiBookingUi.editTheListInTheLicense') : t('aiBookingUi.selectAVehicleOrEnterA')}</option>{vehicles.filter((item) => item.status === 'approved' && (!draft.vehicleType || item.vehicleType === draft.vehicleType)).map((vehicle) => <option key={vehicle._id} value={vehicle._id}>{vehicle.licensePlate}</option>)}</select></label>
            <label className="text-xs font-bold text-gray-500">{t('aiBookingUi.licensePlatesCommaSeparatedForMultiple')}<input disabled={busy || replyPending} value={(draft.licensePlates?.length > 1 ? draft.licensePlates.join(', ') : draft.licensePlate) || ''} onChange={(event) => changePlateInput(event.target.value)} className={fieldClass} placeholder="43A12345, 43B20404" /></label>
            <label className="text-xs font-bold text-gray-500">{t('aiBookingUi.floorOptional')}<input disabled={busy || replyPending} value={(mapSelectionTargetCount > 1 ? activeMapTarget?.floorName : draft.floorName) || ''} onChange={(event) => changeDraft('floorName', event.target.value)} className={fieldClass} placeholder={t('aiBookingUi.floor2')} /></label>
            <label className="text-xs font-bold text-gray-500">{t('aiBookingUi.parkingSpaceOptional')}<input disabled={busy || replyPending} value={(mapSelectionTargetCount > 1 ? activeMapTarget?.slotCode : draft.slotCode) || ''} onChange={(event) => changeDraft('slotCode', event.target.value)} className={fieldClass} placeholder="A-015" /></label>
            <button type="button" onClick={refreshPreview} disabled={busy || replyPending} className="sm:col-span-2 rounded-xl border border-yellow-300 bg-yellow-50 px-4 py-3 font-black text-yellow-900 disabled:opacity-50">{t('aiBookingUi.checkAvailabilityAndPriceAgain')}</button>
          </div>
        )}

        {/* Extra services selector in right panel */}
        {services.length > 0 && !success && !historyReadOnly && !assistantInfo && (
          <div className="mb-5 rounded-2xl border border-gray-200 bg-gray-50/50 p-4">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5">
                <Sparkles size={16} className="text-yellow-500" />
                <span className="text-xs font-black uppercase tracking-wider text-gray-900">
                  {t('aiBookingUi.extraServices')}
                </span>
              </div>
              <span className="text-xs font-black text-yellow-700">
                {money(serviceUnitTotal * serviceVehicleCount)}
              </span>
            </div>
            <p className="text-[11px] text-gray-500 mb-2.5">
              {serviceVehicleCount > 1
                ? `Selected services apply to each vehicle (${serviceVehicleCount} vehicles); the displayed total includes every vehicle.`
                : t('aiBookingUi.addVehicleCareServicesToBe')}
            </p>
            <div className="space-y-1.5 max-h-48 overflow-y-auto scrollbar-hidden pr-1">
              {services.map((service) => {
                const isSelected = Array.isArray(draft.serviceIds) && draft.serviceIds.includes(service._id);
                return (
                  <button
                    key={service._id}
                    type="button"
                    disabled={busy || replyPending}
                    onClick={() => toggleDraftService(service)}
                    className={`w-full rounded-xl border px-3 py-2 text-left transition flex items-center justify-between ${
                      isSelected
                        ? 'bg-amber-50/80 border-amber-400 shadow-sm'
                        : 'bg-white border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        isSelected ? 'bg-amber-500 border-amber-500 text-white' : 'border-gray-300 bg-white'
                      }`}>
                        {isSelected && <CheckCircle2 size={12} strokeWidth={3} />}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-xs text-gray-900 leading-tight">{service.name}</div>
                        <div className="text-[10px] text-gray-400 leading-tight">
                          {service.timeCost || 30} {t('aiBookingUi.minutes')} {service.description ? `· ${service.description}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="ml-3 shrink-0 whitespace-nowrap text-right text-xs font-black text-gray-900">{money(service.price)}</div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {conflicts.length > 0 && <div role="alert" className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><div className="mb-2 font-black">{t('aiBookingUi.unableToBook')}</div>{conflicts.map((conflict, index) => <p key={index} className="mb-1">{localizeAiBookingMessage(conflict, language)}</p>)}</div>}

        {preview?.items && <div className="space-y-3">
          {preview.suggestVipPackage && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
              <div className="flex items-start gap-2.5">
                <Sparkles size={20} className="text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-black text-amber-900">{t('aiBookingUi.longStayOptionReviewVipPackages')}</div>
                  <div className="text-xs text-amber-800 mt-0.5">
                    {t('aiBookingUi.thisBookingIsLongerThan7')}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowVipModal(true)}
                className="inline-flex items-center justify-center whitespace-nowrap rounded-xl bg-amber-500 px-4 py-2 text-xs font-black text-white hover:bg-amber-600 transition shadow-sm active:scale-[0.98]"
              >
                {t('aiBookingUi.viewVipPackages')}
              </button>
            </div>
          )}
          {preview.adjacentBookingNotices?.map((notice) => (
            <div key={notice.existingBookingId} className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
              <div className="font-black">{languageRef.current === 'vi' ? 'Lưu ý booking liền kề' : 'Adjacent booking notice'}</div>
              <p className="mt-1">
                {languageRef.current === 'vi'
                  ? `Xe đã có booking ô ${notice.existingSlot}; hai khung cách nhau ${notice.gapMinutes} phút. ${notice.isSameSlotAvailable ? `Hệ thống đã ưu tiên lại ô ${notice.existingSlot} để không phải dời xe.` : 'Ô cũ không trống trong khung mới; bạn cần dời xe đúng giờ nếu xác nhận booking này.'}`
                  : `This vehicle already has space ${notice.existingSlot}; the periods are ${notice.gapMinutes} minutes apart. ${notice.isSameSlotAvailable ? `Space ${notice.existingSlot} was prioritized so the vehicle does not need to move.` : 'The previous space is unavailable for the new period; you must move the vehicle on time if you confirm.'}`}
              </p>
              {notice.requiresGraceMoveNotice && notice.graceEntryTime && (
                <p className="mt-2 font-bold text-cyan-800">
                  {languageRef.current === 'vi'
                    ? `Booking sau mở cửa miễn phí từ ${new Date(notice.graceEntryTime).toLocaleString('vi-VN')}. Hãy chuyển xe sang ${notice.existingSlot} tại thời điểm này nếu đang đỗ ô khác.`
                    : `Free entry for the following booking starts at ${new Date(notice.graceEntryTime).toLocaleString('en-GB')}. Move to ${notice.existingSlot} then if parked elsewhere.`}
                </p>
              )}
            </div>
          ))}
          {preview.items.map((item, index) => {
            const start = vnParts(item.startTime);
            const end = vnParts(item.endTime);
            const serviceNames = draft.reservationItems?.[index]?.serviceNames || draft.serviceNames || [];
            const voucherName = draft.reservationItems?.[index]?.voucherName || (index === 0 ? draft.voucherName : '');
            return (
              <div key={item.clientItemId} className="rounded-2xl border border-gray-200 bg-gray-50 p-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-black text-gray-900">{dayText(start.date)} {start.time} → {dayText(end.date)} {end.time}</div>
                  <div className="text-sm text-gray-500">{item.licensePlate} {t('aiBookingUi.continuousReservation')} {item.floorName} · {item.slotCode}</div>
                  {serviceNames.length > 0 && (
                    <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800 border border-amber-200">
                      <Sparkles size={12} className="text-amber-600" />
                      {t('aiBookingUi.services2')} {serviceNames.join(', ')}
                    </div>
                  )}
                  {voucherName && (
                    <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800">
                      {t('aiBookingUi.voucher')} {voucherName}
                    </div>
                  )}
                </div>
                <strong className="text-yellow-700">{money(preview.quotes?.[index]?.totalAmount)}</strong>
              </div>
            );
          })}
          <div className="rounded-2xl bg-gray-900 p-5 text-white flex justify-between items-center">
            <div>
              <span>{t('aiBookingUi.continuousReservation2')}{preview.durationMinutes ? ` · ${durationText(preview.durationMinutes)}` : ''}</span>
              {Array.isArray(draft.serviceNames) && draft.serviceNames.length > 0 && (
                <div className="text-xs text-yellow-300/80 font-normal mt-0.5">
                  {t('aiBookingUi.includesServices')} {draft.serviceNames.join(', ')}
                </div>
              )}
            </div>
            <strong className="text-xl text-yellow-300">{money(preview.total)}</strong>
          </div>
          {preview.walletBalance < preview.total && <p className="text-sm text-rose-600">{t('aiBookingUi.yourWalletBalanceIs')} {money(preview.walletBalance)}{t('aiBookingUi.youCanScanAQrCode')} {money(preview.total - preview.walletBalance)} {t('aiBookingUi.whenYouConfirm')}</p>}
          <div className="flex gap-3"><button type="button" onClick={() => confirmCreation()} disabled={busy || replyPending || topUpLoading || pendingAssistantAction?.type === 'APPLY_VOUCHER'} className="flex-1 rounded-xl bg-yellow-400 px-4 py-3 font-black text-gray-900 disabled:opacity-50">{preview.walletBalance < preview.total ? t('aiBookingUi.confirmPayByQr') : t('aiBookingUi.confirmBooking')}</button><button type="button" onClick={cancelPreview} disabled={busy || topUpLoading} className="rounded-xl border border-gray-200 px-4 py-3 font-bold text-gray-600 disabled:opacity-50">{t('aiBookingUi.cancel')}</button></div>
        </div>}

        {availability && <p className="rounded-2xl border border-gray-200 p-4 text-sm text-gray-600 whitespace-pre-line">{aiAvailabilityReply(availability, 'en')}</p>}

        {choices.length > 0 && <div className="space-y-2 mb-5">{choices.map((booking) => <button key={booking._id} type="button" onClick={() => selectTarget(booking).catch((caught) => setError(caught.message))} className={`block w-full rounded-xl border p-4 text-left text-sm font-bold ${target?._id === booking._id ? 'border-yellow-400 bg-yellow-50' : 'border-gray-200 hover:border-yellow-300'}`}>{labelBooking(booking)} <span className="ml-2 text-gray-400">{booking.status}</span></button>)}</div>}

        {target && intent === 'VIEW_BOOKING' && <div className="rounded-2xl bg-gray-50 p-5 text-sm"><p className="font-black">{labelBooking(target)}</p><p>{t('aiBookingUi.status')} {target.status}</p><p>{t('aiBookingUi.amountPaid')} {money(target.prepaidAmount)}</p></div>}
        {target && intent === 'CANCEL_BOOKING' && actionQuote && <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5"><p className="font-black text-gray-900">{labelBooking(target)}</p><p className="mt-2 text-sm text-gray-700">{t('aiBookingUi.estimatedRefund')} {money(actionQuote.refundAmount)}</p><div className="mt-4 flex gap-3"><button type="button" disabled={busy || replyPending} onClick={confirmExistingAction} className="rounded-xl bg-rose-600 px-4 py-3 font-black text-white">{t('aiBookingUi.confirmCancellation')}</button><button type="button" onClick={cancelExistingSelection} className="rounded-xl border border-gray-200 bg-white px-4 py-3 font-bold">{t('aiBookingUi.keepBooking')}</button></div></div>}
        {target && intent === 'MODIFY_BOOKING' && edit && <div className="rounded-2xl bg-gray-50 p-5 space-y-3"><p className="font-black">{labelBooking(target)}</p><div className="grid grid-cols-2 gap-3"><label className="text-xs font-bold">{t('aiBookingUi.arrivalDate')}<input type="date" value={edit.startDate} disabled={target.status !== 'PAID'} onChange={(event) => { setEdit((current) => ({ ...current, startDate: event.target.value })); setActionQuote(null); }} className={`${fieldClass} disabled:opacity-50`} /></label><label className="text-xs font-bold">{t('aiBookingUi.arrivalTime')}<input type="time" value={edit.startTime} disabled={target.status !== 'PAID'} onChange={(event) => { setEdit((current) => ({ ...current, startTime: event.target.value })); setActionQuote(null); }} className={`${fieldClass} disabled:opacity-50`} /></label><label className="text-xs font-bold">{t('aiBookingUi.departureDate')}<input type="date" value={edit.endDate} onChange={(event) => { setEdit((current) => ({ ...current, endDate: event.target.value })); setActionQuote(null); }} className={fieldClass} /></label><label className="text-xs font-bold">{t('aiBookingUi.departureTime')}<input type="time" value={edit.endTime} onChange={(event) => { setEdit((current) => ({ ...current, endTime: event.target.value })); setActionQuote(null); }} className={fieldClass} /></label></div><p className="text-xs text-gray-500">{target.status === 'PAID' ? t('aiBookingUi.theSystemWillCheckAvailabilityAnd') : t('aiBookingUi.theVehicleHasEnteredTheParking')}</p>{actionQuote?.editKey && <div className="rounded-xl border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-900"><div className="flex justify-between"><span>{t('aiBookingUi.newTotal')}</span><strong>{money(actionQuote.newPrice)}</strong></div><div className="mt-1 flex justify-between"><span>{actionQuote.extraAmount > 0 ? t('aiBookingUi.additionalPayment') : 'Refund'}</span><strong>{money(actionQuote.extraAmount || actionQuote.refundAmount || 0)}</strong></div></div>}<div className="flex gap-3"><button type="button" disabled={busy || replyPending} onClick={confirmExistingAction} className="rounded-xl bg-yellow-400 px-4 py-3 font-black">{actionQuote?.editKey ? t('aiBookingUi.confirmChanges') : t('aiBookingUi.checkPriceDifference')}</button><button type="button" onClick={cancelExistingSelection} className="rounded-xl border border-gray-200 bg-white px-4 py-3 font-bold">{t('aiBookingUi.cancel')}</button></div></div>}

        {historyReadOnly && !preview && !availability && !choices.length && !success && !conflicts.length && !assistantInfo && <div className="flex min-h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-gray-200 bg-gray-50 text-center text-gray-400"><CalendarDays size={32} className="mb-3" /><p className="text-sm">{t('aiBookingUi.yourSavedConversationIsDisplayedAlongside')}</p></div>}
      </section>
      </ResizableAssistantShell>

      <section className="xl:col-span-12 rounded-3xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 px-2 pb-3 pt-2">
          <div>
            <div className="flex items-center gap-2">
              <MapPin size={20} className="text-cyan-500" />
              <h2 className="text-lg font-black text-gray-900">{showLiveMap ? t('aiBookingUi.liveParkingMap') : t('aiBookingUi.parkingMapForYourBooking')}</h2>
            </div>
            <p className="mt-1 text-sm font-medium text-gray-500">
              {!showLiveMap && mapRangeStart && mapRangeEnd
                ? t('aiBookingUi.mapRange', { start: dayText(mapRangeStart.date) + ' ' + mapRangeStart.time, end: dayText(mapRangeEnd.date) + ' ' + mapRangeEnd.time })
                : t('aiBookingUi.currentAvailabilityOnTheSelectedFloor')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {mapFloorAvailableCount !== null && (
              <div className="rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-600">
                {t('aiBookingUi.availableOnFloor', { count: mapFloorAvailableCount })}
              </div>
            )}
            <button type="button" onClick={() => showLiveMap ? refreshLiveMap().catch(() => {}) : refreshMapAvailability()} disabled={mapRefreshing || !mapFloorId} className="rounded-xl border border-gray-200 bg-white p-2.5 text-gray-600 transition hover:border-cyan-300 hover:text-cyan-600 disabled:opacity-40" aria-label={t('aiBookingUi.refreshParkingMap')}>
              <RefreshCw size={17} className={mapRefreshing ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {mapSelectionTargetCount > 1 && (
          <div className="mx-2 mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-cyan-100 bg-cyan-50 p-3">
            <span className="mr-1 text-xs font-black text-cyan-900">{t('aiBookingUi.selectingASpaceFor')}</span>
            {mapSelectionTargets.map((target) => (
              <button key={target.index} type="button" onClick={() => setMapTargetIndex(target.index)} className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${activeMapTargetIndex === target.index ? 'bg-cyan-600 text-white' : 'border border-cyan-200 bg-white text-cyan-800'}`}>
                {target.licensePlate || `Vehicle ${target.index + 1}`}{target.slotCode ? ` · ${target.slotCode}` : ''}
              </button>
            ))}
          </div>
        )}

        {displayedMapError && <div role="alert" className="mx-2 mb-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800">{displayedMapError}</div>}

        <div className="relative h-[500px] w-full overflow-hidden rounded-2xl border border-[#0b0e16] bg-[#0b0e16] shadow-inner">
          {mapFloors.length > 0 && (
            <div className="absolute left-0 right-0 top-4 z-30 flex flex-wrap justify-center gap-2 px-4">
              {mapFloors.map((floor) => (
                <button key={floor._id} type="button" onClick={() => onMapFloorSelect?.(floor._id)} className={`rounded-full px-6 py-1.5 text-xs font-bold shadow-sm transition-all ${mapFloorId === floor._id ? 'bg-cyan-500 text-white shadow-lg shadow-cyan-500/20' : 'border border-white/10 bg-[#181c23]/80 text-gray-400 backdrop-blur hover:bg-[#1f242d]/80 hover:text-white'}`}>
                  {floor.name}
                </button>
              ))}
            </div>
          )}

          {mapRefreshing && (!showLiveMap || liveMapSlots === null) && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#0b0e16]/70 text-center backdrop-blur-sm">
              <Loader2 size={36} className="mb-3 animate-spin text-cyan-400" />
              <p className="font-black text-white">{t('aiBookingUi.updatingAvailability')}</p>
            </div>
          )}

          {mapFloors.length ? (
            <ParkingMapViewer
              floors={mapFloors}
              currentFloorId={mapFloorId}
              onFloorSelect={onMapFloorSelect}
              activeSessions={mapActiveSessions}
              dbSlots={mapDbSlots}
              activeHolds={mapActiveHolds}
              liveSlots={showLiveMap ? liveMapSlots || [] : null}
              availableSlots={mapAvailableSlots}
              selectedSlotId={selectedMapSlots}
              onSelectSlot={selectMapSlot}
              vehicleType={showLiveMap ? liveMapVehicleType : mapVehicleType}
              allowScheduledAvailabilityOverride
              is2DMode
              hideUI
              staticFit
              readOnly={busy || (showLiveMap && Boolean(mapRangeKey))}
              theme="dark"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center text-center text-gray-400">
              <MapPin size={36} className="mb-3 text-cyan-500" />
              <p className="font-bold text-white">{t('aiBookingUi.noParkingMapAvailable')}</p>
            </div>
          )}

          <div className="pointer-events-none absolute bottom-4 left-0 right-0 z-30 flex justify-center px-4">
            <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-4 rounded-full border border-white/10 bg-[#181c23]/80 px-5 py-2.5 shadow-lg backdrop-blur">
              <span className="hidden text-[10px] font-black uppercase tracking-widest text-cyan-400 sm:block">{t('aiBookingUi.legend')}</span>
              <span className="flex items-center gap-1.5 text-[10px] font-bold text-gray-300"><i className="h-3.5 w-3.5 rounded-sm border border-gray-300 bg-white" />{t('aiBookingUi.available')}</span>
              <span className="flex items-center gap-1.5 text-[10px] font-bold text-gray-300"><i className="h-3.5 w-3.5 rounded-sm border border-rose-600 bg-rose-200" />{t('aiBookingUi.occupied')}</span>
              <span className="flex items-center gap-1.5 text-[10px] font-bold text-gray-300"><i className="h-3.5 w-3.5 rounded-sm border border-cyan-400 bg-cyan-500" />{t('aiBookingUi.selected')}</span>
              <span className="flex items-center gap-1.5 text-[10px] font-bold text-yellow-500"><i className="h-3.5 w-3.5 rounded-sm border border-yellow-500 bg-yellow-100" />{t('aiBookingUi.vip')}</span>
              <span className="flex items-center gap-1.5 text-[10px] font-bold text-orange-500"><i className="h-3.5 w-3.5 rounded-sm border border-orange-500 bg-orange-100" />{t('aiBookingUi.heldBooked')}</span>
              <span className="flex items-center gap-1.5 text-[10px] font-bold text-gray-300"><i className="h-3.5 w-3.5 rounded-sm border border-red-500 bg-red-200" />{t('aiBookingUi.maintenance')}</span>
            </div>
          </div>
        </div>
      </section>

      {showTopUpModal && topUpData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/60 p-4 backdrop-blur-md">
          <div className="flex w-full max-w-sm flex-col items-center rounded-3xl border border-gray-100 bg-white p-8 text-center shadow-2xl">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-rose-50 text-rose-500 shadow-sm">
              <AlertCircle size={32} />
            </div>
            <h2 className="mb-1 text-2xl font-black text-gray-900">{conversationUi.insufficient}</h2>
            <p className="mb-6 text-sm font-medium text-gray-500">
              {conversationUi.topUpPrefix} <span className="font-bold text-gray-900">{money(topUpData.amount)}</span> {conversationUi.topUpSuffix}
            </p>

            {!paymentTime?.expired && <div className="mb-4 rounded-2xl border border-gray-100 bg-gray-50 p-4 shadow-inner">
              {topUpData.qrCode ? (
                <QRCodeSVG value={String(topUpData.qrCode)} size={200} />
              ) : (
                <div className="flex h-[200px] w-[200px] items-center justify-center text-sm font-medium text-gray-400">{conversationUi.noQr}</div>
              )}
            </div>}

            {!paymentTime?.expired && <p className="mb-6 text-xs font-medium text-gray-500">
              {conversationUi.scanQr}<br />
              {topUpData.checkoutUrl && <>{conversationUi.alternatively} <a href={topUpData.checkoutUrl} target="_blank" rel="noreferrer" className="font-bold text-blue-500 hover:underline">{conversationUi.checkout}</a>.</>}
            </p>}
            <p className="mb-4 text-sm font-semibold tabular-nums">
              {paymentTime ? (paymentTime.expired
                ? (language === 'vi' ? 'QR đã hết hạn. Đang kiểm tra giao dịch…' : 'QR expired. Checking payment…')
                : (language === 'vi' ? 'Thời gian thanh toán còn ' : 'Time to pay: ') + paymentTime.label)
                : (language === 'vi' ? 'Chưa có thông tin hạn thanh toán.' : 'Payment deadline is unavailable.')}
            </p>

            <div className="mb-6 flex items-center justify-center gap-2 text-sm font-black text-yellow-600">
              <Loader2 size={16} className="animate-spin" />
              {topUpSuccess ? conversationUi.received : conversationUi.waitingPayment}
            </div>

            <button type="button" disabled={topUpSuccess || topUpLoading} onClick={cancelPendingTopUp} className="w-full rounded-2xl bg-gray-100 py-3.5 font-bold text-gray-700 transition hover:bg-gray-200 disabled:opacity-50">
              {topUpLoading ? conversationUi.cancelling : conversationUi.cancel}
            </button>
          </div>
        </div>
      )}

      <VipPackageModal
        isOpen={showVipModal}
        onClose={() => setShowVipModal(false)}
        onSubscribed={(vipInfo) => {
          const currentLanguage = languageRef.current;
          requestRef.current += 1;
          setShowVipModal(false);
          completeCurrentSession('VIP_PURCHASE');
          clearResult();
          clearPendingBookingPayment('quick');
          updateDraft({ __language: currentLanguage, __languageLocked: false });
          intentRef.current = 'UNKNOWN';
          setIntent('UNKNOWN');
          setConversationPhase('IDLE');
          say(currentLanguage === 'vi'
            ? `Chúc mừng bạn đã đăng ký thành công ${vipInfo.package?.name}! Ô ${vipInfo.slotCode} tại ${vipInfo.floorName} đã là ô VIP riêng của bạn. Bản booking theo giờ đang chờ đã được đóng; bạn có thể dùng trực tiếp ô VIP mà không cần đặt lại.`
            : `${vipInfo.package?.name} has been activated successfully. Space ${vipInfo.slotCode} on ${vipInfo.floorName} is now your dedicated VIP space. The pending hourly-booking draft has been closed; you can use the VIP space directly without booking it again.`);
          if (onVehiclesChanged) onVehiclesChanged();
        }}
      />

      <PolicyAcceptancePrompt
        open={policyItems.length > 0}
        missingPolicies={policyItems}
        onClose={() => {
          pendingPolicyActionRef.current = null;
          setPolicyItems([]);
        }}
        onAccepted={() => {
          const resumeAction = pendingPolicyActionRef.current;
          pendingPolicyActionRef.current = null;
          setPolicyItems([]);
          if (resumeAction) {
            resumeAction();
          } else {
            say(languageRef.current === 'vi'
              ? 'Đã chấp nhận chính sách.'
              : 'The policies have been accepted.');
          }
        }}
      />
    </div>
  );
}
