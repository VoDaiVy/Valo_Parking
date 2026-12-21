import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, ArrowRight, BellRing, CheckCircle2, Loader2, Mail, Send, ShieldAlert, Smartphone, UserRound } from 'lucide-react';
import { getViolationRecipient, notifyViolationUser } from '../../../services/aiSurveillanceService';
import { formatLicensePlateDisplay } from '../../../utils/licensePlate';
import { violationRequest } from '../../../services/violationIncidentService';

const copy = {
  vi: {
    eyebrow: 'VALO PARKING · XỬ LÝ VI PHẠM', title: 'Thông báo đến chủ xe',
    subtitle: 'Kiểm tra thông tin và yêu cầu chủ xe di chuyển về đúng vị trí.',
    driver: 'THÔNG TIN CHỦ XE', name: 'Họ và tên', phone: 'Số điện thoại', email: 'Email',
    unknown: 'Chưa có thông tin', plate: 'BIỂN SỐ XE', assigned: 'Ô được cấp', actual: 'Đang đỗ tại',
    preview: 'NỘI DUNG THÔNG BÁO', channels: 'KÊNH GỬI', app: 'Ứng dụng', telegram: 'Telegram',
    ready: 'Sẵn sàng', skipped: 'Không gửi', sent: 'Đã gửi', pending: 'Đang xử lý',
    failed: 'Gửi thất bại', uncertain: 'Chưa xác nhận', stored: 'Đã lưu trên app',
    cancel: 'Hủy', send: 'Gửi thông báo', sending: 'Đang gửi…',
    note: 'Vi phạm vẫn mở để theo dõi đến khi xe được di chuyển đúng vị trí.',
    loadError: 'Không thể tải thông tin chủ xe. Đóng và mở lại để thử lại.',
    sendError: 'Chưa xác nhận được kết quả gửi. Bấm lại để kiểm tra cùng yêu cầu, tránh gửi trùng.',
    success: 'Đã thông báo · Chờ khắc phục', partial: 'Kết quả gửi theo từng kênh',
    loading: 'Đang tìm thông tin chủ xe…', noRecipient: 'Chưa xác định được chủ xe. Không thể gửi thông báo.',
    noLink: 'Chưa liên kết hoặc không cho phép nhận', noEmail: 'Chưa có email',
    recorded: 'Thông báo đã được ghi nhận. Không gửi lại các kênh đã thành công.',
    refreshError: 'Đã có kết quả gửi nhưng chưa làm mới được lịch sử. Đóng modal và nhấn Refresh để kiểm tra.',
    walkIn: 'Khách vãng lai', unidentified: 'Chưa xác định chủ xe', checkIn: 'Giờ vào bãi',
    guestHint: 'Khách chưa có tài khoản hoặc email trong phiên gửi xe. Staff có thể liên hệ qua số điện thoại bên trên hoặc thông báo theo biển số tại bãi.',
    selectAll: 'Chọn tất cả kênh khả dụng', chooseChannels: 'Chọn ít nhất một kênh để gửi.',
    notSelected: 'Chưa chọn',
  },
  en: {
    eyebrow: 'VALO PARKING · VIOLATION RESPONSE', title: 'Notify the vehicle owner',
    subtitle: 'Review the details and ask the driver to move to the correct space.',
    driver: 'VEHICLE OWNER', name: 'Full name', phone: 'Phone number', email: 'Email',
    unknown: 'Not available', plate: 'LICENSE PLATE', assigned: 'Assigned space', actual: 'Parked at',
    preview: 'MESSAGE PREVIEW', channels: 'DELIVERY CHANNELS', app: 'In-app', telegram: 'Telegram',
    ready: 'Ready', skipped: 'Not sent', sent: 'Sent', pending: 'Processing',
    failed: 'Failed', uncertain: 'Unconfirmed', stored: 'Saved in app',
    cancel: 'Cancel', send: 'Send notification', sending: 'Sending…',
    note: 'The violation stays open until the vehicle moves to a valid space.',
    loadError: 'Could not load the vehicle owner. Close and reopen to try again.',
    sendError: 'Delivery could not be confirmed. Press again to check the same request without duplicates.',
    success: 'Owner notified · Awaiting correction', partial: 'Delivery results by channel',
    loading: 'Finding the vehicle owner…', noRecipient: 'The vehicle owner could not be verified. Sending is unavailable.',
    noLink: 'Not linked or notifications disabled', noEmail: 'No email address',
    recorded: 'This request has been recorded. Successful channels will not be sent again.',
    refreshError: 'Delivery results are available, but history could not refresh. Close this dialog and press Refresh.',
    walkIn: 'Walk-in guest', unidentified: 'Unidentified driver', checkIn: 'Checked in',
    guestHint: 'This guest has no account or email on their parking session. Contact the session phone number above or make an announcement using the license plate.',
    selectAll: 'Select all available channels', chooseChannels: 'Select at least one channel to send.',
    notSelected: 'Not selected',
  },
};

