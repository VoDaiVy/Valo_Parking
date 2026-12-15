import { Dialog, DialogPanel, DialogTitle, Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import { ChevronDown, Clock, Loader2, QrCode } from 'lucide-react';
import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useLanguage } from '../../i18n/hooks/useLanguage';
import { extendBooking, quoteManualBookingContinuation } from '../../services/bookingService';
import { createTopUpUrl, getTopUpStatus } from '../../services/walletService';
import { BOOKING_CLOCK_OPTIONS } from '../../utils/bookingTimePolicy';

const MIN_WALLET_TOP_UP = 10000;
const MIN_EXTENSION_MINUTES = 30;
const MAX_TOTAL_HOURS = 24;

function localEndInput(value, minutes) {
  const date = new Date(new Date(value).getTime() + minutes * 60000);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function extensionError(response, t) {
  const code = response?.data?.code;
  if (code === 'BOOKING_CONTINUATION_ENDED') return t('booking.continuation.ended');
  if (code === 'BOOKING_CONTINUATION_CHECK_IN_EXPIRED') return t('booking.continuation.checkInExpired');
  if (code === 'BOOKING_MODIFICATION_PRICE_CHANGED') return t('myBookings.extension.priceChanged');
  if (code === 'BOOKING_EXTENSION_PRICE_CHANGED') return t('myBookings.extension.priceChanged');
  if (code === 'INSUFFICIENT_WALLET_BALANCE') return t('booking.continuation.insufficientBalance');
  if (['BOOKING_EXTENSION_TOO_SHORT', 'BOOKING_EXTENSION_STEP_INVALID', 'BOOKING_EXTENSION_TOO_LONG'].includes(code)) {
    return t('myBookings.extension.invalidEnd');
  }
  if (code === 'BOOKING_MODIFICATION_LIMIT') return t('myBookings.extension.limitReached');
  if (code === 'BOOKING_SLOT_CONFLICT' || code === 'BOOKING_SLOT_HELD') return t('myBookings.extension.slotConflict');
  if (code === 'BOOKING_CONTINUATION_SLOT_UNAVAILABLE') return t('myBookings.extension.slotUnavailable');
  if (code === 'BOOKING_CONTINUATION_CHANGED') return t('myBookings.extension.changed');
  return response?.data?.message || t('myBookings.extension.quoteUnavailable');
}

export default function ExtendParkingDialog({ bookingId, slotLabel, start, end, initialMinutes, onClose, onExtended }) {
  const { t, language } = useLanguage();
  const money = (amount) => `${Number(amount).toLocaleString(language === 'vi' ? 'vi-VN' : 'en-GB')} VND`;
  const [endInput, setEndInput] = useState(() => localEndInput(end, initialMinutes));
  const [quoteResult, setQuoteResult] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [payment, setPayment] = useState(null);
  const [paymentNotice, setPaymentNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const endMs = Date.parse(endInput);
  const maxEndMs = Date.parse(start) + MAX_TOTAL_HOURS * 3600000;
  const validEnd = endMs >= Date.parse(end) + MIN_EXTENSION_MINUTES * 60000 && endMs <= maxEndMs;
  const quoteKey = `${endInput}|${refresh}`;
  const current = quoteResult?.key === quoteKey ? quoteResult : null;
  const quote = current?.response?.ok ? current.response.data?.data : null;
  const loading = validEnd && !current;
  const shortfall = quote ? Math.max(0, quote.extraAmount - quote.walletBalance) : 0;
  const topUpAmount = Math.max(MIN_WALLET_TOP_UP, Math.ceil(shortfall));
  const orderCode = payment?.orderCode;
  const [selectedDate, selectedTime] = endInput.split('T');
  const [earliestDate, earliestTime] = localEndInput(end, MIN_EXTENSION_MINUTES).split('T');
  const [latestDate] = localEndInput(start, MAX_TOTAL_HOURS * 60).split('T');
  const controlsDisabled = busy || Boolean(payment);
  const timeOptions = BOOKING_CLOCK_OPTIONS.includes(selectedTime)
    ? BOOKING_CLOCK_OPTIONS : [...BOOKING_CLOCK_OPTIONS, selectedTime].sort();

  useEffect(() => {
    if (!validEnd) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const result = await quoteManualBookingContinuation(bookingId, {
          newStart: new Date(start).toISOString(),
          newEnd: new Date(endMs).toISOString(),
          expectedPreviousEnd: new Date(end).toISOString(),
        });
        if (!cancelled) setQuoteResult({ ...result, key: quoteKey });
      } catch {
        if (!cancelled) setQuoteResult({ key: quoteKey });
      }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [bookingId, end, endMs, quoteKey, start, validEnd]);

  useEffect(() => {
    if (!orderCode) return undefined;
    let cancelled = false;
    let timer;
    const poll = async () => {
      try {
        const result = await getTopUpStatus(orderCode);
        if (cancelled) return;
        const { status, payosStatus } = result.data?.data || {};
        if (result.ok && (status === 'COMPLETED' || status === 'CANCELLED' || payosStatus === 'EXPIRED')) {
          setPayment(null);
          setPaymentNotice(status === 'COMPLETED' ? 'topUpComplete' : 'topUpClosed');
          setRefresh((value) => value + 1);
          return;
        }
      } catch {
        // Keep the existing QR and retry checking the same order.
      }
      if (!cancelled) timer = window.setTimeout(poll, 3000);
    };
    timer = window.setTimeout(poll, 1500);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [orderCode]);

  const changeEnd = (value) => {
    setActionError('');
    setPaymentNotice('');
    setEndInput(value);
  };

  const changeEndDate = (date) => {
    if (!date || date < earliestDate) return;
    changeEnd(`${date}T${date === earliestDate && selectedTime < earliestTime ? earliestTime : selectedTime}`);
  };

  const startTopUp = async () => {
    if (!quote || quote.hasEnoughBalance || busy || payment) return;
    setBusy(true);
    setActionError('');
    setPaymentNotice('');
    try {
      const result = await createTopUpUrl(topUpAmount);
      const data = result.data?.data;
      if (!result.ok || !data?.orderCode || (!data.qrCode && !data.checkoutUrl)) {
        setActionError(result.data?.message || t('myBookings.extension.topUpUnavailable'));
        return;
      }
      setPayment({ ...data, amount: topUpAmount });
    } catch {
      setActionError(t('myBookings.extension.topUpUnavailable'));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!quote?.hasEnoughBalance || busy || payment) return;
    setBusy(true);
    setActionError('');
    try {
      const result = await extendBooking(bookingId, {
        ...current.payload,
        expectedExtraAmount: quote.extraAmount,
      });
      if (!result.ok) {
        setActionError(extensionError(result, t));
        setRefresh((value) => value + 1);
        return;
      }
      onExtended(result.data?.data);
    } catch {
      setActionError(t('myBookings.networkErrorWhileUpdatingBooking'));
      setRefresh((value) => value + 1);
    } finally {
      setBusy(false);
    }
  };

  const error = actionError || (!validEnd ? t('myBookings.extension.invalidEnd')
    : current && !quote ? extensionError(current.response, t) : '');

  return (
    <Dialog open onClose={() => { if (!busy) onClose(); }} className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm">
      <div className="grid h-full place-items-center p-4">
        <DialogPanel className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-3xl border border-white/10 bg-[#121212] p-5 text-white shadow-2xl sm:p-6">
          <header className="mb-5 flex items-start justify-between gap-4">
            <div>
              <DialogTitle className="text-xl font-black">{t('customer.extendParking')}</DialogTitle>
              <p className="mt-1 text-sm text-white/55">{slotLabel}</p>
            </div>
            <button type="button" disabled={busy} onClick={onClose} className="rounded-xl border border-white/10 px-3 py-2 text-xs font-bold text-white/70 hover:bg-white/10 disabled:opacity-50">
              {t('common.close')}
            </button>
          </header>

          <fieldset>
            <legend className="mb-2 text-xs font-bold uppercase tracking-wider text-white/60">{t('myBookings.newEndTime')}</legend>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-stretch gap-2">
              <input type="date" aria-label={t('myBookings.extension.endDate')} value={selectedDate} min={earliestDate} max={latestDate}
                disabled={controlsDisabled} onChange={(event) => changeEndDate(event.target.value)}
                className="min-w-0 rounded-2xl border border-white/15 bg-white/5 px-3 py-3 text-sm font-bold text-white outline-none [color-scheme:dark] focus:border-yellow-400 disabled:opacity-50 sm:px-4" />
              <Listbox value={selectedTime} onChange={(time) => changeEnd(`${selectedDate}T${time}`)} disabled={controlsDisabled}>
                <ListboxButton aria-label={`${t('booking.selectTime')}: ${selectedTime}`}
                  className="flex min-h-11 min-w-28 items-center justify-between gap-2 rounded-2xl border border-white/15 bg-white/5 px-3 py-2 text-sm font-bold text-white outline-none focus:border-yellow-400 disabled:opacity-50">
                  <Clock size={15} className="shrink-0 text-white/55" aria-hidden="true" />
                  <span className="tabular-nums">{selectedTime}</span>
                  <ChevronDown size={15} className="shrink-0 text-white/55" aria-hidden="true" />
                </ListboxButton>
                <ListboxOptions modal={false} anchor="bottom end" className="scrollbar-hidden z-[60] max-h-44 w-[var(--button-width)] overflow-y-auto overscroll-contain rounded-xl border border-white/15 bg-[#1e1e1e] p-1 text-sm shadow-xl outline-none [--anchor-gap:0.375rem] [--anchor-max-height:11rem]">
                  {timeOptions.map((time) => (
                    <ListboxOption key={time} value={time} disabled={selectedDate === earliestDate && time < earliestTime}
                      className="flex min-h-8 cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 font-semibold tabular-nums text-white/85 data-[focus]:bg-white/10 data-[selected]:bg-gold/15 data-[selected]:text-gold data-[disabled]:cursor-not-allowed data-[disabled]:text-white/30">
                      {({ selected }) => <>{time}{selected && <span aria-hidden="true" className="size-1.5 rounded-full bg-gold" />}</>}
                    </ListboxOption>
                  ))}
                </ListboxOptions>
              </Listbox>
            </div>
          </fieldset>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {[30, 60].map((minutes) => (
              <button key={minutes} type="button" disabled={controlsDisabled}
                onClick={() => changeEnd(localEndInput(end, minutes))}
                className="flex items-center justify-center gap-1 rounded-xl border border-white/10 px-2 py-2 text-xs font-bold text-white/70 hover:bg-white/10 disabled:opacity-50">
                <Clock size={13} aria-hidden="true" />+{minutes >= 60 ? `${minutes / 60}h` : `${minutes}m`}
              </button>
            ))}
          </div>

          {(loading || quote) && (
            <div className="mt-4 min-h-[46px] rounded-xl border border-white/10 bg-white/5 p-3 text-sm">
              {loading ? <p role="status" className="text-white/65">{t('myBookings.extension.calculating')}</p> : (
                <dl className="space-y-2">
                  <div className="flex justify-between gap-3">
                    <dt>{t(quote.refundAmount > 0 ? 'booking.continuation.refund' : 'booking.continuation.fee')}</dt>
                    <dd className="shrink-0 font-black tabular-nums text-yellow-300">{money(quote.refundAmount || quote.extraAmount)}</dd>
                  </div>
                  {shortfall > 0 && (
                    <div className="flex justify-between gap-3 text-amber-200">
                      <dt>{t('myBookings.extension.shortfall')}</dt>
                      <dd className="shrink-0 font-bold tabular-nums">{money(shortfall)}</dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
          )}
          {payment && (
            <div className="mt-4 rounded-2xl border border-yellow-400/30 p-4 text-center text-sm">
              <p className="font-bold">{t('myBookings.extension.scanTopUp', { amount: money(payment.amount) })}</p>
              {payment.qrCode && (
                <div className="mx-auto my-3 w-fit rounded-xl bg-white p-3">
                  <QRCodeSVG title={t('myBookings.extension.topUpQr')} value={payment.qrCode} size={168} marginSize={4} />
                </div>
              )}
              {payment.checkoutUrl && <a className="mt-2 inline-block text-yellow-300 underline" href={payment.checkoutUrl} target="_blank" rel="noreferrer">{t('myBookings.extension.openPayment')}</a>}
              <p role="status" className="mt-2 text-white/65">{t('myBookings.extension.awaitingPayment')}</p>
            </div>
          )}
          {paymentNotice && <p role="status" className="mt-3 text-sm text-yellow-200">{t(`myBookings.extension.${paymentNotice}`)}</p>}
          {error && <p role="alert" className="mt-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}

          <footer className="mt-5 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={onClose} className="min-h-11 flex-1 rounded-xl border border-white/15 px-3 font-bold text-white/75 hover:bg-white/10 disabled:opacity-50">
              {t(payment ? 'common.close' : 'common.cancel')}
            </button>
            <button type="button" disabled={busy || loading || !quote || Boolean(payment)}
              onClick={quote?.hasEnoughBalance ? confirm : startTopUp}
              className="flex min-h-11 flex-[2] items-center justify-center gap-2 rounded-xl bg-yellow-400 px-3 py-2 text-sm font-black text-black enabled:hover:bg-yellow-300 disabled:opacity-50">
              {busy ? <Loader2 size={16} aria-hidden="true" className="animate-spin" /> : quote && !quote.hasEnoughBalance ? <QrCode size={16} aria-hidden="true" /> : null}
              {quote && !quote.hasEnoughBalance ? t('myBookings.extension.topUpQr') : t('booking.continuation.confirm')}
            </button>
          </footer>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
