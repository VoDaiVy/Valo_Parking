import { useLanguage } from '../../i18n/hooks/useLanguage';
import TelegramReceiptModal from '../../components/TelegramReceiptModal';
import BookingSuccessModal from '../../components/Customer/BookingSuccessModal';
import { bookingConfirmationSummary } from '../../utils/bookingConfirmation';
import { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import {
  AlertCircle,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Loader2,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  Sparkles,
  Ticket,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import ParkingMapViewer from '../../components/ParkingMapViewer';
import AIBusynessForecast from '../../components/AIBusynessForecast';
import VipPackageModal from '../../components/Customer/VipPackageModal';
import { getLiveMapData } from '../../services/parkingFloorService';
import { getLiveParkingSlots, isLiveParkingSlotBookable } from '../../utils/aiParkingLookup';

import AiBookingPanel from '../../components/Customer/AiBookingPanel';
import { useSocket } from '../../hooks/useSocket';



import PolicyAcceptancePrompt from '../../components/policies/PolicyAcceptancePrompt';
import { extractMissingPolicies, isPolicyAcceptanceRequired } from '../../utils/policyErrors';
import { getServices } from '../../services/extraServiceApi';
import { isValidLicensePlate } from '../../utils/licensePlate';
import { getMyVehicles } from '../../services/vehicleService';
import { getWalletInfo } from '../../services/walletService';
import { apiFetch } from '../../services/api';
import {
  createBulkBooking,
  createBookingHold,
  getAvailableBookingSlots,
  quoteBooking,
  quoteBulkBooking,
  releaseBookingHold,
  getActiveHolds,
  getMyBookings,
  extendBooking,
  quoteManualBookingContinuation,
  validateBookingVehicleAvailability,
} from '../../services/bookingService';
import { QRCodeSVG } from 'qrcode.react';
import { createTopUpUrl, getTopUpStatus } from '../../services/walletService';
import { usePaymentTimeLeft } from '../../utils/usePaymentTimeLeft';
import { clearPendingBookingPayment, expiredBookingPaymentMessage, readPendingBookingPayment, writePendingBookingPayment } from '../../utils/pendingBookingPayment';
import {
  filterUnexpiredBookingCart,
  readBookingCart,
  reconcileBookingCart,
  writeBookingCart,
} from '../../utils/bookingCartStorage';
import { findRequestedService } from '../../utils/bookingNavigation';
import {
  findNextBookingForPrepend,
  findPreviousBookingForExtension,
} from '../../utils/bookingContinuation';
import { parkingSlotKey, projectScheduledParkingMap } from '../../utils/scheduledParkingMap';
import { getVipBookingSelection } from '../../utils/vipBookingPolicy';
import { getMyVouchers } from '../../services/loyaltyService';
import {
  BOOKING_CLOCK_OPTIONS,
  MIN_BOOKING_DURATION_MINUTES,
  roundUpToBookingStep,
} from '../../utils/bookingTimePolicy';

const BOOKING_SUCCESS_REDIRECT_SECONDS = 5;
const formatMoneyWithLocale = (value = 0, locale) => `${Number(value || 0).toLocaleString(locale)} VND`;
const continuationErrorKeys = {
  BOOKING_CONTINUATION_ENDED: 'ended',
  BOOKING_CONTINUATION_CHECK_IN_EXPIRED: 'checkInExpired',
  BOOKING_EXTENSION_TOO_SHORT: 'tooShort',
};
const continuationErrorMessage = (response, t) => {
  const key = continuationErrorKeys[response?.data?.code];
  if (key) return t(`booking.continuation.${key}`);
  if (response?.status !== 404 && response?.data?.message) return response.data.message;
  return t('booking.continuation.unavailable');
};
const cartItemBaseAmount = (item) =>
  Number(item.baseTotalAmount ?? (Number(item.totalAmount ?? 0) + Number(item.voucherDiscount ?? 0)));
const cartItemAmounts = (item, quote) => {
  const parking = Number(quote?.pricingPreview?.adjustedTotal ?? item.parkingAmount ?? 0);
  const base = cartItemBaseAmount(quote ?? item);
  const total = Number(quote?.totalAmount ?? item.totalAmount ?? 0);
  return { parking, services: Math.max(0, base - parking), base, total };
};

const toDateTimeLocal = (date) => {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const getLocalDateString = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().split('T')[0];
};

const getLocalTimeString = () => {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
};

const getMinEndTimeStr = (startStr) => {
  let [h, m] = startStr.split(':').map(Number);
  m += MIN_BOOKING_DURATION_MINUTES;
  if (m >= 60) {
    h += 1;
    m -= 60;
  }
  if (h >= 24) return '24:00';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

const getInitialTimeRange = () => {
  const start = roundUpToBookingStep(new Date(), { strictlyFuture: true });

  // Default checkout is 30 minutes after check-in
  const end = new Date(start);
  end.setMinutes(end.getMinutes() + MIN_BOOKING_DURATION_MINUTES);

  return {
    startTime: toDateTimeLocal(start),
    endTime: toDateTimeLocal(end),
  };
};

const formatDateTime = (value, locale) =>
  new Date(value).toLocaleString(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
  });

const createClientItemId = () => (
  window.crypto?.randomUUID?.() || `item-${Date.now()}-${Math.random().toString(16).slice(2)}`
);

const toItemErrorMap = (itemErrors = []) =>
  itemErrors.reduce((acc, itemError) => {
    if (itemError.clientItemId) {
      acc[itemError.clientItemId] = itemError;
    }
    return acc;
  }, {});

const parseLocalDate = (value) => {
  const [year, month, day] = String(value || '').split('-').map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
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
    if (numbers.length === 5) { formattedNumbers = `${numbers.slice(0, 3)}.${numbers.slice(3)}`; }
    const isMotorbike = /\d/.test(series);
    if (isMotorbike) return `${province}-${series} ${formattedNumbers}`;
    else return `${province}${series} - ${formattedNumbers}`;
  }
  return null;
};

const formatLocalDateValue = (date) => {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const formatDateButtonLabel = (value, locale) => {
  const date = parseLocalDate(value);
  return date
    ? date.toLocaleDateString(locale, {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : '—';
};

const isSameCalendarDay = (left, right) =>
  Boolean(
    left &&
    right &&
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate(),
  );

const CustomDatePicker = ({ value, minDate, onChange }) => {
  const { language, t } = useLanguage();
  const locale = language === 'vi' ? 'vi-VN' : 'en-US';
  const [isOpen, setIsOpen] = useState(false);
  const selectedDate = parseLocalDate(value);
  const minimumDate = parseLocalDate(minDate);
  const [viewDate, setViewDate] = useState(() => selectedDate || new Date());
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handlePointerDown = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const calendarDays = useMemo(() => {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const gridStart = new Date(year, month, 1 - firstWeekday);

    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(gridStart);
      date.setDate(gridStart.getDate() + index);
      return date;
    });
  }, [viewDate]);

  const previousMonthEnd = new Date(
    viewDate.getFullYear(),
    viewDate.getMonth(),
    0,
  );
  const previousDisabled = Boolean(
    minimumDate && previousMonthEnd < minimumDate,
  );
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const changeMonth = (offset) => {
    setViewDate(
      (current) => new Date(current.getFullYear(), current.getMonth() + offset, 1),
    );
  };

  const selectDate = (date) => {
    if (minimumDate && date < minimumDate) return;
    onChange(formatLocalDateValue(date));
    setIsOpen(false);
  };

  const toggleCalendar = () => {
    if (!isOpen && selectedDate) {
      setViewDate(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1));
    }
    setIsOpen((current) => !current);
  };

  return (
    <div className="booking-date-picker relative h-full min-w-0 flex-[1.35]" ref={dropdownRef}>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={toggleCalendar}
        className="flex h-full w-full items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 text-left text-sm font-semibold text-gray-800 outline-none transition hover:border-gold/50 focus:border-gold focus:ring-1 focus:ring-gold"
      >
        <Calendar size={15} className="shrink-0 text-gray-400" />
        <span className="min-w-0 flex-1 truncate">{formatDateButtonLabel(value, locale)}</span>
        <ChevronDown
          size={14}
          className={`shrink-0 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label={t('booking.chooseDate')}
          className="absolute left-0 top-full z-[60] mt-2 w-[min(292px,calc(100vw-64px))] rounded-3xl border border-gray-100 bg-white p-4 shadow-2xl animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="mb-4 flex items-center justify-between">
            <div>
              <div className="text-[10px] font-black uppercase tracking-[0.18em] text-gray-400">
                {t('booking.chooseDate')}
              </div>
              <div className="mt-0.5 text-base font-black text-gray-900">
                {viewDate.toLocaleDateString(locale, {
                  month: 'long',
                  year: 'numeric',
                })}
              </div>
            </div>
            <div className="flex gap-1">
              <button
                type="button"
                aria-label={t('booking.previousMonth')}
                disabled={previousDisabled}
                onClick={() => changeMonth(-1)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ChevronLeft size={17} />
              </button>
              <button
                type="button"
                aria-label={t('booking.nextMonth')}
                onClick={() => changeMonth(1)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 transition hover:bg-gray-100 hover:text-gray-900"
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </div>

          <div className="mb-1 grid grid-cols-7">
            {Array.from({ length: 7 }, (_, index) => (
              <div
                key={index}
                className="py-1 text-center text-[10px] font-black uppercase tracking-wider text-gray-400"
              >
                {new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 7 + index))}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-y-1">
            {calendarDays.map((date) => {
              const isOutsideMonth = date.getMonth() !== viewDate.getMonth();
              const isDisabled = Boolean(minimumDate && date < minimumDate);
              const isSelected = isSameCalendarDay(date, selectedDate);
              const isToday = isSameCalendarDay(date, today);

              return (
                <button
                  key={formatLocalDateValue(date)}
                  type="button"
                  disabled={isDisabled}
                  aria-label={date.toLocaleDateString(locale)}
                  aria-pressed={isSelected}
                  onClick={() => selectDate(date)}
                  className={`mx-auto flex h-9 w-9 items-center justify-center rounded-xl text-xs font-bold transition ${
                    isSelected
                      ? 'bg-gold text-black shadow-md shadow-gold/25'
                      : isDisabled
                        ? 'cursor-not-allowed text-gray-200'
                        : isOutsideMonth
                          ? 'text-gray-300 hover:bg-gray-50 hover:text-gray-500'
                          : 'text-gray-700 hover:bg-gold/10 hover:text-gold'
                  } ${isToday && !isSelected ? 'ring-1 ring-inset ring-gold/50 text-gold' : ''}`}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-gray-100 pt-3">
            <span className="text-[10px] font-semibold text-gray-400">
              {minimumDate ? t('booking.dateFrom', { date: formatDateButtonLabel(minDate, locale) }) : ''}
            </span>
            <button
              type="button"
              disabled={Boolean(minimumDate && today < minimumDate)}
              onClick={() => selectDate(today)}
              className="rounded-xl px-3 py-2 text-xs font-black text-gold transition hover:bg-gold/10 disabled:cursor-not-allowed disabled:opacity-30"
            >
              {t('booking.today')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const CustomTimePicker = ({ value, onChange, options, minTime }) => {
  const { t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Scroll to the current time position when opening the dropdown
  useEffect(() => {
    if (isOpen && dropdownRef.current) {
      const activeEl = dropdownRef.current.querySelector('.active-time');
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'center', behavior: 'auto' });
      }
    }
  }, [isOpen]);

  return (
    <div className="booking-time-picker relative h-full min-w-0 flex-1" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="h-full w-full min-w-0 rounded-xl bg-gray-50 border border-gray-200 px-3 text-sm font-semibold text-gray-800 outline-none focus:border-gold focus:ring-1 focus:ring-gold hover:border-gold/50 transition flex items-center justify-between"
      >
        <div className="flex items-center gap-1.5">
          <Clock size={14} className="text-gray-400" />
          <span>{value}</span>
        </div>
        <ChevronDown size={14} className={`text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div className="absolute top-full right-0 mt-2 w-36 max-h-64 overflow-y-auto bg-white border border-gray-100 rounded-2xl shadow-2xl z-50 py-2 time-scrollbar animate-in fade-in zoom-in-95 duration-100">
          <div className="px-3 pb-2 mb-2 border-b border-gray-100">
            <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{t('booking.selectTime')}</span>
          </div>
          {options.map((time) => {
            const isActive = value === time;
            const isDisabled = minTime && time < minTime;
            return (
              <div
                key={time}
                onClick={() => {
                  if (isDisabled) return;
                  onChange(time);
                  setIsOpen(false);
                }}
                className={`mx-2 px-3 py-2.5 rounded-xl text-sm font-medium transition flex items-center justify-between ${
                  isDisabled
                    ? 'text-gray-300 bg-gray-50/50 cursor-not-allowed'
                    : isActive 
                      ? 'bg-gold/10 text-gold font-bold active-time cursor-pointer' 
                      : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900 cursor-pointer'
                }`}
              >
                {time}
                {isActive && <div className="w-1.5 h-1.5 rounded-full bg-gold"></div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

const getVehicleOptionLabel = (vehicle, fallback) =>
  [vehicle.licensePlate, [vehicle.brand, vehicle.model].filter(Boolean).join(' ') || fallback].filter(Boolean).join(' - ');

const CustomVehiclePicker = ({ value, vehicles, onChange }) => {
  const { t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);
  const selectedVehicle = vehicles.find((vehicle) => vehicle._id === value);
  const selectedLabel = selectedVehicle
    ? getVehicleOptionLabel(selectedVehicle, t('booking.vehicle'))
    : t('booking.manualPlate');

  useEffect(() => {
    const handlePointerDown = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const selectOption = (nextValue) => {
    onChange(nextValue);
    setIsOpen(false);
  };

  return (
    <div className="relative mt-1" ref={dropdownRef}>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        onClick={() => setIsOpen((current) => !current)}
        className="flex h-11 w-full items-center justify-between rounded-xl border border-gray-200 bg-gray-50 px-3 text-left text-sm font-semibold text-gray-800 outline-none transition hover:border-gold/50 focus:border-gold focus:ring-1 focus:ring-gold"
      >
        <span className="min-w-0 truncate">{selectedLabel}</span>
        <ChevronDown
          size={15}
          className={`ml-3 shrink-0 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          className="time-scrollbar absolute left-0 right-0 top-full z-50 mt-2 max-h-64 overflow-y-auto rounded-2xl border border-gray-100 bg-white py-2 shadow-2xl animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="mb-2 border-b border-gray-100 px-4 pb-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">
              {t('booking.selectVehicle')}
            </span>
          </div>

          {vehicles.map((vehicle) => {
            const isActive = value === vehicle._id;
            return (
              <button
                key={vehicle._id}
                type="button"
                role="option"
                aria-selected={isActive}
                onClick={() => selectOption(vehicle._id)}
                className={`mx-2 flex w-[calc(100%_-_1rem)] items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm transition ${
                  isActive
                    ? 'bg-gold/10 font-bold text-gold'
                    : 'font-medium text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                <span className="min-w-0 truncate">{getVehicleOptionLabel(vehicle, t('booking.vehicle'))}</span>
                {isActive && <span className="ml-3 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />}
              </button>
            );
          })}

          <button
            type="button"
            role="option"
            aria-selected={value === ''}
            onClick={() => selectOption('')}
            className={`mx-2 flex w-[calc(100%_-_1rem)] items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm transition ${
              value === ''
                ? 'bg-gold/10 font-bold text-gold'
                : 'font-medium text-gray-600 hover:bg-gray-50 hover:text-gray-900'
            }`}
          >
            <span>{t('booking.manualPlate')}</span>
            {value === '' && <span className="ml-3 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />}
          </button>
        </div>
      )}
    </div>
  );
};

const getVoucherBenefitLabel = (voucher, t, formatMoney) => {
  const benefit = voucher?.benefitSnapshot || {};
  if (benefit.type === 'FIXED_DISCOUNT') return `${formatMoney(benefit.discountAmount)} off - minimum ${formatMoney(benefit.minimumAmount)}`;
  if (benefit.type === 'PERCENT_DISCOUNT') {
    return `${Number(benefit.discountPercent || 0)}% off this booking`;
  }
  if (benefit.type === 'FREE_SERVICE') {
    return t('booking.freeService', { name: benefit.serviceId?.name || t('booking.includedService') });
  }
  return benefit.description || t('booking.voucherReward');
};

const getVoucherExpiryLabel = (voucher, t, locale) => {
  const expiresAt = new Date(voucher?.expiresAt);
  if (Number.isNaN(expiresAt.getTime())) return t('booking.noExpiry');
  return t('booking.expires', { date: expiresAt.toLocaleDateString(locale) });
};

const CustomVoucherPicker = ({ value, vouchers, onChange }) => {
  const { language, t } = useLanguage();
  const locale = language === 'vi' ? 'vi-VN' : 'en-US';
  const formatMoney = (value) => formatMoneyWithLocale(value, locale);
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);
  const selectedVoucher = vouchers.find((voucher) => voucher._id === value);

  useEffect(() => {
    const handlePointerDown = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) setIsOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const selectVoucher = (voucherId) => {
    onChange(voucherId);
    setIsOpen(false);
  };

  return (
    <div className="booking-voucher-picker relative" ref={dropdownRef}>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        onClick={() => setIsOpen((current) => !current)}
        className={`group flex min-h-12 w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left outline-none transition duration-200 active:scale-[0.995] ${
          selectedVoucher
            ? 'border-emerald-200 bg-emerald-50/70 shadow-[0_8px_24px_rgba(5,150,105,0.08)] hover:border-emerald-300'
            : 'border-gray-200 bg-white hover:border-gold/60 hover:bg-amber-50/30'
        } focus:border-gold focus:ring-2 focus:ring-gold/20`}
      >
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${selectedVoucher ? 'bg-emerald-600 text-white' : 'bg-amber-50 text-amber-600'}`}>
          <Ticket size={16} strokeWidth={2.2} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-extrabold text-gray-900">
            {selectedVoucher?.benefitSnapshot?.name || t('booking.noVoucher')}
          </span>
          <span className="mt-0.5 block truncate text-[11px] font-medium text-gray-500">
            {selectedVoucher
              ? `${getVoucherBenefitLabel(selectedVoucher, t, formatMoney)} · ${getVoucherExpiryLabel(selectedVoucher, t, locale)}`
              : vouchers.length > 0 ? t('booking.voucherCount', { count: vouchers.length }) : t('booking.noRewards')}
          </span>
        </span>
        {selectedVoucher && (
          <span className="hidden rounded-md bg-emerald-100 px-2 py-1 text-[10px] font-black uppercase tracking-wide text-emerald-700 sm:inline-flex">
            {t('booking.applied')}
          </span>
        )}
        <ChevronDown size={16} className={`shrink-0 text-gray-400 transition-transform duration-200 ${isOpen ? 'rotate-180 text-gold' : 'group-hover:text-gray-600'}`} />
      </button>

      {isOpen && (
        <div role="listbox" className="time-scrollbar absolute left-0 right-0 top-full z-50 mt-2 max-h-80 overflow-y-auto rounded-2xl border border-gray-100 bg-white p-2 shadow-[0_24px_60px_rgba(31,41,55,0.18)]">
          <div className="flex items-center justify-between px-2 pb-2 pt-1">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.16em] text-gray-400">{t('booking.chooseReward')}</p>
              <p className="mt-0.5 text-[11px] font-medium text-gray-500">{t('booking.oneVoucher')}</p>
            </div>
            <span className="rounded-md bg-amber-50 px-2 py-1 text-[10px] font-extrabold tabular-nums text-amber-700">{t('booking.availableCount', { count: vouchers.length })}</span>
          </div>

          <button
            type="button"
            role="option"
            aria-selected={!value}
            onClick={() => selectVoucher('')}
            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition duration-150 active:scale-[0.99] ${!value ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
          >
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${!value ? 'bg-white/10 text-white' : 'bg-gray-100 text-gray-500'}`}><Ticket size={15} /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-bold">{t('booking.noVoucher')}</span><span className={`block text-[11px] ${!value ? 'text-white/55' : 'text-gray-400'}`}>{t('booking.withoutReward')}</span></span>
            {!value && <Check size={16} className="shrink-0 text-gold" strokeWidth={3} />}
          </button>

          {vouchers.length > 0 && <div className="my-2 h-px bg-gray-100" />}
          {vouchers.map((voucher) => {
            const isSelected = value === voucher._id;
            return (
              <button
                key={voucher._id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => selectVoucher(voucher._id)}
                className={`mb-1 flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition duration-150 last:mb-0 active:scale-[0.99] ${
                  isSelected
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    : 'border-transparent text-gray-700 hover:border-amber-100 hover:bg-amber-50/60'
                }`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${isSelected ? 'bg-emerald-600 text-white' : 'bg-amber-100 text-amber-700'}`}><Ticket size={17} strokeWidth={2.2} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><span className="truncate text-sm font-black text-gray-900">{voucher.benefitSnapshot?.name || t('booking.voucher')}</span>{isSelected && <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-emerald-700">{t('booking.selected')}</span>}</span>
                  <span className="mt-1 block truncate text-[11px] font-semibold text-emerald-700">{getVoucherBenefitLabel(voucher, t, formatMoney)}</span>
                  <span className="mt-0.5 block text-[10px] font-medium tabular-nums text-gray-400">{getVoucherExpiryLabel(voucher, t, locale)}</span>
                </span>
                {isSelected && <Check size={17} className="shrink-0 text-emerald-600" strokeWidth={3} />}
              </button>
            );
          })}

          {vouchers.length === 0 && (
            <div className="px-4 py-6 text-center"><p className="text-sm font-bold text-gray-700">{t('booking.noVouchers')}</p><p className="mt-1 text-xs text-gray-400">{t('booking.rewardsHint')}</p></div>
          )}
        </div>
      )}
    </div>
  );
};

export default function CreateBookingPage() {
  const { language, t } = useLanguage();
  const locale = language === 'vi' ? 'vi-VN' : 'en-US';
  const formatMoney = (value) => formatMoneyWithLocale(value, locale);
  const [bookingMode, setBookingMode] = useState('manual');
  const location = useLocation();
  const requestedServiceId = useMemo(
    () => new URLSearchParams(location.search).get('serviceId') || '',
    [location.search],
  );
  const handledRequestedServiceId = useRef('');
  const slotsRequestIdRef = useRef(0);
  const quoteRequestIdRef = useRef(0);
  const checkoutIdempotencyKeyRef = useRef(createClientItemId());
  const bookingEditorRef = useRef(null);
  const [initialRange] = useState(() => getInitialTimeRange());
  const [startDate, setStartDate] = useState(() => initialRange.startTime.split('T')[0]);
  const [startTimeStr, setStartTimeStr] = useState(() => initialRange.startTime.split('T')[1]);
  const [endDate, setEndDate] = useState(() => initialRange.endTime.split('T')[0]);
  const [endTimeStr, setEndTimeStr] = useState(() => initialRange.endTime.split('T')[1]);

  const startTime = `${startDate}T${startTimeStr}`;
  const endTime = `${endDate}T${endTimeStr}`;
  const forecastHourSelection = useMemo(() => {
    if (!startDate || !endDate || startDate !== endDate) {
      return {
        allowed: false,
        reason: 'Hour selection is available only when start and end are on the same day.',
      };
    }

    const start = new Date(startTime);
    const end = new Date(endTime);
    const now = new Date();
    const horizonEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      return { allowed: false, reason: t('booking.chooseAValidEndTimeAfterThe') };
    }
    if (end <= now) {
      return {
        allowed: false,
        reason: t('booking.forecastEnded'),
      };
    }
    if (start > horizonEnd || end > horizonEnd) {
      return {
        allowed: false,
        reason: t('booking.forecastHorizon'),
      };
    }
    return { allowed: true, reason: '' };
  }, [endDate, endTime, startDate, startTime, t]);
  const isForecastHourSelectable = useCallback((hour) => {
    if (!forecastHourSelection.allowed) return false;
    const candidateStart = new Date(`${startDate}T${String(hour).padStart(2, '0')}:00`);
    const currentEnd = new Date(endTime);
    const minimumEnd = new Date(candidateStart.getTime() + MIN_BOOKING_DURATION_MINUTES * 60 * 1000);
    const candidateEnd = currentEnd >= minimumEnd ? currentEnd : minimumEnd;
    const now = new Date();
    const horizonEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const candidateEndDate = `${candidateEnd.getFullYear()}-${String(candidateEnd.getMonth() + 1).padStart(2, '0')}-${String(candidateEnd.getDate()).padStart(2, '0')}`;
    return candidateStart >= now
      && candidateStart <= horizonEnd
      && candidateEnd <= horizonEnd
      && candidateEndDate === startDate;
  }, [endTime, forecastHourSelection.allowed, startDate]);
  const isForecastEndHourSelectable = useCallback((hour) => {
    if (!forecastHourSelection.allowed) return false;
    const candidateEnd = new Date(`${startDate}T${String(hour).padStart(2, '0')}:00`);
    const now = new Date();
    const horizonEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    return candidateEnd > now && candidateEnd <= horizonEnd;
  }, [forecastHourSelection.allowed, startDate]);

  const [vehicles, setVehicles] = useState([]);
  const [vehicleId, setVehicleId] = useState('');
  const [manualPlate, setManualPlate] = useState('');
  const [profile, setProfile] = useState(null);
  const [services, setServices] = useState([]);
  const [selectedServices, setSelectedServices] = useState([]);
  const [vouchers, setVouchers] = useState([]);
  const [selectedVoucherId, setSelectedVoucherId] = useState('');
  const [wallet, setWallet] = useState(null);
  const [slots, setSlots] = useState([]);
  const [slotsRangeKey, setSlotsRangeKey] = useState(null);
  const [selectedSlotKey, setSelectedSlotKey] = useState('');
  const [cartItems, setCartItems] = useState(() => readBookingCart());
  const [cartQuote, setCartQuote] = useState(null);
  const [lastAddedItemId, setLastAddedItemId] = useState(null);
  const [cartItemErrors, setCartItemErrors] = useState({});
  const [editingClientItemId, setEditingClientItemId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [checkingSlots, setCheckingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [continuation, setContinuation] = useState(null);
  const [adjacentBookingNotice, setAdjacentBookingNotice] = useState(null);
  const [adjacentMoveAcknowledged, setAdjacentMoveAcknowledged] = useState(false);
  const [separateBookingChosen, setSeparateBookingChosen] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    setAdjacentBookingNotice(null);
    setAdjacentMoveAcknowledged(false);
    setSeparateBookingChosen(false);
  }, [startTime, endTime, vehicleId, manualPlate]);

  // New states for Booking flow
  const [showTopUpModal, setShowTopUpModal] = useState(() => Boolean(readPendingBookingPayment('web')));
  const [topUpData, setTopUpData] = useState(() => readPendingBookingPayment('web'));
  const paymentTime = usePaymentTimeLeft(topUpData?.expiresAt);
  const [topUpLoading, setTopUpLoading] = useState(false);
  const [topUpSuccess, setTopUpSuccess] = useState(false);

  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [telegramBookingId, setTelegramBookingId] = useState(null);
  const [showCheckoutConfirm, setShowCheckoutConfirm] = useState(false);
  const [showVipModal, setShowVipModal] = useState(false);
  const [bookingInfo, setBookingInfo] = useState(null);
  const [successRedirectCountdown, setSuccessRedirectCountdown] = useState(BOOKING_SUCCESS_REDIRECT_SECONDS);

  const [showGlobalPolicyModal, setShowGlobalPolicyModal] = useState(false);
  const [missingPolicies, setMissingPolicies] = useState([]);
  const [pendingPolicyAction, setPendingPolicyAction] = useState(null);

  // Map state
  const [floors, setFloors] = useState([]);
  const [parkingQuote, setParkingQuote] = useState(null);
  const [parkingQuoteAttempt, setParkingQuoteAttempt] = useState(0);
  const [currentFloorId, setCurrentFloorId] = useState(null);
  const [dbSlots, setDbSlots] = useState([]);
  const [activeSessions, setActiveSessions] = useState([]);
  const [activeHolds, setActiveHolds] = useState([]);
  const [liveMapSlots, setLiveMapSlots] = useState(null);
  const showLiveMap = true;
  const socket = useSocket();
  const realtimeSyncRef = useRef({
    fetchActiveHoldsData: null,
    handleFindSlots: null,
    fetchLiveMapData: null,
  });

  useEffect(() => {
    if (!socket) return;
    const handleRestriction = (restriction) => {
      setProfile(prev => prev ? { ...prev, bookingRestriction: restriction } : prev);
    };
    const handleHoldCreated = (payload) => {
      if (payload?.holdId && payload?.slotCode) {
        setActiveHolds((prev) => {
          const filtered = prev.filter(
            (h) => !(
              String(h.floorId) === String(payload.floorId)
              && String(h.slotCode).toUpperCase() === String(payload.slotCode).toUpperCase()
              && String(h.holdId) === String(payload.holdId)
            )
          );
          return [...filtered, payload];
        });
      }
      realtimeSyncRef.current.fetchActiveHoldsData?.();
      realtimeSyncRef.current.handleFindSlots?.();
      realtimeSyncRef.current.fetchLiveMapData?.();
    };
    const handleHoldReleased = (payload) => {
      if (payload?.holdId || payload?.slotCode) {
        setActiveHolds((prev) =>
          prev.filter((h) => {
            if (payload.holdId && String(h.holdId) === String(payload.holdId)) return false;
            if (
              !payload.holdId
              && payload.slotCode
              && String(h.floorId) === String(payload.floorId)
              && String(h.slotCode).toUpperCase() === String(payload.slotCode).toUpperCase()
            ) {
              return false;
            }
            return true;
          })
        );
      }
      realtimeSyncRef.current.fetchActiveHoldsData?.();
      realtimeSyncRef.current.handleFindSlots?.();
      realtimeSyncRef.current.fetchLiveMapData?.();
    };
    const handleSlotsUpdated = () => {
      realtimeSyncRef.current.fetchActiveHoldsData?.();
      realtimeSyncRef.current.handleFindSlots?.();
      realtimeSyncRef.current.fetchLiveMapData?.();
    };

    socket.on('user:bookingRestriction', handleRestriction);
    socket.on('booking:hold_created', handleHoldCreated);
    socket.on('booking:hold_released', handleHoldReleased);
    socket.on('parking:slots_updated', handleSlotsUpdated);
    socket.on('connect', handleSlotsUpdated);
    return () => {
      socket.off('user:bookingRestriction', handleRestriction);
      socket.off('booking:hold_created', handleHoldCreated);
      socket.off('booking:hold_released', handleHoldReleased);
      socket.off('parking:slots_updated', handleSlotsUpdated);
      socket.off('connect', handleSlotsUpdated);
    };
  }, [socket]);

  const fetchLiveMapData = useCallback(async () => {
    try {
      const res = await getLiveMapData();
      if (res?.ok || res?.success || res?.data) {
        setLiveMapSlots(getLiveParkingSlots(res));
      }
    } catch (err) {
      console.error('Failed to fetch live parking map', err);
    }
  }, []);

  const fetchDbSlots = useCallback(async () => {
    if (!currentFloorId) {
      setDbSlots([]);
      return;
    }
    try {
      const res = await fetch(`${import.meta.env.VITE_API_BASE_URL}/parking-floors/${currentFloorId}/slots`);
      const data = await res.json();
      if (data.success) {
        setDbSlots(data.data);
      }
    } catch (err) {
      console.error("Failed to fetch slots", err);
    }
  }, [currentFloorId]);

  useEffect(() => {
    const timerId = window.setTimeout(fetchDbSlots, 0);
    return () => window.clearTimeout(timerId);
  }, [fetchDbSlots]);

  const holdsRequestIdRef = useRef(0);
  const fetchActiveHoldsData = async () => {
    const requestId = ++holdsRequestIdRef.current;
    try {
      const res = await getActiveHolds();
      if (requestId === holdsRequestIdRef.current && res.ok && res.data?.data) {
        const nextActiveHolds = res.data.data;
        setActiveHolds(nextActiveHolds);
        setCartItems((current) => {
          const reconciled = reconcileBookingCart(current, nextActiveHolds);
          return reconciled.length === current.length ? current : reconciled;
        });
      }
    } catch (err) {
      console.error('Failed to fetch active holds', err);
    }
  };

  useEffect(() => {
    writeBookingCart(cartItems);
  }, [cartItems]);

  useEffect(() => {
    if (cartItems.length === 0) return undefined;

    const nextExpiry = Math.min(
      ...cartItems.map((item) => new Date(item.holdExpiresAt).getTime()),
    );
    const delay = Math.max(0, nextExpiry - Date.now());
    const timerId = window.setTimeout(() => {
      setCartItems((current) => filterUnexpiredBookingCart(current));
    }, delay + 50);

    return () => window.clearTimeout(timerId);
  }, [cartItems]);

  const [holdClockMs, setHoldClockMs] = useState(() => Date.now());
  useEffect(() => {
    if (activeHolds.length === 0) return undefined;
    const expiryTimes = activeHolds
      .map((h) => (h?.expiresAt ? new Date(h.expiresAt).getTime() : Infinity))
      .filter((ts) => Number.isFinite(ts));
    if (expiryTimes.length === 0) return undefined;

    const nextExpiry = Math.min(...expiryTimes);
    const delay = Math.max(0, nextExpiry - Date.now());
    const timerId = window.setTimeout(() => {
      const now = Date.now();
      setHoldClockMs(now);
      setActiveHolds((prev) => prev.filter((h) => !h?.expiresAt || new Date(h.expiresAt).getTime() > now));
      realtimeSyncRef.current.fetchActiveHoldsData?.();
      realtimeSyncRef.current.handleFindSlots?.();
      realtimeSyncRef.current.fetchLiveMapData?.();
    }, delay + 100);

    return () => window.clearTimeout(timerId);
  }, [activeHolds]);

  const fetchActiveSessions = async () => {
    try {
      const token = localStorage.getItem('accessToken');
      const res = await apiFetch('/sessions/active-status', {
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });

      if (res.ok && res.data?.success) {
        setActiveSessions(res.data.data || []);
      }
    } catch (err) {
      console.error('Failed to fetch active parking sessions', err);
    }
  };

  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      fetchActiveSessions();
      fetchActiveHoldsData();
      fetchLiveMapData();
    }, 0);
    const intervalId = window.setInterval(() => {
      fetchActiveHoldsData();
      fetchDbSlots();
      fetchLiveMapData();
    }, 30000); // 30s
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
    };
  }, [fetchDbSlots, fetchLiveMapData]);

  const handleManualPlateChange = (event) => {
    const raw = event.target.value.toUpperCase();
    const clean = raw.replace(/[^A-Z0-9]/g, '');
    let formatted = formatVietnamesePlate(clean);
    
    if (!formatted) {
       if (clean.length >= 3) {
          const seriesMatch = clean.substring(2).match(/^[A-Z][A-Z0-9]?/);
          if (seriesMatch) {
             const series = seriesMatch[0];
             const numbers = clean.substring(2 + series.length);
             if (numbers.length > 0) {
               formatted = `${clean.substring(0, 2)}${series}-${numbers}`;
               if (numbers.length > 3) {
                 formatted = `${clean.substring(0, 2)}${series}-${numbers.substring(0,3)}.${numbers.substring(3)}`;
               }
             } else {
               formatted = clean;
             }
          } else {
             formatted = clean;
          }
       } else {
          formatted = clean;
       }
    }
    setManualPlate(formatted);
  };

  const handleStartChange = (newDate, newTime) => {
    setStartDate(newDate);
    setStartTimeStr(newTime);
    
    if (newDate && newTime) {
      const newStartObj = new Date(`${newDate}T${newTime}`);
      const currentEndObj = new Date(`${endDate}T${endTimeStr}`);
      
      const minEndObj = new Date(newStartObj);
      minEndObj.setMinutes(minEndObj.getMinutes() + MIN_BOOKING_DURATION_MINUTES);
      
      // If the current end time is earlier than the minimum end time (30 minutes later), adjust automatically
      if (currentEndObj < minEndObj) {
        const minEndStr = toDateTimeLocal(minEndObj);
        setEndDate(minEndStr.split('T')[0]);
        setEndTimeStr(minEndStr.split('T')[1]);
      }
    }
  };

  const handleEndChange = (newDate, newTime) => {
    if (newDate && newTime) {
      const startObj = new Date(`${startDate}T${startTimeStr}`);
      const newEndObj = new Date(`${newDate}T${newTime}`);
      
      const minEndObj = new Date(startObj);
      minEndObj.setMinutes(minEndObj.getMinutes() + MIN_BOOKING_DURATION_MINUTES);
      
      if (newEndObj < minEndObj) {
        const minEndStr = toDateTimeLocal(minEndObj);
        setEndDate(minEndStr.split('T')[0]);
        setEndTimeStr(minEndStr.split('T')[1]);
        return;
      }
    }
    setEndDate(newDate);
    setEndTimeStr(newTime);
  };

  const startMs = new Date(startTime).getTime();
  const endMs = new Date(endTime).getTime();
  const durationMinutes = endMs > startMs ? Math.ceil((endMs - startMs) / 60000) : 0;
  const durationHours = Math.ceil(durationMinutes / 60);
  const shouldQuoteParking = startMs > Date.now() && durationMinutes >= MIN_BOOKING_DURATION_MINUTES;
  const parkingQuoteKey = `${startMs}:${endMs}:${parkingQuoteAttempt}`;
  const currentParkingQuote = parkingQuote?.key === parkingQuoteKey ? parkingQuote : null;
  const pricePreview = currentParkingQuote?.price;

  useEffect(() => {
    if (!shouldQuoteParking) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const response = await quoteBooking({
        startTime: new Date(startMs).toISOString(),
        endTime: new Date(endMs).toISOString(),
      }, { signal: controller.signal });
      if (controller.signal.aborted) return;

      const price = response.data?.data;
      if (response.ok && response.data?.success && Number.isFinite(price?.totalAmount)) {
        setParkingQuote({ key: parkingQuoteKey, price });
      } else {
        setParkingQuote({
          key: parkingQuoteKey,
          error: true,
          validationMessage: [400, 401, 403].includes(response.status) ? response.data?.message : null,
        });
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [shouldQuoteParking, parkingQuoteKey, startMs, endMs]);

  const todayDateStr = getLocalDateString();
  const currentTimeStr = getLocalTimeString();
  const earliestStart = roundUpToBookingStep(new Date(), { strictlyFuture: true });
  const earliestStartDate = toDateTimeLocal(earliestStart).split('T')[0];
  const earliestStartTime = toDateTimeLocal(earliestStart).split('T')[1];

  const startMinTime = startDate === todayDateStr 
    ? (earliestStartDate === todayDateStr ? earliestStartTime : '24:00')
    : (startDate < todayDateStr ? '24:00' : null);

  const endMinTime = endDate === startDate 
    ? getMinEndTimeStr(startTimeStr) 
    : (endDate < startDate ? '24:00' : (endDate === todayDateStr ? currentTimeStr : (endDate < todayDateStr ? '24:00' : null)));

  const selectedVoucher = vouchers.find((voucher) => voucher._id === selectedVoucherId);
  const selectableVouchers = useMemo(
    () => vouchers.filter((voucher) => !cartItems.some((item) => (
      item.clientItemId !== editingClientItemId && item.voucherId === voucher._id
    ))),
    [cartItems, editingClientItemId, vouchers]
  );
  const freeServiceId = selectedVoucher?.benefitSnapshot?.type === 'FREE_SERVICE'
    ? String(selectedVoucher.benefitSnapshot?.serviceId?._id || selectedVoucher.benefitSnapshot?.serviceId || '')
    : '';
  const effectiveSelectedServices = useMemo(() => {
    if (!freeServiceId || selectedServices.includes(freeServiceId)) return selectedServices;
    return [...selectedServices, freeServiceId];
  }, [freeServiceId, selectedServices]);
  const grossServiceTotal = useMemo(
    () => services
      .filter((service) => effectiveSelectedServices.includes(service._id))
      .reduce((total, service) => total + Number(service.price || 0), 0),
    [effectiveSelectedServices, services]
  );
  const serviceTotal = useMemo(
    () =>
      services
        .filter((service) => (
          effectiveSelectedServices.includes(service._id) && String(service._id) !== freeServiceId
        ))
        .reduce((total, service) => total + Number(service.price || 0), 0),
    [effectiveSelectedServices, freeServiceId, services]
  );

  const visibleActiveHolds = useMemo(() => {
    return activeHolds.filter((h) => {
      if (h?.expiresAt && new Date(h.expiresAt).getTime() <= holdClockMs) return false;
      if (h?.startTime && h?.endTime && startMs > 0 && endMs > startMs) {
        const holdStart = new Date(h.startTime).getTime();
        const holdEnd = new Date(h.endTime).getTime();
        if (Number.isFinite(holdStart) && Number.isFinite(holdEnd)) {
          return holdStart < endMs && holdEnd > startMs;
        }
      }
      return true;
    });
  }, [activeHolds, holdClockMs, startMs, endMs]);

  const rangeKey = `${startMs}:${endMs}`;
  const scheduledSlots = slotsRangeKey === rangeKey ? slots : null;
  const scheduledMap = useMemo(() => projectScheduledParkingMap(liveMapSlots, scheduledSlots, visibleActiveHolds),
    [liveMapSlots, scheduledSlots, visibleActiveHolds]);
  const heldSlotKeys = useMemo(() => new Set(visibleActiveHolds.map(parkingSlotKey)), [visibleActiveHolds]);
  const editingCartItem = editingClientItemId
    ? cartItems.find((item) => item.clientItemId === editingClientItemId)
    : null;
  const selectedSlot = scheduledSlots?.find((slot) => `${slot.floorId}:${slot.slotCode}` === selectedSlotKey
    && !heldSlotKeys.has(parkingSlotKey(slot)))
    || (editingCartItem && `${editingCartItem.floorId}:${editingCartItem.slotCode}` === selectedSlotKey
      ? {
          floorId: editingCartItem.floorId,
          floorName: editingCartItem.floorName,
          slotCode: editingCartItem.slotCode,
        }
      : null);
  const selectedVehicle = vehicles.find((vehicle) => vehicle._id === vehicleId);
  const selectedAdjacentDifferentSlot = Boolean(adjacentBookingNotice && selectedSlot
    && (String(selectedSlot.floorId) !== String(adjacentBookingNotice.existingFloorId)
      || String(selectedSlot.slotCode).toUpperCase() !== String(adjacentBookingNotice.existingSlot).toUpperCase()));
  const selectedAdjacentSameSlot = Boolean(adjacentBookingNotice && selectedSlot
    && !selectedAdjacentDifferentSlot);
  const separateBookingReady = Boolean(selectedSlot
    && (!selectedAdjacentDifferentSlot || adjacentMoveAcknowledged)
    && (!selectedAdjacentSameSlot || adjacentBookingNotice?.isSameSlotAvailable));
  const {
    activeMembershipType,
    isRegisteredPlate,
    selectedSlotIsOwnVipSlot,
    selectedRegisteredVehicleBlockedByVip,
  } = getVipBookingSelection({
    membership: profile?.membership,
    vehicles,
    selectedVehicle,
    manualPlate,
    selectedSlot,
    startTime,
    endTime,
  });
  const parkingTotal = selectedSlotIsOwnVipSlot ? 0 : pricePreview?.totalAmount ?? 0;
  const baseGrandTotal = parkingTotal + serviceTotal;
  const meetsVoucherMinimum = !selectedVoucher || parkingTotal + grossServiceTotal >= Number(selectedVoucher.benefitSnapshot.minimumAmount || 0);
  const grandTotal = !meetsVoucherMinimum ? parkingTotal + grossServiceTotal : selectedVoucher?.benefitSnapshot?.type === 'PERCENT_DISCOUNT'
    ? Math.floor(baseGrandTotal * (1 - Number(selectedVoucher.benefitSnapshot.discountPercent || 0) / 100))
    : selectedVoucher?.benefitSnapshot?.type === 'FIXED_DISCOUNT' && baseGrandTotal >= Number(selectedVoucher.benefitSnapshot.minimumAmount || 0)
      ? Math.max(0, baseGrandTotal - Number(selectedVoucher.benefitSnapshot.discountAmount)) : baseGrandTotal;
  const walletBalance = Number(wallet?.balance || 0);
  const walletShortfall = Math.max(grandTotal - walletBalance, 0);
  const hasEnoughWallet = walletShortfall <= 0;
  const cartApiItems = useMemo(
    () => cartItems.map((item) => ({
      clientItemId: item.clientItemId,
      vehicleId: item.vehicleId || undefined,
      licensePlate: item.vehicleId ? undefined : item.licensePlate,
      floorId: item.floorId,
      slotCode: item.slotCode,
      startTime: item.startTime,
      endTime: item.endTime,
      serviceIds: item.serviceIds,
      voucherId: item.voucherId || undefined,
      adjacentBookingAcknowledgement: item.adjacentBookingAcknowledgement || undefined,
    })),
    [cartItems]
  );
  const currentCartQuote = cartQuote?.requestItems === cartApiItems ? cartQuote : null;
  const lastAddedItem = !editingClientItemId && !selectedSlotKey && !selectedVoucherId && selectedServices.length === 0
    ? cartItems.find((item) =>
        item.clientItemId === lastAddedItemId &&
        Date.parse(item.startTime) === startMs &&
        Date.parse(item.endTime) === endMs &&
        String(item.vehicleId || '') === String(vehicleId || '') &&
        (vehicleId || item.licensePlate === manualPlate.replace(/[^A-Z0-9]/gi, '').toUpperCase()),
      )
    : null;
  const lastAddedQuote = currentCartQuote?.items?.find(item => item.clientItemId === lastAddedItemId);
  const lastAddedAmounts = lastAddedItem && cartItemAmounts(lastAddedItem, lastAddedQuote);
  const summaryReady = lastAddedItem ? Boolean(lastAddedQuote) : Boolean(pricePreview);
  const displayedParking = lastAddedAmounts?.parking ?? parkingTotal;
  const displayedServices = lastAddedAmounts?.services ?? grossServiceTotal;
  const displayedTotal = lastAddedAmounts?.total ?? grandTotal;
  const displayedDiscount = Math.max(displayedParking + displayedServices - displayedTotal, 0);
  const displayedShortfall = Math.max(displayedTotal - walletBalance, 0);
  const cartGrandTotal = Number(
    currentCartQuote?.grandTotal ?? cartItems.reduce((total, item) => total + Number(item.totalAmount || 0), 0)
  );
  const cartBaseGrandTotal = (currentCartQuote?.items ?? cartItems).reduce(
    (total, item) => total + cartItemBaseAmount(item),
    0,
  );
  const cartHasVoucher = cartItems.some((item) => Boolean(item.voucherId));
  const cartWalletShortfall = Math.max(cartGrandTotal - walletBalance, 0);
  const hasCartErrors = Object.keys(cartItemErrors).length > 0;
  const hasActiveCheckoutHold = false;

  const loadData = () => {
    return Promise.all([
      getWalletInfo().then(res => res.ok ? res.data?.data : null).catch(() => null),
      getMyVehicles().then(res => res.ok ? res.data?.data : []).catch(() => []),
      apiFetch('/profile', {
        headers: { Authorization: `Bearer ${localStorage.getItem('accessToken')}` },
      }).then(res => res.ok ? res.data?.data : null).catch(() => null),
      getServices().then(res => res.ok ? res.data?.data : []).catch(() => []),
      fetch(`${import.meta.env.VITE_API_BASE_URL}/parking-floors`).then(res => res.json().catch(() => ({}))),
      getMyVouchers('available').then(res => res.ok ? res.data?.data : []).catch(() => []),
    ]).then(([walletData, vehiclesData, profileData, servicesData, floorsData, voucherData]) => {
      if (walletData) setWallet(walletData);
      if (profileData) setProfile(profileData);
      if (vehiclesData) {
        setVehicles(vehiclesData);
        if (vehiclesData.length > 0) setVehicleId(vehiclesData[0]._id);
      }
      if (servicesData) setServices(servicesData);
      if (floorsData && floorsData.success) {
        const fls = floorsData.data || [];
        setFloors(fls);
        if (fls.length > 0) setCurrentFloorId(fls[0]._id);
      }
      setVouchers((voucherData || []).filter((voucher) => !voucher.bookingId));
    }).finally(() => {
      setLoading(false);
    });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
      fetchActiveSessions();
    }, 0);

    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (
      loading ||
      !requestedServiceId ||
      handledRequestedServiceId.current === requestedServiceId
    ) {
      return;
    }

    handledRequestedServiceId.current = requestedServiceId;
    const requestedService = findRequestedService(services, requestedServiceId);
    const timer = window.setTimeout(() => {
      if (!requestedService) {
        setSuccess('');
        setError(t('booking.theSelectedServiceIsNoLongerAvailable'));
        return;
      }

      setSelectedServices((current) =>
        current.includes(requestedService._id)
          ? current
          : [...current, requestedService._id]
      );
      setError('');
      setSuccess(''); // Explicitly clear instead of showing message
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loading, requestedServiceId, services, t]);

  useEffect(() => {
    const refreshLiveMap = () => {
      fetchActiveSessions();
    };

    const intervalId = setInterval(refreshLiveMap, 15000);
    window.addEventListener('focus', refreshLiveMap);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('focus', refreshLiveMap);
    };
  }, []);

  const latestActions = useRef({ loadData });
  useEffect(() => {
    latestActions.current.loadData = loadData;
  });

  useEffect(() => {
    if (!showTopUpModal || !topUpData?.orderCode) return undefined;

    let checking = false;
    let stopped = false;
    const intervalId = setInterval(async () => {
      if (checking || stopped) return;
      checking = true;
      try {
        const statusRes = await getTopUpStatus(topUpData.orderCode);
        if (stopped) return;
        const payment = statusRes.data?.data;
        const txStatus = String(payment?.status || "").toUpperCase();
        if (payment?.expiresAt && payment.expiresAt !== topUpData.expiresAt && payment.bookingStatus === 'waiting') {
          const updated = { ...topUpData, expiresAt: payment.expiresAt };
          writePendingBookingPayment('web', updated);
          setTopUpData(updated);
        }
        if (payment?.bookingStatus === 'waiting') return;

        if (["COMPLETED", "SUCCESS", "PAID"].includes(txStatus)) {
          clearInterval(intervalId);
          setTopUpSuccess(true);
          if (payment.bookingStatus === 'booked') {
            if (payment.booking?.bookings?.length) {
              setBookingInfo(payment.booking);
              setShowSuccessModal(true);
            }
            setCartItems(current => current.filter(item => !topUpData.holdIds?.includes(item.holdId)));
          } else if (payment.walletOnlyReason === 'expired') {
            setError('');
            setSuccess(expiredBookingPaymentMessage(language));
          } else {
            setError(language === 'vi'
              ? 'Tiền đã được cộng vào ví. Vui lòng kiểm tra và chọn lại ô đỗ.'
              : 'Funds were added to your wallet. Please check availability and select a space again.');
          }
          clearPendingBookingPayment('web');
          setShowTopUpModal(false);
          setTopUpData(null);
          setTopUpSuccess(false);
          await latestActions.current.loadData(true);
        } else if (["CANCELLED", "CANCELED", "FAILED"].includes(txStatus)) {
          clearInterval(intervalId);
          clearPendingBookingPayment('web');
          setShowTopUpModal(false);
          setTopUpData(null);
          setTopUpSuccess(false);
          setError(t('booking.paymentWasCancelledOrFailed'));
        }
      } catch (err) {
        console.error("Polling error:", err);
      } finally {
        checking = false;
      }
    }, 3000);

    return () => { stopped = true; clearInterval(intervalId); };
  }, [showTopUpModal, topUpData, language, t]);

  useEffect(() => {
    if (!showSuccessModal || !bookingInfo) return undefined;

    const resetTimer = setTimeout(() => {
      setSuccessRedirectCountdown(BOOKING_SUCCESS_REDIRECT_SECONDS);
    }, 0);

    const countdownTimer = setInterval(() => {
      setSuccessRedirectCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(countdownTimer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    const redirectTimer = setTimeout(() => {
      setShowSuccessModal(false);
      setBookingInfo(null);
      window.location.href = '/customer/booking';
    }, BOOKING_SUCCESS_REDIRECT_SECONDS * 1000);

    return () => {
      clearTimeout(resetTimer);
      clearInterval(countdownTimer);
      clearTimeout(redirectTimer);
    };
  }, [showSuccessModal, bookingInfo]);

  const handleFindSlots = async ({ background = false } = {}) => {
    const requestId = ++slotsRequestIdRef.current;
    if (!background) {
      setCheckingSlots(true);
      setError('');
      setSuccess('');
      setSlots([]);
      setSlotsRangeKey(null);
    }

    try {
      const res = await getAvailableBookingSlots({
        startTime: new Date(startTime).toISOString(),
        endTime: new Date(endTime).toISOString(),
      });

      if (requestId !== slotsRequestIdRef.current) return;

      if (!res.ok) {
        if (background) return;
        if (isPolicyAcceptanceRequired(res.data)) {
          setMissingPolicies(extractMissingPolicies(res.data));
          setPendingPolicyAction(() => handleFindSlots);
          setShowGlobalPolicyModal(true);
        }
        setError(res.data?.message || t('booking.couldNotCheckAvailableSlots'));
        setSelectedSlotKey('');
        return;
      }

      const nextSlots = res.data?.data?.slots || [];
      setSlots(nextSlots);
      setSlotsRangeKey(rangeKey);
      
      // Preserve selection if it's still available in the new time range
      if (selectedSlotKey) {
        const [fId, sCode] = selectedSlotKey.split(':');
        const stillAvailable = nextSlots.some(s => s.floorId === fId && s.slotCode === sCode);
        const isCurrentEditingHold = cartItems.some((item) => (
          item.clientItemId === editingClientItemId
          && String(item.floorId) === String(fId)
          && String(item.slotCode) === String(sCode)
        ));
        if (!stillAvailable && !isCurrentEditingHold) {
          setSelectedSlotKey('');
        }
      }
    } catch (err) {
      if (requestId !== slotsRequestIdRef.current) return;
      console.error('Error finding slots:', err);
      if (background) return;
      setError(t('booking.networkSlots'));
      setSelectedSlotKey('');
    } finally {
      if (requestId === slotsRequestIdRef.current) {
        setCheckingSlots(false);
      }
    }
  };

  useEffect(() => {
    realtimeSyncRef.current = {
      fetchActiveHoldsData,
      handleFindSlots: durationMinutes >= MIN_BOOKING_DURATION_MINUTES && startMs > Date.now()
        ? () => handleFindSlots({ background: true })
        : null,
      fetchLiveMapData,
    };
  });


  const handleAddOrUpdateCartItem = async ({ keepSeparate = false } = {}) => {
    setError('');
    if (!pricePreview) {
      setError(t('booking.pricingUnavailable'));
      return;
    }
    if (!meetsVoucherMinimum) {
      setError(`This voucher requires a booking of at least ${formatMoney(selectedVoucher.benefitSnapshot.minimumAmount)}.`);
      return;
    }
    setSuccess('');

    const startObj = new Date(startTime);
    const endObj = new Date(endTime);
    const now = new Date();

    if (startObj < now) {
      setError(t('booking.startTimeCannotBeInThePast'));
      return;
    }

    if ((endObj.getTime() - startObj.getTime()) / 60000 < MIN_BOOKING_DURATION_MINUTES) {
      setError(t('booking.minimumDuration', { minutes: MIN_BOOKING_DURATION_MINUTES }));
      return;
    }

    if (!selectedSlot) {
      setError(t('booking.pleaseSelectAnAvailableSlotFirst'));
      return;
    }

    const rawManualPlate = manualPlate.replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const formattedManualPlate = formatVietnamesePlate(rawManualPlate) || manualPlate.trim().toUpperCase();

    if (!vehicleId) {
      if (!rawManualPlate) {
        setError(t('booking.pleaseSelectAVehicleOrEnterA'));
        return;
      }
      if (!isValidLicensePlate(rawManualPlate)) {
        setError(t('booking.invalidVietnameseLicensePlateFormatPleaseCheck'));
        return;
      }
    }

    if (selectedRegisteredVehicleBlockedByVip) {
      setError(t('booking.vipLimit'));
      return;
    }

    if (!editingClientItemId && cartItems.length >= 5) {
      setError(t('booking.youCanAddUpTo5Vehicles'));
      return;
    }

    if (selectedVoucherId && cartItems.some((item) => (
      item.clientItemId !== editingClientItemId && item.voucherId === selectedVoucherId
    ))) {
      setError(t('booking.thisVoucherIsAlreadyAssignedToAnother'));
      return;
    }

    const hasOverlap = (startA, endA, startB, endB) => startA < endB && endA > startB;

    const isDuplicate = cartItems.some((item) => {
      if (editingClientItemId === item.clientItemId) return false;
      const itemStart = new Date(item.startTime);
      const itemEnd = new Date(item.endTime);
      
      if (hasOverlap(startObj, endObj, itemStart, itemEnd)) {
        const itemPlateClean = item.licensePlate.replace(/[^A-Z0-9]/gi, '').toUpperCase();
        const isSameVehicle = (vehicleId && item.vehicleId === vehicleId) || 
                              (!vehicleId && rawManualPlate === itemPlateClean);
        if (isSameVehicle) {
          setError(t('booking.thisVehicleIsAlreadyInTheBooking'));
          return true;
        }
        
        if (item.slotCode === selectedSlot.slotCode && item.floorId === selectedSlot.floorId) {
          setError(`Slot ${selectedSlot.slotCode} is already in the booking list for an overlapping time.`);
          return true;
        }
      }
      return false;
    });

    if (isDuplicate) return;

    setSubmitting(true);
    try {
      const vehiclePreflight = await validateBookingVehicleAvailability({
        ...(vehicleId ? { vehicleId } : { licensePlate: rawManualPlate }),
        startTime: startObj.toISOString(),
        endTime: endObj.toISOString(),
      });
      if (!vehiclePreflight.ok) {
        setError(vehiclePreflight.data?.message || t('booking.couldNotCheckAvailableSlots'));
        return;
      }
      const nextAdjacentNotice = vehiclePreflight.data?.data?.adjacentBookingNotice || null;

      if (!keepSeparate && !editingClientItemId && nextAdjacentNotice
        && ['AFTER_EXISTING', 'BEFORE_EXISTING'].includes(nextAdjacentNotice.relation)) {
        const plate = (vehicleId ? selectedVehicle?.licensePlate : rawManualPlate)
          ?.replace(/[^A-Z0-9]/gi, '').toUpperCase();
        const bookings = await getMyBookings({ includeParkingStatus: true }).catch(() => null);
        const rows = bookings?.ok ? bookings.data?.data || [] : [];
        const candidate = nextAdjacentNotice.relation === 'BEFORE_EXISTING'
          ? findNextBookingForPrepend(rows, plate, endObj)
          : findPreviousBookingForExtension(rows, plate, startObj);
        const adjacentBooking = candidate
          && String(candidate._id) === String(nextAdjacentNotice.existingBookingId)
          ? candidate
          : null;
        if (adjacentBooking) {
          const prepend = nextAdjacentNotice.relation === 'BEFORE_EXISTING';
          const expectedPreviousStart = new Date(adjacentBooking.scheduledStart).toISOString();
          const expectedPreviousEnd = new Date(adjacentBooking.scheduledEnd).toISOString();
          const times = prepend ? {
            newStart: startObj.toISOString(),
            newEnd: expectedPreviousEnd,
            expectedPreviousStart,
            expectedPreviousEnd,
            operation: 'ADJACENT_MERGE',
            adjacentStart: startObj.toISOString(),
            adjacentEnd: endObj.toISOString(),
          } : {
            newStart: expectedPreviousStart,
            newEnd: endObj.toISOString(),
            expectedPreviousStart,
            expectedPreviousEnd,
            operation: 'ADJACENT_MERGE',
            adjacentStart: startObj.toISOString(),
            adjacentEnd: endObj.toISOString(),
          };
          const { payload, response } = await quoteManualBookingContinuation(adjacentBooking._id, times)
            .catch(() => ({ payload: times, response: null }));
          setAdjacentBookingNotice(nextAdjacentNotice);
          setSeparateBookingChosen(false);
          setContinuation({
            booking: adjacentBooking, payload, direction: prepend ? 'PREPEND' : 'APPEND',
            requestedStart: startObj.toISOString(), requestedEnd: endObj.toISOString(),
            slotCode: selectedSlot.slotCode,
            quote: response?.ok ? response.data?.data : null,
            error: response?.ok ? '' : continuationErrorMessage(response, t),
          });
          return;
        }
      }

      // Offer continuation first. Only ask the customer to choose the adjacent
      // slot or acknowledge a vehicle move after continuation is declined or
      // is not available. Extension keeps the existing booking and its slot.
      setAdjacentBookingNotice(nextAdjacentNotice);
      if (nextAdjacentNotice && !keepSeparate) {
        setSeparateBookingChosen(true);
        return;
      }
      const selectedDifferentSlot = nextAdjacentNotice
        && (String(selectedSlot.floorId) !== String(nextAdjacentNotice.existingFloorId)
          || String(selectedSlot.slotCode).toUpperCase() !== String(nextAdjacentNotice.existingSlot).toUpperCase());
      const needsMoveAcknowledgement = nextAdjacentNotice
        && (selectedDifferentSlot || nextAdjacentNotice.requiresMoveConfirmation)
        && !adjacentMoveAcknowledged;
      if (needsMoveAcknowledgement) return;

      const oldItem = editingClientItemId
        ? cartItems.find((item) => item.clientItemId === editingClientItemId)
        : null;

      const holdRes = await createBookingHold({
        floorId: selectedSlot.floorId,
        slotCode: selectedSlot.slotCode,
        licensePlate: vehicleId ? selectedVehicle?.licensePlate : rawManualPlate,
        startTime: startObj.toISOString(),
        endTime: endObj.toISOString(),
        replaceHoldId: oldItem?.holdId || undefined,
      });

      if (!holdRes.ok) {
        const retryAt = holdRes.data?.data?.retryAt;
        const limitMessage = holdRes.data?.code === 'BOOKING_CREATION_LIMIT_EXCEEDED' && retryAt
          ? t('policyUi.bookingLimits.retry', {
            time: new Intl.DateTimeFormat(language === 'vi' ? 'vi-VN' : 'en-GB', {
              dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
            }).format(new Date(retryAt)),
          })
          : null;
        setError(limitMessage || holdRes.data?.message || t('booking.cannotHoldThisSlotSomeoneElseMight'));
        return;
      }

    const nextItem = {
      clientItemId: editingClientItemId || createClientItemId(),
      vehicleId: vehicleId || '',
      licensePlate: vehicleId ? selectedVehicle?.licensePlate : rawManualPlate,
      vehicleLabel: vehicleId
        ? `${selectedVehicle?.licensePlate || t('booking.vehicle')} - ${selectedVehicle?.brand || t('booking.vehicle')} ${selectedVehicle?.model || ''}`.trim()
        : formattedManualPlate,
      floorId: selectedSlot.floorId,
      floorName: selectedSlot.floorName,
      slotCode: selectedSlot.slotCode,
      startTime: startObj.toISOString(),
      endTime: endObj.toISOString(),
      serviceIds: effectiveSelectedServices,
      serviceNames: services
        .filter((service) => effectiveSelectedServices.includes(service._id))
        .map((service) => service.name),
      voucherId: selectedVoucherId || '',
      voucherName: selectedVoucher?.benefitSnapshot?.name || '',
      parkingAmount: parkingTotal,
      serviceAmount: serviceTotal,
      totalAmount: grandTotal,
      baseTotalAmount: parkingTotal + grossServiceTotal,
      dynamicMultiplier: 1,
      priceLabel: pricePreview.appliedPolicies?.map((policy) => policy.name).join(', ') || null,
      busynessScore: null,
      pricingDetails: pricePreview,
      holdId: holdRes.data?.data?._id,
      holdExpiresAt: holdRes.data?.data?.expiresAt,
      adjacentBookingAcknowledgement: nextAdjacentNotice ? {
        existingBookingId: nextAdjacentNotice.existingBookingId,
        relation: nextAdjacentNotice.relation,
        selectedSameSlot: !selectedDifferentSlot,
        acknowledgedMoveRequired: Boolean(selectedDifferentSlot && adjacentMoveAcknowledged),
      } : null,
    };

    setCartItems((current) => {
      if (editingClientItemId) {
        return current.map((item) => item.clientItemId === editingClientItemId ? nextItem : item);
      }
      return [...current, nextItem];
    });

    setCartItemErrors({});
    setLastAddedItemId(nextItem.clientItemId);
    setEditingClientItemId(null);
    setSuccess(editingClientItemId ? t('booking.bookingItemUpdated') : t('booking.bookingItemAddedToTheList'));
    fetchActiveHoldsData();

    setSelectedServices([]);
    setSelectedVoucherId('');
    setSelectedSlotKey('');
    setAdjacentBookingNotice(null);
    setAdjacentMoveAcknowledged(false);
    setSeparateBookingChosen(false);
    setContinuation(null);
    handleFindSlots();
    } finally {
      setSubmitting(false);
    }
  };

  const confirmContinuation = async () => {
    if (submitting || !continuation?.quote?.hasEnoughBalance) return;
    setSubmitting(true);
    try {
      const { booking, payload, quote } = continuation;
      const response = await extendBooking(booking._id, {
        ...payload,
        expectedExtraAmount: quote.extraAmount,
      });
      if (!response.ok) {
        setContinuation({
          ...continuation,
          quote: continuationErrorKeys[response.data?.code] ? null : response.data?.data || quote,
          error: continuationErrorMessage(response, t),
        });
        return;
      }
      setContinuation(null);
      setAdjacentBookingNotice(null);
      setAdjacentMoveAcknowledged(false);
      setSeparateBookingChosen(false);
      setSelectedSlotKey('');
      setSelectedServices([]);
      setSelectedVoucherId('');
      void Promise.allSettled([
        getWalletInfo().then((result) => { if (result.ok && result.data?.data) setWallet(result.data.data); }),
        handleFindSlots(),
        fetchLiveMapData(),
      ]);
      setSuccess(t('booking.continuation.success'));
    } catch {
      setContinuation({ ...continuation, error: t('booking.continuation.unavailable') });
    } finally {
      setSubmitting(false);
    }
  };

  const continuationPeriod = (start, end) => {
    const dateFormatter = new Intl.DateTimeFormat(locale, {
      day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh',
    });
    const timeFormatter = new Intl.DateTimeFormat(locale, {
      hour: '2-digit', minute: '2-digit', hour12: language !== 'vi', timeZone: 'Asia/Ho_Chi_Minh',
    });
    const startValue = new Date(start);
    const endValue = new Date(end);
    return {
      startDate: dateFormatter.format(startValue),
      startTime: timeFormatter.format(startValue),
      endDate: dateFormatter.format(endValue),
      endTime: timeFormatter.format(endValue),
    };
  };

  const handleEditCartItem = (item) => {
    const localStart = toDateTimeLocal(new Date(item.startTime));
    const localEnd = toDateTimeLocal(new Date(item.endTime));

    setEditingClientItemId(item.clientItemId);
    setStartDate(localStart.split('T')[0]);
    setStartTimeStr(localStart.split('T')[1]);
    setEndDate(localEnd.split('T')[0]);
    setEndTimeStr(localEnd.split('T')[1]);
    setVehicleId(item.vehicleId || '');
    setManualPlate(item.vehicleId ? '' : item.licensePlate);
    setSelectedServices(item.serviceIds || []);
    setSelectedVoucherId(item.voucherId || '');
    setSelectedSlotKey(`${item.floorId}:${item.slotCode}`);
    setCurrentFloorId(item.floorId);
    setSuccess('');
    setError('');

    window.requestAnimationFrame(() => {
      bookingEditorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleRemoveCartItem = async (clientItemId) => {
    const itemToRemove = cartItems.find(i => i.clientItemId === clientItemId);
    if (itemToRemove && itemToRemove.holdId) {
      await releaseBookingHold(itemToRemove.holdId).catch(() => {});
      handleFindSlots();
      fetchActiveHoldsData();
    }
    setCartItems((current) => current.filter((item) => item.clientItemId !== clientItemId));
    setCartItemErrors((current) => {
      const next = { ...current };
      delete next[clientItemId];
      return next;
    });
    if (editingClientItemId === clientItemId) {
      setEditingClientItemId(null);
    }
  };

  const startTopUpForShortfall = async (shortfall) => {
    let amountToTopUp = Math.ceil(Number(shortfall));
    if (amountToTopUp > 0 && amountToTopUp < 2000) {
      amountToTopUp = 2000;
    }
    
    if (!Number.isFinite(amountToTopUp) || amountToTopUp <= 0) {
      setError(t('booking.couldNotDetermineTheRemainingAmountRequired'));
      return;
    }

    setTopUpLoading(true);
    try {
      const topUpRes = await createTopUpUrl(amountToTopUp, {
        purpose: 'booking_shortfall',
        checkout: {
          bookingSource: 'WEB_BOOKING',
          expectedTotal: cartGrandTotal,
          items: cartApiItems.map(item => ({
            ...item, holdId: cartItems.find(cartItem => cartItem.clientItemId === item.clientItemId)?.holdId,
          })),
        },
      });
      if (topUpRes.ok) {
        const payment = { ...topUpRes.data?.data, holdIds: cartItems.map(item => item.holdId) };
        writePendingBookingPayment('web', payment);
        setTopUpData(payment);
        setCartItems(current => current.map(item => payment.holdIds.includes(item.holdId)
          ? { ...item, holdExpiresAt: payment.expiresAt } : item));
        setShowTopUpModal(true);
      } else if (isPolicyAcceptanceRequired(topUpRes.data)) {
        setMissingPolicies(extractMissingPolicies(topUpRes.data));
        setPendingPolicyAction(() => () => startTopUpForShortfall(shortfall));
        setShowGlobalPolicyModal(true);
      } else {
        const msg = topUpRes.data?.message || 'Insufficient balance and failed to generate top-up QR.';
        setError(msg);
      }
    } catch {
      setError(t('booking.insufficientBalanceNetworkErrorWhileGeneratingTopup'));
    } finally {
      setTopUpLoading(false);
    }
  };

  const cancelPendingBookingTopUp = async () => {
    const orderCode = topUpData?.orderCode;
    setTopUpLoading(true);

    try {
      if (orderCode) {
        const cancelRes = await getTopUpStatus(orderCode, true);
        if (!cancelRes.ok || cancelRes.data?.data?.status !== 'CANCELLED') {
          setError(cancelRes.data?.message || t('booking.couldNotCancelThePendingTopup'));
          return;
        }
      }
      clearPendingBookingPayment('web');
      setShowTopUpModal(false);
      setTopUpData(null);
      setTopUpSuccess(false);
    } catch {
      setError(t('booking.networkErrorWhileCancellingThePendingTopup'));
    } finally {
      setTopUpLoading(false);
    }
  };


  useEffect(() => {
    const startObj = new Date(startTime);
    const endObj = new Date(endTime);
    const now = new Date();
    
    if (startObj < now) return;
    if ((endObj - startObj) / 60000 < MIN_BOOKING_DURATION_MINUTES) return;
    
    const timer = setTimeout(() => {
      handleFindSlots();
    }, 0);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startTime, endTime]);

  useEffect(() => {
    if (cartItems.length === 0) {
      quoteRequestIdRef.current += 1;
      const timer = setTimeout(() => {
        setCartQuote(null);
        setCartItemErrors({});
      }, 0);
      return () => clearTimeout(timer);
    }

    const requestId = ++quoteRequestIdRef.current;
    const timer = setTimeout(async () => {
      try {
        const res = await quoteBulkBooking({ items: cartApiItems });
        if (requestId !== quoteRequestIdRef.current) return;

        if (!res.ok) {
          setCartQuote(null);
          const quoteMessage = res.data?.message || t('booking.slotsQuote');
          const nextErrors = toItemErrorMap(res.data?.data?.itemErrors || []);
          setCartItemErrors(Object.keys(nextErrors).length > 0
            ? nextErrors
            : { __quote: { message: quoteMessage } });
          setError(quoteMessage);
          return;
        }

        const data = res.data?.data || {};
        if (data.items || data.grandTotal !== undefined) {
          setCartQuote({
            requestItems: cartApiItems,
            grandTotal: data.grandTotal,
            walletBalance: data.walletBalance,
            shortfall: data.shortfall,
            items: data.items,
          });
        }
        setCartItemErrors(toItemErrorMap(data.itemErrors || []));
      } catch (err) {
        if (requestId !== quoteRequestIdRef.current) return;
        console.error('Bulk quote failed', err);
        setCartQuote(null);
        const quoteMessage = t('booking.networkQuote');
        setCartItemErrors({ __quote: { message: quoteMessage } });
        setError(quoteMessage);
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      if (quoteRequestIdRef.current === requestId) {
        quoteRequestIdRef.current += 1;
      }
    };
  }, [cartApiItems, cartItems.length, t]);


  const toggleService = (serviceId) => {
    setSelectedServices((current) =>
      current.includes(serviceId)
        ? current.filter((id) => id !== serviceId)
        : [...current, serviceId]
    );
  };

  const handleBookingClick = () => {
    if (!currentCartQuote) return;
    if (Object.keys(cartItemErrors).length > 0) {
      setError(t('booking.fixHighlightedBookingItemsBeforeCheckout'));
      return;
    }
    setShowCheckoutConfirm(true);
  };

  const executeCheckoutCart = async () => {
    setSubmitting(true);
    setError('');
    setSuccess('');

    try {
      if (cartItems.length === 0) {
        setError(t('booking.addAtLeastOneVehicleToThe'));
        return;
      }

      if (!currentCartQuote) {
        setError(t('booking.calculatingCart'));
        return;
      }

      if (Object.keys(cartItemErrors).length > 0) {
        setError(t('booking.fixHighlightedBookingItemsBeforeCheckout'));
        return;
      }

      const walletRes = await getWalletInfo();
      const latestWallet = walletRes.ok ? walletRes.data?.data : wallet;
      if (latestWallet) setWallet(latestWallet);

      const latestBalance = Number(latestWallet?.balance || 0);
      const latestShortfall = Math.max(cartGrandTotal - latestBalance, 0);
      if (latestShortfall > 0) {
        await startTopUpForShortfall(latestShortfall);
        return;
      }

      const checkoutItems = cartApiItems.map((item) => ({
        ...item,
        holdId: cartItems.find(c => c.clientItemId === item.clientItemId)?.holdId,
      }));

      const res = await createBulkBooking({
        idempotencyKey: checkoutIdempotencyKeyRef.current,
        items: checkoutItems,
      });

      if (!res.ok) {
        const errorMessage = res.data?.message || '';
        const itemErrors = res.data?.data?.itemErrors || [];
        
        if (isPolicyAcceptanceRequired(res.data)) {
          setMissingPolicies(extractMissingPolicies(res.data));
          setPendingPolicyAction(() => executeCheckoutCart);
          setShowGlobalPolicyModal(true);
        }

        if (itemErrors.length > 0) {
          setCartItemErrors(toItemErrorMap(itemErrors));
          setError(errorMessage || t('booking.oneOrMoreBookingItemsNeedAttention'));
          return;
        }

        if (res.data?.code === 'INSUFFICIENT_WALLET_BALANCE' || errorMessage.toLowerCase().includes('insufficient')) {
          const shortfall = Math.max(Number(res.data?.data?.shortfall || 0), 0);
          await startTopUpForShortfall(shortfall);
          return;
        }

        setError(errorMessage || t('booking.couldNotCreateBooking'));
        return;
      }

      setBookingInfo(res.data?.data);
      setShowSuccessModal(true);

      const confirmedTotal = bookingConfirmationSummary(res.data?.data).total;
      setSuccess(confirmedTotal === null ? t('booking.bookingOrderCreated') : t('booking.walletCharged', { amount: formatMoney(confirmedTotal) }));
      setCartItems([]);
      checkoutIdempotencyKeyRef.current = createClientItemId();
      setCartQuote(null);
      setCartItemErrors({});
      setSelectedServices([]);
      setSelectedSlotKey('');
      await loadData(true);
    } catch {
      setError(t('booking.networkErrorWhileCreatingBookingOrder'));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAFAFA] pt-24 pb-12">
        <Loader2 className="w-8 h-8 animate-spin text-gold" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-charcoal pt-24 pb-6 px-6 md:px-8 flex flex-col">
      <style dangerouslySetInnerHTML={{ __html: `
        .time-scrollbar::-webkit-scrollbar {
          width: 5px;
        }
        .time-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .time-scrollbar::-webkit-scrollbar-thumb {
          background-color: #e5e7eb;
          border-radius: 20px;
        }
        .time-scrollbar::-webkit-scrollbar-thumb:hover {
          background-color: #d1d5db;
        }
        @media (max-width: 639px) {
          .booking-editor {
            min-width: 0;
            overflow-wrap: anywhere;
          }
          .booking-editor .booking-date-time {
            height: auto;
            flex-wrap: wrap;
          }
          .booking-date-time > .booking-date-picker {
            flex: 1.35 0 148px;
            height: 44px;
          }
          .booking-date-time > .booking-time-picker {
            flex: 1 0 100px;
            height: 44px;
          }
          .booking-time-picker > button {
            width: 100%;
          }
          .booking-date-picker [role="dialog"] {
            width: min(292px, calc(100vw - 82px));
          }
          .booking-date-picker .grid-cols-7 > button {
            max-width: 100%;
          }
          .booking-services .flex,
          .booking-summary > .flex,
          .booking-voucher-picker .flex {
            min-width: 0;
            flex-wrap: wrap;
            gap: 8px;
          }
          .booking-services button > .flex {
            flex: 1 1 120px;
            flex-wrap: nowrap;
          }
          .booking-services button > .flex > div:last-child {
            min-width: 0;
          }
          .booking-summary > .flex > span {
            min-width: 0;
            max-width: 100%;
          }
          .booking-summary > .flex > span:last-child {
            margin-left: auto;
            text-align: right;
          }
          .booking-summary svg {
            flex-shrink: 0;
          }
          .booking-voucher-picker .truncate {
            white-space: normal;
            overflow: visible;
          }
        }
      `}} />
      <div className="max-w-[1400px] mx-auto w-full flex-1 flex flex-col">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-4">
          <div>
            <h1 className="text-3xl lg:text-4xl font-black text-gray-900 tracking-tight">{t('booking.title')}</h1>
            <p className="text-gray-500 font-medium mt-1">{t('booking.description')}</p>
          </div>
          <div className="bg-white px-5 py-3 rounded-2xl border border-gray-200 shadow-sm flex items-center gap-4">
            <div>
              <div className="text-[10px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-0.5">
                <Wallet size={12} /> {t('booking.walletBalance')}
              </div>
              <div className="text-xl font-black text-gray-900">
                {wallet ? formatMoney(wallet.balance) : '0 VND'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => { window.location.href = '/customer/wallet'; }}
              className="w-10 h-10 rounded-xl bg-gold/10 text-gold flex items-center justify-center hover:bg-gold hover:text-white transition shadow-sm"
            >
              +
            </button>
          </div>
        </div>

        <div className="mb-5 inline-flex w-full max-w-md rounded-2xl border border-gray-200 bg-white p-1.5 shadow-sm" role="tablist" aria-label={t('booking.bookingMode')}>
          <button type="button" role="tab" aria-selected={bookingMode === 'manual'} onClick={() => setBookingMode('manual')} className={`flex-1 rounded-xl px-4 py-3 text-sm font-black transition ${bookingMode === 'manual' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-500 hover:text-gray-900'}`}>{t('booking.manualMode')}</button>
          <button type="button" role="tab" aria-selected={bookingMode === 'ai'} onClick={() => setBookingMode('ai')} className={`flex-1 rounded-xl px-4 py-3 text-sm font-black transition ${bookingMode === 'ai' ? 'bg-gradient-to-r from-yellow-400 to-amber-300 text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-900'}`}>{t('booking.aiMode')}</button>
        </div>

        {(error || success) && (
          <div className={`mb-6 rounded-2xl border px-4 py-3 flex items-start gap-3 ${error
              ? 'bg-rose-50 border-rose-200 text-rose-600'
              : 'bg-emerald-50 border-emerald-200 text-emerald-600'
            }`}>
            {error ? <AlertCircle size={18} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={18} className="mt-0.5 shrink-0" />}
            <span className="text-sm font-semibold">{error || success}</span>
          </div>
        )}

        {bookingMode === 'ai' ? <AiBookingPanel
          initialLanguage={language}
          vehicles={vehicles}
          onVehiclesChanged={loadData}
          onSwitchToManual={() => setBookingMode('manual')}
          mapFloors={floors}
          mapFloorId={currentFloorId}
          onMapFloorSelect={setCurrentFloorId}
          mapActiveSessions={activeSessions}
          mapDbSlots={dbSlots}
          mapActiveHolds={visibleActiveHolds}
          bookingRestriction={profile?.bookingRestriction}
        /> : <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 flex-1 lg:min-h-0">
          <section className="min-w-0 xl:col-span-4 flex flex-col gap-4 xl:overflow-y-auto time-scrollbar xl:pr-2 pb-4 h-full">
            <div ref={bookingEditorRef} className="booking-editor rounded-3xl bg-white border border-gray-200 p-4 shadow-sm shrink-0 scroll-mt-28">
              <h2 className="text-lg font-black mb-3 text-gray-900">{t('booking.details')}</h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-4">
                <div className="block">
                  <span className="text-[11px] text-gray-400 uppercase tracking-widest font-bold mb-1.5 block">{t('booking.startTime')}</span>
                  <div className="booking-date-time flex min-w-0 gap-2 h-11">
                    <CustomDatePicker
                      value={startDate}
                      minDate={todayDateStr}
                      onChange={(nextDate) => handleStartChange(nextDate, startTimeStr)}
                    />
                    <CustomTimePicker
                      value={startTimeStr}
                      onChange={(val) => handleStartChange(startDate, val)}
                      options={BOOKING_CLOCK_OPTIONS}
                      minTime={startMinTime}
                    />
                  </div>
                </div>
                <div className="block">
                  <span className="text-[11px] text-gray-400 uppercase tracking-widest font-bold mb-1.5 block">{t('booking.endTime')}</span>
                  <div className="booking-date-time flex min-w-0 gap-2 h-11">
                    <CustomDatePicker
                      value={endDate}
                      minDate={startDate}
                      onChange={(nextDate) => handleEndChange(nextDate, endTimeStr)}
                    />
                    <CustomTimePicker
                      value={endTimeStr}
                      onChange={(val) => handleEndChange(endDate, val)}
                      options={BOOKING_CLOCK_OPTIONS}
                      minTime={endMinTime}
                    />
                  </div>
                </div>
              </div>

              {/* AI Occupancy & Peak Times Forecast is positioned on the right below the slots map */}
              <div className="mt-4">
              {durationHours > 168 && (
                <div className="mb-4 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-sm">
                  <div className="flex items-center gap-2">
                    <Sparkles size={16} className="text-amber-600 shrink-0" />
                    <span>
                      {t('booking.longStay', { days: Math.floor(durationHours / 24), hours: durationHours % 24 })}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowVipModal(true)}
                    className="inline-flex items-center justify-center whitespace-nowrap rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-black text-white hover:bg-amber-600 transition shadow-sm self-start sm:self-auto"
                  >
                    {t('booking.viewVip')}
                  </button>
                </div>
              )}

                <span className="text-[11px] text-gray-400 uppercase tracking-widest font-bold">{t('booking.vehicle')}</span>
                {vehicles.length > 0 ? (
                  <CustomVehiclePicker
                    value={vehicleId}
                    vehicles={vehicles}
                    onChange={setVehicleId}
                  />
                ) : (
                  <input
                    value={manualPlate}
                    onChange={handleManualPlateChange}
                    placeholder={t('booking.licensePlate')}
                    className="mt-1 w-full rounded-xl bg-gray-50 border border-gray-200 px-3 py-2.5 text-sm font-semibold text-gray-800 outline-none focus:border-gold focus:ring-1 focus:ring-gold transition uppercase font-mono tracking-wider"
                  />
                )}

                {vehicleId === '' && vehicles.length > 0 && (
                  <input
                    value={manualPlate}
                    onChange={handleManualPlateChange}
                    placeholder={t('booking.licensePlate')}
                    className="mt-2 w-full rounded-xl bg-gray-50 border border-gray-200 px-3 py-2.5 text-sm font-semibold text-gray-800 outline-none focus:border-gold focus:ring-1 focus:ring-gold transition uppercase font-mono tracking-wider"
                  />
                )}

                {activeMembershipType && isRegisteredPlate && selectedSlot && (
                  <div className={`mt-3 rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                    selectedSlotIsOwnVipSlot
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-amber-200 bg-amber-50 text-amber-700'
                  }`}>
                    {selectedSlotIsOwnVipSlot
                      ? t('booking.ownVip')
                      : t('booking.vipLimit')}
                  </div>
                )}

              </div>

              <div className="booking-services mt-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] text-gray-400 uppercase tracking-widest font-bold">{t('booking.extraServices')}</span>
                  <span className="text-xs font-black text-gray-900">{formatMoney(serviceTotal)}</span>
                </div>
                <div className="space-y-1.5 max-h-32 overflow-auto pr-1 time-scrollbar">
                  {services.length === 0 ? (
                    <div className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3 text-sm text-gray-400 font-medium">
                      {t('booking.noActiveServices')}
                    </div>
                  ) : (
                    services.map((service) => (
                      <button
                        key={service._id}
                        type="button"
                        onClick={() => {
                          if (String(service._id) !== freeServiceId) toggleService(service._id);
                        }}
                        className={`w-full rounded-xl border px-3 py-2 text-left transition flex items-center justify-between ${
                          effectiveSelectedServices.includes(service._id)
                            ? 'bg-gold/10 border-gold shadow-sm'
                            : 'bg-white border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                            effectiveSelectedServices.includes(service._id) ? 'bg-gold border-gold text-white' : 'border-gray-300 bg-white'
                          }`}>
                            {effectiveSelectedServices.includes(service._id) && <Check size={12} strokeWidth={4} />}
                          </div>
                          <div>
                            <div className="font-bold text-[13px] text-gray-900 leading-tight">{service.name}</div>
                            <div className="text-[10px] font-medium text-gray-400 leading-tight">{t('booking.serviceMinutes', { count: service.timeCost || 30 })}</div>
                          </div>
                        </div>
                        {String(service._id) === freeServiceId ? (
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-gray-400 line-through">{formatMoney(service.price)}</div>
                            <div className="text-[13px] font-black text-emerald-600">0 VND</div>
                          </div>
                        ) : (
                          <div className="text-[13px] font-black text-gray-900">{formatMoney(service.price)}</div>
                        )}
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div className="mt-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-widest text-gray-400">{t('booking.voucher')}</span>
                  {selectedVoucher && pricePreview && <span className={`text-xs font-black ${meetsVoucherMinimum ? 'text-emerald-600' : 'text-red-600'}`}>{meetsVoucherMinimum ? t('booking.applied') : 'Minimum not met'}</span>}
                </div>
                <CustomVoucherPicker
                  value={selectedVoucherId}
                  vouchers={selectableVouchers}
                  onChange={setSelectedVoucherId}
                />
                {selectedVoucher && pricePreview && (
                  <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                    {!meetsVoucherMinimum ? `Minimum booking: ${formatMoney(selectedVoucher.benefitSnapshot.minimumAmount)}` : selectedVoucher.benefitSnapshot?.type === 'PERCENT_DISCOUNT'
                      ? `Discount ${selectedVoucher.benefitSnapshot.discountPercent}%: -${formatMoney(baseGrandTotal - grandTotal)}`
                      : selectedVoucher.benefitSnapshot?.type === 'FIXED_DISCOUNT' ? `Discount: -${formatMoney(baseGrandTotal - grandTotal)} (minimum ${formatMoney(selectedVoucher.benefitSnapshot.minimumAmount)})` : `Free service: ${selectedVoucher.benefitSnapshot?.serviceId?.name || t('booking.includedService')}`}
                  </p>
                )}
              </div>

              <div className="booking-summary mt-4 rounded-2xl border border-gray-100 bg-gray-50 p-3 space-y-2 shadow-inner">
                {lastAddedItem && (
                  <p className="text-xs font-bold text-emerald-700">{t('booking.lastAddedSummary', { slot: lastAddedItem.slotCode })}</p>
                )}
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500 font-medium flex items-center gap-2"><Clock size={15} /> {t('booking.duration')}</span>
                  <span className="text-right font-bold text-gray-900">
                    {t('booking.billableDuration', { minutes: durationMinutes, hours: durationHours })}
                    {durationMinutes > 0 && durationMinutes < 60 && (
                      <span className="mt-0.5 block text-[10px] font-semibold text-amber-600">{t('booking.discountDuration')}</span>
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500 font-medium flex items-center gap-2"><CreditCard size={15} /> {t('booking.parking')}</span>
                  <span className="font-bold text-gray-900 text-right">
                    {summaryReady ? formatMoney(displayedParking) : '—'}
                    {!lastAddedItem && pricePreview?.capHours && !selectedSlotIsOwnVipSlot && (
                      <span className="block text-[10px] text-emerald-600">{t('booking.capApplied', { hours: pricePreview.capHours })}</span>
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500 font-medium flex items-center gap-2"><Sparkles size={15} /> {t('booking.services')}</span>
                  <span className="font-bold text-gray-900">{lastAddedItem && !summaryReady ? '—' : formatMoney(displayedServices)}</span>
                </div>
                {summaryReady && displayedDiscount > 0 && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-500 font-medium">{t('booking.voucherDiscount')}</span>
                    <span className="font-bold text-emerald-700">−{formatMoney(displayedDiscount)}</span>
                  </div>
                )}
                <div className="pt-2 border-t border-gray-200 flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-2 font-black text-gray-900">
                    {t('booking.bookingTotal')}
                    {!lastAddedItem && !selectedSlotIsOwnVipSlot && pricePreview?.appliedPolicies?.length > 0 && (
                      <span className="rounded-full bg-amber-100 px-2 py-1 text-[10px] font-black text-amber-700">
                        {pricePreview.appliedPolicies.map((policy) => policy.name).join(', ')}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-black text-gray-900">{summaryReady ? formatMoney(displayedTotal) : '—'}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500 font-medium flex items-center gap-2"><Wallet size={15} /> {t('booking.walletBalance')}</span>
                  <span className="font-bold text-gray-900">{formatMoney(walletBalance)}</span>
                </div>
                <div className="pt-3 border-t border-gray-200 flex items-center justify-between gap-2">
                  <span className="font-black text-gray-900">{t('booking.topUpNeeded')}</span>
                  <span className="shrink-0 text-right text-xl font-black text-gold">{summaryReady ? formatMoney(displayedShortfall) : '—'}</span>
                </div>

                {lastAddedItem && !summaryReady && (
                  <p role="status" className="text-xs font-semibold text-gray-500">{t(hasCartErrors ? 'booking.slotsQuote' : 'booking.calculatingCart')}</p>
                )}
                {!lastAddedItem && shouldQuoteParking && !currentParkingQuote && (
                  <p role="status" className="text-xs font-semibold text-gray-500">{t('booking.calculatingParking')}</p>
                )}
                {!lastAddedItem && currentParkingQuote?.error && (
                  <div role="status" className="text-xs font-semibold text-rose-600">
                    {currentParkingQuote.validationMessage || t('booking.pricingUnavailable')}{' '}
                    {!currentParkingQuote.validationMessage && (
                      <button type="button" onClick={() => setParkingQuoteAttempt(attempt => attempt + 1)} className="underline">{t('booking.retryPricing')}</button>
                    )}
                  </div>
                )}
                {pricePreview && selectedSlot && hasEnoughWallet && (
                  <div className="rounded-xl border border-cyan-100 bg-cyan-50 px-3 py-2 text-xs font-bold flex items-center gap-2 text-cyan-700">
                    <Lock size={14} />
                    {t('booking.slotHoldHint')}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-1 shrink-0">
              <button
                type="button"
                onClick={() => handleAddOrUpdateCartItem()}
                disabled={submitting || topUpLoading || !pricePreview || !selectedSlot || checkingSlots}
                className="w-full rounded-2xl bg-gradient-to-r from-gold to-yellow-500 hover:from-yellow-500 hover:to-gold disabled:opacity-50 text-black px-4 py-4 font-black transition flex items-center justify-center gap-2 shadow-[0_4px_20px_rgba(212,175,55,0.4)] hover:shadow-[0_8px_25px_rgba(212,175,55,0.5)] active:scale-[0.98]"
              >
                <Plus size={18} />
                {editingClientItemId ? t('booking.updateItem') : t('booking.addToList')}
              </button>
            </div>

            <div className="rounded-3xl bg-white border border-gray-200 p-4 shadow-sm shrink-0">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <h2 className="text-lg font-black text-gray-900">{t('booking.bookingList')}</h2>
                  <p className="text-xs text-gray-500 font-medium">{t('booking.checkoutMany')}</p>
                </div>
                <div className="rounded-full bg-gray-100 px-3 py-1 text-xs font-black text-gray-700">
                  {cartItems.length}/5
                </div>
              </div>

              {cartItems.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50 px-4 py-6 text-center">
                  <p className="text-sm font-bold text-gray-500">{t('booking.noVehiclesAdded')}</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {cartItems.map((item, index) => {
                    const itemError = cartItemErrors[item.clientItemId];
                    const quotedItem = currentCartQuote?.items?.find((quoteItem) => quoteItem.clientItemId === item.clientItemId);
                    const amounts = cartItemAmounts(item, quotedItem);

                    return (
                      <div
                        key={item.clientItemId}
                        className={`rounded-2xl border p-3 ${
                          itemError ? 'border-rose-200 bg-rose-50' : 'border-gray-200 bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-[11px] font-black text-gray-400 uppercase tracking-widest">
                              {t('booking.vehicleNumber', { number: index + 1 })}
                            </div>
                            <div className="font-black text-gray-900 truncate">{item.vehicleLabel}</div>
                            <div className="text-xs font-semibold text-gray-500 mt-1">
                              {t('booking.cartSlot', { code: item.slotCode })} {item.floorName ? `- ${item.floorName}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleEditCartItem(item)}
                              className="w-8 h-8 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-black transition"
                            >
                              {t('booking.edit')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveCartItem(item.clientItemId)}
                              className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center transition"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>

                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-semibold text-gray-500">
                          <div>{formatDateTime(item.startTime, locale)}</div>
                          <div>{formatDateTime(item.endTime, locale)}</div>
                        </div>

                        {item.serviceNames.length > 0 && (
                          <div className="mt-2 text-xs font-semibold text-gray-500">
                            {t('booking.cartServices', { names: item.serviceNames.join(', ') })}
                          </div>
                        )}
                        {item.voucherName && (
                          <div className="mt-2 text-xs font-bold text-emerald-600">{t('booking.cartVoucher', { name: item.voucherName })}</div>
                        )}
                        {quotedItem && (
                          <div className="mt-2 space-y-1 text-xs text-gray-600">
                            <div className="flex justify-between gap-2"><span>{t('booking.parking')}</span><span>{formatMoney(amounts.parking)}</span></div>
                            <div className="flex justify-between gap-2"><span>{t('booking.services')}</span><span>{formatMoney(amounts.services)}</span></div>
                            {amounts.base > amounts.total && (
                              <div className="flex justify-between gap-2 text-emerald-700"><span>{t('booking.voucherDiscount')}</span><span>−{formatMoney(amounts.base - amounts.total)}</span></div>
                            )}
                          </div>
                        )}

                        <div className="mt-3 flex items-center justify-between">
                          <span className={`text-xs font-black ${itemError ? 'text-rose-600' : 'text-emerald-600'}`}>
                            {itemError ? itemError.message : t(quotedItem ? 'booking.ready' : hasCartErrors ? 'booking.slotsQuote' : 'booking.calculatingCart')}
                          </span>
                          <span className="flex flex-col items-end gap-1 text-sm font-black text-gray-900">
                            {quotedItem && amounts.base > amounts.total && <span className="text-[11px] text-gray-400 line-through">{formatMoney(amounts.base)}</span>}
                            <span>{quotedItem ? formatMoney(amounts.total) : '—'}</span>
                          </span>
                        </div>
                      </div>
                    );
                  })}

                  {hasActiveCheckoutHold && (
                    <div className="hidden"></div>
                  )}

                  <div className="rounded-2xl border border-gray-100 bg-gray-50 p-4 space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-500 font-semibold">{t('booking.walletBalance')}</span>
                      <span className="font-black text-gray-900">{formatMoney(walletBalance)}</span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-500 font-semibold">{t('booking.cartTotal')}</span>
                      <span className="text-right">
                        {currentCartQuote && !hasCartErrors && cartHasVoucher && cartBaseGrandTotal > cartGrandTotal && (
                          <span className="block text-xs font-bold text-gray-400 line-through">{formatMoney(cartBaseGrandTotal)}</span>
                        )}
                        <span className="font-black text-gold text-lg">{currentCartQuote && !hasCartErrors ? formatMoney(cartGrandTotal) : '—'}</span>
                      </span>
                    </div>
                    {currentCartQuote && !hasCartErrors && cartWalletShortfall > 0 && (
                      <div className="rounded-xl border border-rose-100 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-600">
                        {t('booking.shortfallHint', { amount: formatMoney(cartWalletShortfall) })}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleBookingClick}
                    disabled={submitting || topUpLoading || !currentCartQuote || cartItems.length === 0 || hasCartErrors}
                    className="w-full rounded-2xl bg-gray-900 hover:bg-black disabled:opacity-50 text-white px-4 py-4 font-black transition flex items-center justify-center gap-2 shadow-sm active:scale-[0.98]"
                  >
                    {(submitting || topUpLoading ) ? <Loader2 size={18} className="animate-spin" /> : <CheckCircle2 size={18} />}
                    {!currentCartQuote && !hasCartErrors ? t('booking.calculatingCart') : currentCartQuote && cartWalletShortfall > 0 ? t('booking.topUpAmount', { amount: formatMoney(cartWalletShortfall) }) : hasActiveCheckoutHold ? t('booking.payAmount', { amount: formatMoney(cartGrandTotal) }) : t('booking.bookingAction')}
                  </button>
                </div>
              )}
            </div>
          </section>

          <section className="xl:col-span-8 flex flex-col gap-6">
            <div className="rounded-3xl bg-white border border-gray-200 p-4 shadow-sm flex flex-col h-[520px]">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-3 px-2 pt-2">
              <div>
                <div className="flex items-center gap-2">
                  <MapPin size={20} className="text-cyan-500" />
                  <h2 className="text-lg font-black text-gray-900">{t(showLiveMap ? 'aiBookingUi.liveParkingMap' : 'booking.availableSlots')}</h2>
                </div>
                <p className="text-sm font-medium text-gray-500">
                  {t(showLiveMap ? 'aiBookingUi.currentAvailabilityOnTheSelectedFloor' : 'booking.availableSlotsHint')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="text-sm text-emerald-600 font-bold px-3 py-1 bg-emerald-50 rounded-full border border-emerald-100">
                  {showLiveMap && scheduledMap
                    ? t('aiBookingUi.availableOnFloor', { count: scheduledMap.filter(s => String(s.floorId) === String(currentFloorId) && isLiveParkingSlotBookable(s, selectedVehicle?.type === 'electric_car')).length })
                    : t('booking.slotsAvailable', { count: slots.length })}
                </div>
                <button
                  type="button"
                  onClick={() => { fetchLiveMapData(); handleFindSlots(); }}
                  className="rounded-xl border border-gray-200 bg-white p-2 text-gray-600 hover:border-cyan-300 transition"
                  title={t('aiBookingUi.refreshParkingMap')}
                >
                  <RefreshCw size={15} />
                </button>
              </div>
            </div>

            <div className="flex-1 w-full relative rounded-2xl overflow-hidden border border-[#0b0e16] bg-[#0b0e16] shadow-inner">
              {/* Floor Selection */}
              {floors.length > 0 && !checkingSlots && (
                <div className="absolute top-4 left-0 right-0 flex justify-center flex-wrap gap-2 z-30 px-4">
                  {floors.map(f => (
                    <button
                      key={f._id}
                      type="button"
                      onClick={() => setCurrentFloorId(f._id)}
                      className={`px-6 py-1.5 rounded-full font-bold text-xs transition-all shadow-sm ${
                        currentFloorId === f._id
                          ? 'bg-cyan-500 text-white shadow-lg shadow-cyan-500/20'
                          : 'bg-[#181c23]/80 border border-white/10 text-gray-400 hover:text-white hover:bg-[#1f242d]/80 backdrop-blur'
                      }`}
                    >
                      {f.name}
                    </button>
                  ))}
                </div>
              )}

              {checkingSlots && (
                <div className="absolute inset-0 z-20 bg-[#0b0e16]/80 backdrop-blur-sm flex flex-col items-center justify-center text-center p-8">
                  <Loader2 size={40} className="text-cyan-400 animate-spin mb-4" />
                  <p className="font-black text-white">{t('booking.findingSlots')}</p>
                </div>
              )}

              {slots.length === 0 && !checkingSlots && !showLiveMap && (
                <div className="absolute inset-0 z-10 bg-[#0b0e16]/80 backdrop-blur-md flex flex-col items-center justify-center text-center p-8">
                  <div className="w-16 h-16 bg-[#181c23] shadow-xl shadow-black/50 border border-white/10 rounded-full flex items-center justify-center mb-4">
                    <MapPin className="w-8 h-8 text-cyan-500" />
                  </div>
                  <p className="font-black text-white text-xl">{t('booking.validTime')}</p>
                  <p className="text-sm font-medium text-gray-400 mt-2 max-w-xs mx-auto">{t('booking.validTimeHint')}</p>
                </div>
              )}

              <ParkingMapViewer
                floors={floors}
                currentFloorId={currentFloorId}
                onFloorSelect={setCurrentFloorId}
                activeSessions={activeSessions}
                dbSlots={dbSlots}
                activeHolds={visibleActiveHolds}
                liveSlots={showLiveMap ? scheduledMap : null}
                availableSlots={scheduledSlots}
                vehicleType={vehicles.find((v) => v._id === vehicleId)?.type || 'car'}
                selectedSlotId={
                  cartItems.length > 0 
                    ? [...cartItems.map(item => `${item.floorId}:${item.slotCode}`), selectedSlotKey].filter(Boolean)
                    : (selectedSlotKey || null)
                }
                onSelectSlot={(slot, floorId) => setSelectedSlotKey(`${floorId}:${slot.id}`)}
                is2DMode={true}
                hideUI={true}
                theme="dark"
              />

              {/* Legend Overlay */}
              {!checkingSlots && (slots.length > 0 || showLiveMap) && (
                <div className="absolute bottom-4 left-0 right-0 flex justify-center z-30 pointer-events-none px-4">
                  <div className="bg-[#181c23]/80 backdrop-blur border border-white/10 px-5 py-2.5 rounded-full flex items-center gap-4 shadow-lg pointer-events-auto">
                    <p className="text-cyan-400 font-black text-[10px] uppercase tracking-widest pr-2 hidden sm:block">{t('booking.statusLegend')}</p>
                    <div className="flex items-center gap-1.5">
                      <div className="w-3.5 h-3.5 rounded-sm bg-white border border-gray-300"></div>
                      <span className="text-[10px] text-gray-300 font-bold tracking-wide">{t('booking.available')}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="w-3.5 h-3.5 rounded-sm bg-rose-200 border border-rose-600"></div>
                      <span className="text-[10px] text-gray-300 font-bold tracking-wide">{t('booking.occupied')}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="w-3.5 h-3.5 rounded-sm bg-cyan-500 border border-cyan-400"></div>
                      <span className="text-[10px] text-gray-300 font-bold tracking-wide">{t('booking.selected')}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="w-3.5 h-3.5 rounded-sm bg-yellow-100 border border-yellow-500"></div>
                      <span className="text-[10px] text-yellow-500 font-bold tracking-wide">{t('booking.vipPass')}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="w-3.5 h-3.5 rounded-sm bg-red-200 border border-red-500" style={{ backgroundImage: 'repeating-linear-gradient(45deg, rgba(239, 68, 68, 0.2), rgba(239, 68, 68, 0.2) 4px, rgba(127, 29, 29, 0.3) 4px, rgba(127, 29, 29, 0.3) 8px)' }}></div>
                      <span className="text-[10px] text-gray-300 font-bold tracking-wide">{t('booking.maintenance')}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="w-3.5 h-3.5 rounded-sm bg-orange-100 border border-orange-500"></div>
                      <span className="text-[10px] text-orange-500 font-bold tracking-wide">{t('booking.holdBooked')}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
            </div>

            <div className="min-w-0">
              <AIBusynessForecast
                selectedDate={startDate}
                selectedHour={parseInt(startTimeStr?.split(':')[0] || 12, 10)}
                vehicleType={
                  vehicles.find((v) => v._id === vehicleId)?.type ||
                  'car'
                }
                floorId={currentFloorId}
                floorName={floors.find((floor) => floor._id === currentFloorId)?.name}
                canSelectHour={forecastHourSelection.allowed}
                isHourSelectable={isForecastHourSelectable}
                isEndHourSelectable={isForecastEndHourSelectable}
                selectionDisabledReason={forecastHourSelection.reason}
                onSelectHour={(hour, rangePoint = 'start') => {
                  const nextTimeStr = `${String(hour).padStart(2, '0')}:00`;
                  if (rangePoint === 'end') handleEndChange(startDate, nextTimeStr);
                  else handleStartChange(startDate, nextTimeStr);
                }}
              />
            </div>
          </section>
        </div>}

      <VipPackageModal
        isOpen={showVipModal}
        onClose={() => setShowVipModal(false)}
        onSubscribed={async (vipInfo) => {
          const vipVehicleId = String(vipInfo.vehicle?._id || '');
          const vipPlate = String(vipInfo.vehicle?.licensePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
          const belongsToVipVehicle = (item) => (
            (vipVehicleId && String(item.vehicleId || '') === vipVehicleId)
            || (vipPlate && String(item.licensePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase() === vipPlate)
          );
          const removedItems = cartItems.filter(belongsToVipVehicle);

          setShowVipModal(false);
          setShowCheckoutConfirm(false);
          setCartQuote(null);
          setCartItemErrors({});
          setEditingClientItemId(null);
          setCartItems((current) => current.filter((item) => !belongsToVipVehicle(item)));
          setSelectedServices([]);
          setSelectedVoucherId('');
          setSelectedSlotKey('');
          setError('');
          setSuccess(`VIP activated for ${vipPlate || 'the selected vehicle'}. Its hourly-booking draft was removed because the dedicated VIP space can be used directly.`);
          await Promise.all(removedItems
            .filter((item) => item.holdId)
            .map((item) => releaseBookingHold(item.holdId).catch(() => null)));
          await loadData(true);
        }}
      />
      </div>

      {(continuation || adjacentBookingNotice) && (
        <Dialog open onClose={() => {
          if (submitting) return;
          setContinuation(null);
          setAdjacentBookingNotice(null);
          setAdjacentMoveAcknowledged(false);
          setSeparateBookingChosen(false);
        }} className="fixed inset-0 z-50 grid place-items-center bg-gray-950/60 p-3 backdrop-blur-sm sm:p-6">
          <DialogPanel className="scrollbar-hidden max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl overflow-y-auto rounded-[28px] border border-gray-200 bg-white text-gray-900 shadow-2xl sm:max-h-[calc(100dvh-3rem)]">
            <div className="flex items-center gap-3 px-4 pt-5 sm:px-6">
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gold/15 text-yellow-800">
                <Bell size={21} aria-hidden="true" />
              </span>
              <DialogTitle className="min-w-0 flex-1 text-lg font-black leading-tight sm:text-xl">
                {t('booking.continuation.title')}
              </DialogTitle>
              <button type="button" aria-label={t('booking.cancel')} disabled={submitting} onClick={() => {
                setContinuation(null);
                setAdjacentBookingNotice(null);
                setAdjacentMoveAcknowledged(false);
                setSeparateBookingChosen(false);
              }} className="grid size-11 shrink-0 place-items-center rounded-xl text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gray-900 disabled:opacity-50">
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            {!separateBookingChosen && continuation ? (
              <>
                <p className="mt-3 px-4 text-sm leading-relaxed text-gray-600 sm:px-6">
                  {t('booking.continuation.description', { plate: continuation.booking.licensePlate, currentSlot: continuation.booking.parkingSlot, newSlot: continuation.slotCode })}
                </p>
                <div className="mt-3 flex flex-wrap gap-2 px-4 sm:px-6">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-bold text-gray-700">
                    {language === 'vi' ? 'Xe' : 'Vehicle'} <strong className="text-gray-950">{continuation.booking.licensePlate}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-bold text-gray-700">
                    <MapPin size={13} aria-hidden="true" className="text-yellow-700" />
                    {language === 'vi' ? 'Ô hiện tại' : 'Current space'} <strong className="text-gray-950">{continuation.booking.parkingSlot}</strong>
                  </span>
                </div>
                {(() => {
                  const period = continuationPeriod(
                    continuation.payload.newStart,
                    continuation.payload.newEnd,
                  );
                  const label = continuation.direction === 'PREPEND'
                    ? 'mergeWithNext'
                    : 'mergeWithPrevious';
                  return (
                    <dl className="mx-4 mt-4 sm:mx-6">
                      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 shadow-sm sm:p-4">
                        <dt className="mb-3 text-[11px] font-black uppercase tracking-[0.14em] text-amber-800">
                          {t(`booking.continuation.${label}`)}
                        </dt>
                        <dd className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-4">
                          <div className="min-w-0">
                            <span className="block truncate text-[11px] font-semibold text-gray-500">{period.startDate}</span>
                            <strong className="mt-0.5 block text-base font-black tabular-nums text-gray-950 sm:text-lg">{period.startTime}</strong>
                          </div>
                          <span className="grid size-8 place-items-center rounded-full bg-amber-200 text-amber-900">
                            <ChevronRight size={17} aria-hidden="true" />
                          </span>
                          <div className="min-w-0 text-right">
                            <span className="block truncate text-[11px] font-semibold text-gray-500">{period.endDate}</span>
                            <strong className="mt-0.5 block text-base font-black tabular-nums text-gray-950 sm:text-lg">{period.endTime}</strong>
                          </div>
                        </dd>
                      </div>
                    </dl>
                  );
                })()}
                {continuation.quote && (() => {
                  const breakdown = continuation.quote.pricingBreakdown;
                  const showTariffComparison = breakdown?.basis === 'MARGINAL_CURRENT_TARIFF'
                    && Number.isFinite(breakdown.currentTariffPrice)
                    && Number.isFinite(breakdown.mergedTariffPrice);
                  return (
                    <div className="mx-4 mt-3 rounded-2xl border border-amber-200 bg-amber-50/60 px-4 py-3 sm:mx-6">
                      {showTariffComparison && (
                        <div className="mb-3 grid grid-cols-2 gap-3 border-b border-amber-200/80 pb-3 text-sm">
                          <div>
                            <span className="block text-xs font-semibold text-gray-500">{t('booking.continuation.currentTariffPrice')}</span>
                            <strong className="mt-0.5 block tabular-nums text-gray-900">{formatMoney(breakdown.currentTariffPrice)}</strong>
                          </div>
                          <div className="text-right">
                            <span className="block text-xs font-semibold text-gray-500">{t('booking.continuation.mergedTariffPrice')}</span>
                            <strong className="mt-0.5 block tabular-nums text-gray-900">{formatMoney(breakdown.mergedTariffPrice)}</strong>
                          </div>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                        <span className="inline-flex items-center gap-2 text-sm font-semibold text-gray-600">
                          <span className="grid size-8 place-items-center rounded-xl bg-amber-100 text-amber-800"><Wallet size={17} aria-hidden="true" /></span>
                          {t(continuation.quote.refundAmount > 0 ? 'booking.continuation.refund' : 'booking.continuation.fee')}
                        </span>
                        <strong className="text-lg font-black tabular-nums text-gray-950">{formatMoney(continuation.quote.refundAmount || continuation.quote.extraAmount)}</strong>
                      </div>
                      {breakdown && (
                        <p className="mt-2 text-xs leading-relaxed text-gray-500">
                          {t(breakdown.basis === 'MEMBERSHIP_COVERAGE'
                            ? 'booking.continuation.membershipPricingExplanation'
                            : 'booking.continuation.pricingExplanation')}
                          {breakdown.dynamicMultiplier !== 1 ? ` ×${breakdown.dynamicMultiplier}` : ''}
                        </p>
                      )}
                    </div>
                  );
                })()}
                {(continuation.error || continuation.quote?.hasEnoughBalance === false) && (
                  <p role="status" className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900 sm:mx-6">
                    <AlertCircle size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
                    {continuation.error || t('booking.continuation.insufficientBalance')}
                  </p>
                )}
                <div className="mt-5 grid gap-2 border-t border-gray-100 bg-gray-50/70 p-4 sm:grid-cols-2 sm:gap-3 sm:px-6">
                  <button type="button" disabled={submitting} onClick={() => setSeparateBookingChosen(true)} className="min-h-11 rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm font-bold text-gray-800 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gray-900 disabled:opacity-50">
                    {t('booking.continuation.keepSeparate')}
                  </button>
                  <button type="button" disabled={submitting || !continuation.quote?.hasEnoughBalance} onClick={confirmContinuation} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-gold px-3 py-2.5 text-sm font-black text-gray-950 enabled:hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gray-900 disabled:opacity-50">
                    {submitting && <Loader2 size={16} aria-hidden="true" className="animate-spin" />}
                    {t('booking.continuation.confirm')}
                  </button>
                </div>
              </>
            ) : adjacentBookingNotice && (
              <>
                <p className="mt-3 px-4 text-sm leading-relaxed text-gray-600 sm:px-6">
                  {language === 'vi'
                    ? `Xe đã có booking ô ${adjacentBookingNotice.existingSlot} từ ${formatDateTime(adjacentBookingNotice.existingStart, locale)} đến ${formatDateTime(adjacentBookingNotice.existingEnd, locale)}. Bạn đang chọn giữ hai booking riêng.`
                    : `This vehicle already has space ${adjacentBookingNotice.existingSlot} from ${formatDateTime(adjacentBookingNotice.existingStart, locale)} to ${formatDateTime(adjacentBookingNotice.existingEnd, locale)}. You are keeping the bookings separate.`}
                </p>
                <div className="mx-4 mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:mx-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-black">{language === 'vi' ? 'Chọn ô cho booking riêng' : 'Choose a space for the separate booking'}</div>
                      <p className="mt-1 font-medium">
                        {language === 'vi'
                          ? `Ô đang chọn: ${selectedSlot?.slotCode || '—'}`
                          : `Selected space: ${selectedSlot?.slotCode || '—'}`}
                      </p>
                    </div>
                    {adjacentBookingNotice.isSameSlotAvailable && !selectedAdjacentSameSlot && (
                      <button type="button" onClick={() => {
                        setCurrentFloorId(adjacentBookingNotice.existingFloorId);
                        setSelectedSlotKey(`${adjacentBookingNotice.existingFloorId}:${adjacentBookingNotice.existingSlot}`);
                        setAdjacentMoveAcknowledged(false);
                      }} className="rounded-xl bg-amber-500 px-3 py-2 font-black text-white hover:bg-amber-600">
                        {language === 'vi' ? `Dùng tiếp ô ${adjacentBookingNotice.existingSlot}` : `Keep space ${adjacentBookingNotice.existingSlot}`}
                      </button>
                    )}
                  </div>
                  {!adjacentBookingNotice.isSameSlotAvailable && (
                    <p className="mt-3 font-bold text-rose-700">
                      {language === 'vi'
                        ? `Ô ${adjacentBookingNotice.existingSlot} không còn trống. Bạn phải chọn ô khác và di chuyển xe đúng giờ.`
                        : `Space ${adjacentBookingNotice.existingSlot} is unavailable. Choose another space and move the vehicle on time.`}
                    </p>
                  )}
                  {selectedAdjacentDifferentSlot && (
                    <label className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-white/70 p-3 font-bold">
                      <input type="checkbox" className="mt-0.5" checked={adjacentMoveAcknowledged} onChange={(event) => setAdjacentMoveAcknowledged(event.target.checked)} />
                      <span>{language === 'vi' ? 'Tôi xác nhận sẽ di chuyển xe đúng giờ khi hai booking dùng ô khác nhau.' : 'I confirm that I will move the vehicle on time when the bookings use different spaces.'}</span>
                    </label>
                  )}
                </div>
                <div className="mt-5 grid gap-2 border-t border-gray-100 bg-gray-50/70 p-4 sm:grid-cols-2 sm:gap-3 sm:px-6">
                  <button type="button" disabled={submitting} onClick={() => {
                    if (continuation) setSeparateBookingChosen(false);
                    else {
                      setAdjacentBookingNotice(null);
                      setAdjacentMoveAcknowledged(false);
                      setSeparateBookingChosen(false);
                    }
                  }} className="min-h-11 rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm font-bold text-gray-800 hover:bg-gray-100 disabled:opacity-50">
                    {continuation
                      ? (language === 'vi' ? 'Quay lại gộp booking' : 'Back to booking merge')
                      : t('booking.cancel')}
                  </button>
                  <button type="button" disabled={submitting || !separateBookingReady} onClick={() => void handleAddOrUpdateCartItem({ keepSeparate: true })} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-gold px-3 py-2.5 text-sm font-black text-gray-950 enabled:hover:brightness-95 disabled:opacity-50">
                    {submitting && <Loader2 size={16} aria-hidden="true" className="animate-spin" />}
                    {language === 'vi' ? 'Tiếp tục đặt riêng' : 'Continue separate booking'}
                  </button>
                </div>
              </>
            )}
          </DialogPanel>
        </Dialog>
      )}

      {showCheckoutConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/65 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[28px] border border-gray-100 bg-white p-6 shadow-2xl">
            <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-gold/10 text-gold">
              <Wallet size={22} />
            </div>
            <h2 className="text-2xl font-black text-gray-900">{t('booking.confirmPayment')}</h2>
            <p className="mt-2 text-sm font-medium text-gray-500">
              {t('booking.reviewTotal', { count: cartItems.length })}
            </p>
            <div className="my-5 rounded-2xl border border-gray-100 bg-gray-50 p-4">
              {cartHasVoucher && cartBaseGrandTotal > cartGrandTotal && (
                <div className="mb-1 flex items-center justify-between text-sm text-gray-400">
                  <span>{t('booking.baseTotal')}</span><span className="font-bold line-through">{formatMoney(cartBaseGrandTotal)}</span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="font-bold text-gray-600">{t('booking.finalCharge')}</span>
                <span className="text-2xl font-black text-gold">{formatMoney(cartGrandTotal)}</span>
              </div>
            </div>
            <div className="flex gap-3">
              <button type="button" onClick={() => setShowCheckoutConfirm(false)} className="flex-1 rounded-xl border border-gray-200 px-4 py-3 font-black text-gray-700 hover:bg-gray-50">{t('booking.cancel')}</button>
              <button type="button" onClick={() => { setShowCheckoutConfirm(false); executeCheckoutCart(); }} className="flex-1 rounded-xl bg-gray-900 px-4 py-3 font-black text-white hover:bg-black">{t('booking.confirmPay')}</button>
            </div>
          </div>
        </div>
      )}

      {/* SUCCESS MODAL */}
      {showSuccessModal && bookingInfo && (
        <BookingSuccessModal
          key={bookingInfo.transaction?._id || bookingInfo.bookings?.[0]?.bookingId || bookingInfo._id || 'confirmed'}
          bookingInfo={bookingInfo}
          countdown={successRedirectCountdown}
          telegramBookingId={telegramBookingId}
          onReceipt={setTelegramBookingId}
        />
      )}

      {telegramBookingId && <TelegramReceiptModal key={telegramBookingId} open onClose={() => setTelegramBookingId(null)} bookingId={telegramBookingId} />}

      {/* TOP UP MODAL */}
      {showTopUpModal && topUpData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/60 backdrop-blur-md">
          <div className="bg-white border border-gray-100 rounded-3xl p-8 max-w-sm w-full flex flex-col items-center text-center shadow-2xl">
            <div className="w-16 h-16 rounded-full bg-rose-50 flex items-center justify-center text-rose-500 mb-4 shadow-sm">
              <AlertCircle size={32} />
            </div>
            <h2 className="text-2xl font-black text-gray-900 mb-1">{t('booking.insufficientBalance')}</h2>
            <p className="text-gray-500 font-medium text-sm mb-6">
              {t('booking.topUpRequired', { amount: formatMoney(topUpData.amount) })}
            </p>

            {!paymentTime?.expired && <div className="bg-gray-50 border border-gray-100 p-4 rounded-2xl mb-4 shadow-inner">
              {topUpData.qrCode ? (
                <QRCodeSVG value={topUpData.qrCode} size={200} />
              ) : (
                <div className="w-[200px] h-[200px] flex items-center justify-center text-gray-400 font-medium text-sm">
                  {t('booking.noQr')}
                </div>
              )}
            </div>}

            {!paymentTime?.expired && <p className="text-xs text-gray-500 font-medium mb-6">
              {t('booking.scanToPay')}<br />
              Alternatively, <a href={topUpData.checkoutUrl} target="_blank" rel="noreferrer" className="text-blue-500 font-bold hover:underline">{t('booking.checkoutLink')}</a>.
            </p>}
            <p className="mb-4 text-sm font-semibold tabular-nums">
              {paymentTime ? (paymentTime.expired
                ? (language === 'vi' ? 'QR đã hết hạn. Đang kiểm tra giao dịch…' : 'QR expired. Checking payment…')
                : (language === 'vi' ? 'Thời gian thanh toán còn ' : 'Time to pay: ') + paymentTime.label)
                : (language === 'vi' ? 'Chưa có thông tin hạn thanh toán.' : 'Payment deadline is unavailable.')}
            </p>

            <div className="flex items-center justify-center gap-2 mb-6 text-sm text-gold font-black">
              <Loader2 size={16} className="animate-spin" />
              {topUpSuccess ? t('booking.paymentReceived') : t('booking.waitingPayment')}
            </div>

            <div className="flex gap-3 w-full">
              <button
                disabled={topUpSuccess || topUpLoading}
                onClick={cancelPendingBookingTopUp}
                className="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold py-3.5 rounded-2xl transition disabled:opacity-50 active:scale-[0.98]"
              >
                {topUpLoading ? t('booking.cancelling') : t('booking.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}




      <PolicyAcceptancePrompt
        open={showGlobalPolicyModal}
        missingPolicies={missingPolicies}
        onClose={() => setShowGlobalPolicyModal(false)}
        onAccepted={() => {
          setShowGlobalPolicyModal(false);
          if (pendingPolicyAction) {
            pendingPolicyAction();
          }
        }}
      />
    </div>
  );
}