const channelIcons = { app: Smartphone, email: Mail, telegram: Send };
const completeStatuses = new Set(['sent', 'stored', 'queued', 'uncertain', 'skipped']);

export default function ViolationNotifyModal({ logId, incidentId, prepareIncident = false, initialChannels, onClose, onNotified }) {
  const { i18n } = useTranslation();
  const language = (i18n.resolvedLanguage || i18n.language || 'en').startsWith('vi') ? 'vi' : 'en';
  const text = copy[language];
  const titleId = useId();
  const descriptionId = useId();
  const messageId = useId();
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const keyRef = useRef(null);
  const sendingRef = useRef(false);
  const mountedRef = useRef(true);
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [delivery, setDelivery] = useState(null);
  const [reminderOnly, setReminderOnly] = useState(false);
  const [message, setMessage] = useState('');
  const [messageLocked, setMessageLocked] = useState(false);
  const [selectedChannels, setSelectedChannels] = useState([]);
  const [contactMethod, setContactMethod] = useState('');
  const [contactNote, setContactNote] = useState('');
  const [contactConfirmed, setContactConfirmed] = useState(false);
  const [contactResult, setContactResult] = useState(null);

  useEffect(() => {
    mountedRef.current = true;
    setContactMethod('');
    setContactNote('');
    setContactConfirmed(false);
    setContactResult(null);
    const controller = new AbortController();
    keyRef.current = globalThis.crypto?.randomUUID?.()
      || `violation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    getViolationRecipient(logId, { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return;
        if (!response.success) throw new Error(response.message);
        setDetails(response.data);
        setMessage(response.data.delivery?.message || response.data.content || '');
        setMessageLocked(Boolean(response.data.delivery));
        setSelectedChannels(response.data.delivery?.selectedChannels
          || (initialChannels || ['app', 'email', 'telegram']).filter(name => response.data.channels?.[name]?.available));
        setDelivery(response.data.delivery || null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err.message || copy[language].loadError);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { mountedRef.current = false; controller.abort(); };
    // Language changes update the copy without refetching or replacing the request key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logId, initialChannels]);

  useEffect(() => {
    const previousFocus = document.activeElement;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Hide the rest of the page while this nested modal owns focus.
    const portalRoot = dialogRef.current?.parentElement;
    const siblings = Array.from(document.body.children).filter((node) => node !== portalRoot && node.tagName !== 'SCRIPT');
    const previousInert = siblings.map((node) => [node, node.inert]);
    siblings.forEach((node) => { node.inert = true; });
    cancelRef.current?.focus();
    const handleKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!sendingRef.current) onClose();
      }
      if (event.key !== 'Tab') return;
      const controls = dialogRef.current?.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href], [tabindex="0"]');
      if (!controls?.length) { event.preventDefault(); dialogRef.current?.focus(); return; }
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('keydown', handleKey, true);
      document.body.style.overflow = originalOverflow;
      previousInert.forEach(([node, inert]) => { node.inert = inert; });
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [onClose]);

  const recipient = details?.recipient;
  const directContact = Boolean(details && (!recipient?.id || !Object.values(details.channels || {}).some(channel => channel.available)));
  const directText = language === 'vi' ? {
    title: 'Thông báo trực tiếp cho khách', hint: 'Gọi điện, gặp trực tiếp hoặc phát loa theo biển số. Sau khi thực hiện, ghi nhận bên dưới để bắt đầu thời gian chờ dời xe. Thao tác này không tự gọi điện hoặc phát loa.',
    phone: 'Gọi điện', inPerson: 'Gặp trực tiếp', pa: 'Phát loa tại bãi', note: 'Nội dung / kết quả liên hệ',
    placeholder: 'Ví dụ: Đã gọi số điện thoại trên vé, khách xác nhận sẽ dời xe về ô được cấp.',
    confirm: 'Tôi xác nhận đã thông báo yêu cầu dời xe qua cách đã chọn.',
    submit: 'Ghi nhận đã thông báo', success: 'Đã ghi nhận thông báo trực tiếp',
    required: 'Chọn cách thông báo, nhập ít nhất 5 ký tự và xác nhận đã thực hiện.',
  } : {
    title: 'Notify the guest directly', hint: 'Call the driver, speak in person or make a parking announcement using the plate. Record it after notifying the driver to start the correction window. This does not place a call or play an announcement.',
    phone: 'Phone call', inPerson: 'In person', pa: 'PA announcement', note: 'Contact details / outcome',
    placeholder: 'For example: Called the number on the entry ticket; the driver agreed to move to the assigned space.',
    confirm: 'I confirm I have requested the driver to move using the selected method.',
    submit: 'Record notification', success: 'Direct notification recorded',
    required: 'Choose a method, enter at least 5 characters and confirm you have notified the driver.',
  };
  const vehicle = details?.vehicle;
  const channelResults = delivery?.channels;
  const finished = channelResults && Object.values(channelResults).every((channel) => completeStatuses.has(channel.status));
  const hasSent = channelResults && Object.values(channelResults).some((channel) => ['sent', 'stored'].includes(channel.status));
  const hasIncomplete = channelResults && Object.values(channelResults).some((channel) => ['failed', 'uncertain', 'pending', 'processing'].includes(channel.status));
  const fullyNotified = hasSent && !hasIncomplete;

  const handleRecordContact = async () => {
    if (sendingRef.current || contactResult || !contactMethod || contactNote.trim().length < 5 || !contactConfirmed) return;
    sendingRef.current = true;
    setSending(true);
    setError('');
    try {
      const targetId = incidentId || (await violationRequest('/from-log', { logId }))._id;
      const result = await violationRequest(`/${encodeURIComponent(targetId)}/contact`, {
        note: `[${contactMethod}] ${contactNote.trim()}`,
      });
      if (!result.warnedAt) throw new Error(text.sendError);
      if (!mountedRef.current) return;
      setContactResult(result);
      setReminderOnly(result.warningOnly === true);
      try { await onNotified?.(result); }
      catch { if (mountedRef.current) setError(text.refreshError); }
    } catch (err) {
      if (mountedRef.current) setError(err.message || text.sendError);
    } finally {
      sendingRef.current = false;
      if (mountedRef.current) setSending(false);
    }
  };

  const handleSend = async () => {
    if (sendingRef.current || !recipient?.id || finished || !selectedChannels.length || !message.trim() || message.trim().length > 1500) return;
    sendingRef.current = true;
    dialogRef.current?.focus();
    setSending(true);
    setMessageLocked(true);
    setError('');
    const requestKey = keyRef.current;
    try {
      const payload = { idempotencyKey: requestKey, message: message.trim(), channels: selectedChannels };
      const targetId = incidentId || (prepareIncident ? (await violationRequest('/from-log', { logId }))._id : null);
      const incidentResult = targetId ? await violationRequest(`/${encodeURIComponent(targetId)}/notify`, payload) : null;
      const response = targetId
        ? { success: true, data: incidentResult.delivery }
        : await notifyViolationUser(logId, payload);
      if (!response.success) throw new Error(response.message);
      if (!mountedRef.current || requestKey !== keyRef.current) return;
      setReminderOnly(incidentResult?.warningOnly === true);
      setDelivery(response.data);
      try { await onNotified?.(response.data); }
      catch { if (mountedRef.current) setError(text.refreshError); }
    } catch (err) {
      if (mountedRef.current && requestKey === keyRef.current) setError(err.message || text.sendError);
    } finally {
      if (requestKey === keyRef.current) {
        sendingRef.current = false;
        if (mountedRef.current) setSending(false);
      }
    }
  };

  const statusLabel = (channel, result) => {
    if (!result) return channel?.available ? text.ready : text.skipped;
    if (result.status === 'sent') return text.sent;
    if (result.status === 'stored') return text.stored;
    if (result.status === 'failed') return text.failed;
    if (result.status === 'uncertain') return text.uncertain;
    if (result.status === 'skipped') return text.skipped;
    return text.pending;
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      {/* Keep the same 1024px cap as history despite Staff's global dialog rule. */}
      <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId}
        aria-busy={loading || sending}
        style={{ maxWidth: 'min(1024px, calc(100vw - 32px))' }}
        className="flex h-[85vh] max-h-[calc(100dvh-32px)] w-full max-w-5xl min-w-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#10141d] font-sans text-slate-100 shadow-[0_32px_100px_rgba(0,0,0,0.65)]">
        <header className="shrink-0 border-b border-white/10 bg-[#141a26] px-5 py-4 sm:px-6">
          <div className="mb-2 flex items-center gap-2 text-[10px] font-bold tracking-[0.15em] text-slate-400">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />{text.eyebrow}
          </div>
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-amber-400/20 bg-amber-400/10 text-amber-400"><BellRing size={21} /></div>
            <div className="min-w-0"><h2 id={titleId} className="text-lg font-bold tracking-tight sm:text-xl">{text.title}</h2>
              <p id={descriptionId} className="mt-1 text-xs leading-5 text-slate-400 sm:text-sm">{text.subtitle}</p></div>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          {loading ? (
            <div role="status" className="space-y-5 py-3">
              <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 size={16} className="animate-spin motion-reduce:animate-none" />{text.loading}</p>
              {[0, 1, 2].map((item) => <div key={item} className="h-16 animate-pulse rounded-xl bg-white/5 motion-reduce:animate-none" />)}
            </div>
          ) : details ? (
            <div className="grid items-start gap-5 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] md:gap-x-6">
              <div className="min-w-0 space-y-5 md:border-r md:border-white/[0.07] md:pr-6">
              <div>
                <h3 className="mb-3 flex items-center gap-2 text-[10px] font-bold tracking-[0.12em] text-slate-400"><UserRound size={13} />{text.driver}</h3>
                <dl className="grid grid-cols-2 gap-x-5 gap-y-3 text-sm">
                  <div><dt className="text-xs text-slate-500">{text.name}</dt><dd className="mt-1 break-words font-semibold">{recipient?.name || (recipient?.kind === 'WALK_IN' ? text.walkIn : recipient?.kind === 'UNIDENTIFIED' ? text.unidentified : text.unknown)}</dd></div>
                  <div><dt className="text-xs text-slate-500">{text.phone}</dt><dd className="mt-1 font-medium tabular-nums">{recipient?.phone || text.unknown}</dd></div>
                  <div className="col-span-2"><dt className="text-xs text-slate-500">{text.email}</dt><dd className="mt-1 break-all text-slate-200">{recipient?.email || text.unknown}</dd></div>
                  {vehicle?.checkInTime && <div className="col-span-2"><dt className="text-xs text-slate-500">{text.checkIn}</dt><dd className="mt-1 text-slate-200">{new Date(vehicle.checkInTime).toLocaleString(language === 'vi' ? 'vi-VN' : 'en-GB', { timeZone: 'Asia/Ho_Chi_Minh' })}</dd></div>}
                </dl>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border-y border-white/[0.07] py-4">
                <div><p className="text-[10px] font-bold tracking-wider text-slate-500">{text.plate}</p>
                  <p className="mt-1 font-mono text-lg font-bold tracking-wide text-amber-300">{formatLicensePlateDisplay(vehicle?.plate || '') || '—'}</p>
                  {vehicle?.floorName && <p className="mt-1 text-xs text-slate-400">{vehicle.floorName}</p>}
                </div>
                <div className="flex items-center gap-4">
                  <div><p className="text-xs text-slate-500">{text.assigned}</p><p className="mt-1 font-mono text-lg font-bold text-emerald-400">{vehicle?.expectedSlot || '—'}</p></div>
                  <ArrowRight size={16} className="text-slate-600" />
                  <div><p className="text-xs text-slate-500">{text.actual}</p><p className="mt-1 font-mono text-lg font-bold text-red-400">{vehicle?.actualSlot || '—'}</p></div>
                </div>
              </div>

              </div>
              <div className="min-w-0 space-y-5">
              <div>
                <label htmlFor={messageId} className="mb-2 block text-[10px] font-bold tracking-[0.12em] text-slate-400">{text.preview}</label>
                <textarea id={messageId} value={message} onChange={(event) => setMessage(event.target.value)}
                  readOnly={messageLocked} maxLength={1500} rows={5}
                  className="block w-full resize-y rounded-xl border border-white/10 bg-[#0c1018] px-4 py-3 text-sm leading-6 text-slate-200 outline-none transition focus:border-amber-400/60 focus:ring-2 focus:ring-amber-400/15 read-only:resize-none read-only:text-slate-400" />
                <p className="mt-2 flex justify-between gap-3 text-[11px] leading-4 text-slate-400">
                  <span>{messageLocked ? 'Message is locked after sending to keep all channels consistent.' : 'Edit this message before sending. The same text will be used for every channel.'}</span>
                  <span className="shrink-0 tabular-nums">{message.length}/1500</span>
                </p>
              </div>

              {!directContact && <div><h3 className="mb-2.5 text-[10px] font-bold tracking-[0.12em] text-slate-400">{text.channels}</h3>
                <label className="mb-3 flex w-fit items-center gap-2 text-xs text-slate-300">
                  <input type="checkbox" className="h-4 w-4 accent-amber-400"
                    checked={['app', 'email', 'telegram'].some(name => details.channels?.[name]?.available)
                      && ['app', 'email', 'telegram'].filter(name => details.channels?.[name]?.available).every(name => selectedChannels.includes(name))}
                    disabled={messageLocked || !Object.values(details.channels || {}).some(channel => channel.available)}
                    onChange={(event) => setSelectedChannels(event.target.checked ? ['app', 'email', 'telegram'].filter(name => details.channels?.[name]?.available) : [])} />
                  {text.selectAll}
                </label>
                <div className="grid grid-cols-3 gap-2" aria-live="polite">
                  {['app', 'email', 'telegram'].map((key) => {
                    const Icon = channelIcons[key];
                    const channel = details.channels?.[key];
                    const result = channelResults?.[key];
                    const successful = ['sent', 'stored'].includes(result?.status);
                    const failed = ['failed', 'uncertain'].includes(result?.status);
                    const reason = result?.reason || (!channel?.available ? channel?.reason || (key === 'telegram' ? text.noLink : key === 'email' ? text.noEmail : '') : '');
                    const checked = selectedChannels.includes(key);
                    return <label key={key} className={`min-w-0 rounded-xl border px-3 py-3 transition ${checked && channel?.available ? 'border-amber-400/40 bg-amber-400/[0.06]' : 'border-white/[0.07] bg-white/[0.025]'} ${!channel?.available ? 'cursor-not-allowed opacity-60' : messageLocked ? '' : 'cursor-pointer hover:border-amber-400/60'}`}>
                      <span className="mb-2 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-200">
                        <input type="checkbox" aria-label={key === 'app' ? text.app : key === 'email' ? 'Email' : text.telegram}
                          checked={checked} disabled={messageLocked || !channel?.available} className="h-4 w-4 shrink-0 accent-amber-400"
                          onChange={(event) => setSelectedChannels(previous => event.target.checked ? [...previous, key] : previous.filter(name => name !== key))} />
                        <Icon size={14} className="shrink-0 text-slate-400" />{key === 'app' ? text.app : key === 'email' ? 'Email' : text.telegram}
                      </span>
                      <p className={`flex items-center gap-1 text-[11px] leading-4 ${successful ? 'text-emerald-400' : failed ? 'text-red-300' : channel?.available ? 'text-amber-300' : 'text-slate-500'}`}>
                        {successful && <CheckCircle2 size={12} className="shrink-0" />}{!result && channel?.available && !checked ? text.notSelected : statusLabel(channel, result)}
                      </p>
                      {reason && <p className="mt-1.5 break-words text-[11px] leading-4 text-slate-400">{reason}</p>}
                    </label>;
                  })}
                </div>
                {!selectedChannels.length && recipient?.id && <p className="mt-2 text-xs text-amber-300">{text.chooseChannels}</p>}
              </div>}
              </div>
              {!recipient?.id && recipient?.kind === 'WALK_IN' && <p role="status" className="rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-sm leading-6 text-amber-200 md:col-span-2">{text.guestHint}</p>}
              {directContact && <fieldset disabled={sending || Boolean(contactResult)} className="min-w-0 space-y-4 rounded-xl border border-amber-400/20 bg-amber-400/[0.04] p-4 md:col-span-2">
                <legend className="px-1 text-sm font-semibold text-amber-200">{directText.title}</legend>
                <p className="text-xs leading-5 text-slate-400">{directText.hint}</p>
                <div className="flex flex-wrap gap-2">
                  {[['PHONE_CALL', directText.phone], ['IN_PERSON', directText.inPerson], ['PA_ANNOUNCEMENT', directText.pa]].map(([value, label]) => <label key={value} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs ${contactMethod === value ? 'border-amber-400/50 bg-amber-400/10 text-amber-200' : 'border-white/10 text-slate-300'}`}>
                    <input type="radio" name={`${titleId}-contact-method`} value={value} checked={contactMethod === value} onChange={() => setContactMethod(value)} className="accent-amber-400" />{label}
                  </label>)}
                </div>
                {recipient?.phone && <a href={`tel:${recipient.phone.replace(/[^+0-9]/g, '')}`} className="inline-block text-sm font-semibold text-emerald-300">{directText.phone}: {recipient.phone}</a>}
                <label className="block text-xs text-slate-300">{directText.note}
                  <textarea value={contactNote} onChange={event => setContactNote(event.target.value)} maxLength={900} rows={3} placeholder={directText.placeholder}
                    className="mt-2 block w-full rounded-xl border border-white/10 bg-[#0c1018] px-3 py-2 text-sm text-slate-200 outline-none focus:border-amber-400/60" />
                </label>
                <label className="flex items-start gap-2 text-xs leading-5 text-slate-300"><input type="checkbox" checked={contactConfirmed} onChange={event => setContactConfirmed(event.target.checked)} className="mt-1 shrink-0 accent-amber-400" />{directText.confirm}</label>
                {!contactResult && <p className="text-xs text-slate-400">{directText.required}</p>}
              </fieldset>}
              {contactResult && <div role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] p-3 text-sm text-emerald-300 md:col-span-2">
                <p className="font-semibold">{directText.success}</p>
                <p className="mt-1 text-xs leading-5">{reminderOnly
                  ? (language === 'vi' ? 'Chỉ nhắc nhở: chưa có policy được xuất bản áp dụng. Chưa bắt đầu thời hạn hoặc tạo khoản thu.' : 'Reminder only: no published policy applies. No deadline or charge has been created.')
                  : (language === 'vi' ? 'Đã bắt đầu thời gian chờ dời xe. Hết hạn, staff cần kiểm tra lại trước khi lập biên bản.' : 'The correction window has started. Staff must recheck after the deadline before issuing a citation.')}</p>
              </div>}
              {delivery && <div role="status" className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm md:col-span-2 ${fullyNotified ? 'border-emerald-500/20 bg-emerald-500/[0.06] text-emerald-300' : 'border-amber-400/20 bg-amber-400/[0.06] text-amber-200'}`}>
                <CheckCircle2 size={16} className="mt-0.5 shrink-0" /><div><p className="font-semibold">{fullyNotified ? (reminderOnly ? (language === 'vi' ? 'Đã thông báo · Chỉ nhắc nhở' : 'Owner notified · Reminder only') : text.success) : text.partial}</p><p className="mt-1 text-xs leading-5 text-slate-400">{reminderOnly ? (language === 'vi' ? 'Chưa có chính sách được xuất bản áp dụng cho cảnh báo này. Không có hạn khắc phục hoặc khoản thu.' : 'No published policy applies to this warning. There is no correction deadline or charge.') : text.recorded}</p></div>
              </div>}
            </div>
          ) : null}
          {error && <div role="alert" className="mt-3 flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-400/[0.06] p-3 text-sm leading-5 text-red-200"><AlertCircle size={16} className="mt-0.5 shrink-0" />{error}</div>}
        </div>

        <footer className="shrink-0 border-t border-white/[0.07] bg-[#141a26] px-5 py-4 sm:px-6 md:flex md:items-center md:justify-between md:gap-6">
          <p className="mb-3 flex items-start gap-2 text-xs leading-5 text-slate-400 md:mb-0 md:max-w-md"><ShieldAlert size={14} className="mt-0.5 shrink-0" />{text.note}</p>
          <div className="flex shrink-0 items-center gap-3 md:w-[320px]">
            <button ref={cancelRef} type="button" onClick={onClose} disabled={sending}
              className="min-h-11 rounded-xl border border-white/10 px-5 text-sm font-semibold text-slate-300 transition hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 disabled:cursor-wait disabled:opacity-50">{text.cancel}</button>
            <button type="button" onClick={directContact ? handleRecordContact : handleSend} disabled={loading || sending || (directContact ? Boolean(contactResult) || !contactMethod || contactNote.trim().length < 5 || !contactConfirmed : !recipient?.id || Boolean(finished) || !selectedChannels.length || !message.trim() || message.trim().length > 1500)}
              className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 text-sm font-bold text-[#15120a] transition hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 focus-visible:ring-offset-2 focus-visible:ring-offset-[#10151e] disabled:cursor-not-allowed disabled:opacity-40">
              {sending ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" /> : <Send size={16} />}{sending ? text.sending : directContact ? directText.submit : text.send}
            </button>
          </div>
        </footer>
      </section>
    </div>, document.body,
  );
}
