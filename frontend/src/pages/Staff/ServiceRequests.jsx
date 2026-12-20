import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock3, Eye, Loader2, RefreshCw, X, XCircle, Wrench } from 'lucide-react';
import { useLanguage } from '../../i18n/hooks/useLanguage';
import { getServiceRequests, updateServiceRequest } from '../../services/bookingService';

const money = (value, language) => `${Number(value || 0).toLocaleString(language === 'vi' ? 'vi-VN' : 'en-GB')} VND`;
const photoUrl = (photo) => (typeof photo === 'string' ? photo : photo?.url || photo?.secure_url || '');

const getRequestProgress = (request, now = new Date()) => {
  if (request.status === 'done') return { percent: 100, tone: 'emerald', stage: 3 };
  if (request.status === 'cancelled') return { percent: 0, tone: 'rose', stage: -1 };
  if (request.status !== 'in_progress') return { percent: 0, tone: 'amber', stage: 1 };
  const started = new Date(request.startedAt || request.processedAt || now);
  const eta = request.estimatedCompletionAt
    ? new Date(request.estimatedCompletionAt)
    : new Date(started.getTime() + Math.max(1, Number(request.timeCost) || 30) * 60000);
  const total = Math.max(1, eta.getTime() - started.getTime());
  return { percent: Math.min(99, Math.max(1, Math.round(((now.getTime() - started.getTime()) / total) * 100))), eta, tone: 'emerald', stage: 2 };
};

export default function ServiceRequests() {
  const { t, language } = useLanguage();
  const [requests, setRequests] = useState([]);
  const [status, setStatus] = useState('open');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [progressNow, setProgressNow] = useState(() => new Date());
  const [evidenceDialog, setEvidenceDialog] = useState(null);
  const [serviceDetailDialog, setServiceDetailDialog] = useState(null);
  const [evidenceError, setEvidenceError] = useState('');
  const evidenceInputRef = useRef(null);

  useEffect(() => {
    const timer = window.setInterval(() => setProgressNow(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await getServiceRequests({ status: status === 'open' ? 'pending,in_progress' : status });
      if (!response.ok) throw new Error(response.data?.message || t('staffServiceRequests.loadFailed'));
      setRequests(response.data?.data || []);
    } catch (err) { setError(err.message || t('staffServiceRequests.loadFailed')); }
    finally { setLoading(false); }
  }, [status, t]);

  useEffect(() => {
    const timer = window.setTimeout(() => { load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const closeEvidenceDialog = () => {
    if (evidenceDialog?.preview) URL.revokeObjectURL(evidenceDialog.preview);
    setEvidenceDialog(null);
    setEvidenceError('');
  };

  const openEvidenceDialog = (request, action) => {
    setEvidenceError('');
    setEvidenceDialog({ request, action, file: null, preview: '' });
    window.setTimeout(() => evidenceInputRef.current?.click(), 0);
  };

  const handleEvidenceChange = (event) => {
    const file = event.target.files?.[0];
    if (!file || !evidenceDialog) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setEvidenceError(t('staffServiceRequests.evidence.invalidType'));
      event.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setEvidenceError(t('staffServiceRequests.evidence.tooLarge'));
      event.target.value = '';
      return;
    }
    if (evidenceDialog.preview) URL.revokeObjectURL(evidenceDialog.preview);
    setEvidenceError('');
    setEvidenceDialog({ ...evidenceDialog, file, preview: URL.createObjectURL(file) });
  };

  const process = async (request, action, file = null) => {
    if (action === 'reject' && !window.confirm(t('staffServiceRequests.confirmReject'))) return;
    setBusyId(request._id); setError('');
    try {
      const payload = file ? new FormData() : { action };
      if (file) {
        payload.append('action', action);
        payload.append('evidence', file);
      }
      const response = await updateServiceRequest(request._id, payload);
      if (!response.ok) {
        const code = response.data?.code;
        const localized = code === 'PRE_SERVICE_PHOTO_REQUIRED'
          ? t('staffServiceRequests.evidence.preRequired')
          : code === 'AFTER_SERVICE_PHOTO_REQUIRED'
            ? t('staffServiceRequests.evidence.afterRequired')
            : response.data?.message;
        throw new Error(localized || t('staffServiceRequests.updateFailed'));
      }
      if (file) closeEvidenceDialog();
      await load();
    } catch (err) { setError(err.message || t('staffServiceRequests.updateFailed')); }
    finally { setBusyId(''); }
  };

  const submitEvidence = () => {
    if (!evidenceDialog?.file) {
      setEvidenceError(t('staffServiceRequests.evidence.required'));
      return;
    }
    process(evidenceDialog.request, evidenceDialog.action, evidenceDialog.file);
  };

  const statusLabel = (value) => t(`staffServiceRequests.status.${value}`, { defaultValue: value });

  return <div className="min-h-full bg-[#07090b] text-white p-6 md:p-8">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-6"><div>
      <div className="mb-2 flex items-center gap-2 text-emerald-300"><Wrench size={17} /><span className="text-xs font-bold uppercase tracking-[0.2em]">{t('staffServiceRequests.eyebrow')}</span></div>
      <h1 className="text-3xl font-black">{t('staffServiceRequests.title')}</h1><p className="mt-1 text-sm text-white/50">{t('staffServiceRequests.description')}</p>
    </div><button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-emerald-400/30 px-4 py-2 text-sm font-bold text-emerald-200 hover:bg-emerald-400/10 disabled:opacity-50"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} />{t('common.refresh')}</button></div>
    <div className="mt-6 flex flex-wrap gap-2">{['open', 'done', 'cancelled'].map((item) => <button key={item} type="button" onClick={() => setStatus(item)} className={`rounded-xl px-4 py-2 text-sm font-bold transition ${status === item ? 'bg-emerald-400 text-black' : 'bg-white/5 text-white/60 hover:bg-white/10'}`}>{t(`staffServiceRequests.filters.${item}`)}</button>)}</div>
    {error && <div className="mt-5 rounded-xl border border-rose-400/25 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">{error}</div>}
    {loading ? <div className="flex justify-center py-20"><Loader2 className="animate-spin text-emerald-300" /></div> : requests.length === 0 ? <div className="mt-6 rounded-2xl border border-dashed border-white/10 py-16 text-center text-white/45">{t('staffServiceRequests.empty')}</div> : <div className="mt-6 space-y-3">{requests.map((request) => {
      const booking = request.bookingId || {}; const user = booking.userId || {}; const current = request.status;
      const plate = booking.licensePlate || '-'; const slot = booking.parkingSlot || '-';
      const progress = getRequestProgress(request, progressNow);
      const bookingEnd = booking.scheduledEnd ? new Date(booking.scheduledEnd) : null;
      const bookingEnded = current === 'pending' && (!bookingEnd || Number.isNaN(bookingEnd.getTime()) || bookingEnd <= progressNow);
      return <div key={request._id} className="rounded-2xl border border-white/10 bg-[#101519] p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><div className="flex items-center gap-2"><Wrench size={17} className="text-emerald-300" /><h2 className="font-black text-white">{request.serviceName}</h2><span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] font-bold uppercase text-white/60">{statusLabel(current)}</span></div><p className="mt-2 text-sm text-white/55">{user.username || user.email || t('staffServiceRequests.unknownCustomer')} / {plate} / {slot}</p><p className="mt-1 text-xs text-white/35">{new Date(request.requestedAt || request.createdAt).toLocaleString(language === 'vi' ? 'vi-VN' : 'en-GB')}</p></div><div className="text-right"><div className="font-black text-[#f7d76b]">{money(request.price, language)}</div><div className="text-xs text-white/40">{t('servicesPage.minutes', { value: request.timeCost || 0 })}</div></div></div>
        <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.02] p-3"><div className="flex items-center justify-between gap-3 text-xs"><span className="font-bold text-white/70">{t('staffServiceRequests.progress')}</span><span className={progress.tone === 'rose' ? 'text-rose-300' : progress.tone === 'amber' ? 'text-amber-200' : 'text-emerald-300'}>{progress.tone === 'rose' ? t('staffServiceRequests.stage.cancelled') : `${progress.percent}%`}</span></div><div className="mt-3 grid grid-cols-3 gap-2">{['requested', 'processing', 'completed'].map((stage, index) => <div key={stage} className="space-y-1"><div className={`h-2 rounded-full ${progress.stage >= index + 1 ? 'bg-emerald-400' : 'bg-white/10'}`} /><div className={`text-[10px] font-bold ${progress.stage >= index + 1 ? 'text-emerald-300' : 'text-white/35'}`}>{t(`staffServiceRequests.stage.${stage}`)}</div></div>)}</div><div className="mt-1.5 text-[11px] text-white/45">{progress.eta && current === 'in_progress' ? t('staffServiceRequests.estimatedCompletion', { time: progress.eta.toLocaleTimeString(language === 'vi' ? 'vi-VN' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) }) : bookingEnded ? t('staffServiceRequests.bookingEnded') : current === 'pending' ? t('staffServiceRequests.waitingForStart') : current === 'done' && request.completedAt ? t('staffServiceRequests.completedAt', { time: new Date(request.completedAt).toLocaleTimeString(language === 'vi' ? 'vi-VN' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) }) : ''}</div></div>
        {current === 'pending' && <div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={busyId === request._id || bookingEnded} onClick={() => openEvidenceDialog(request, 'start')} className="inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-3 py-2 text-xs font-black text-black disabled:cursor-not-allowed disabled:opacity-40"><Clock3 size={14} />{bookingEnded ? t('staffServiceRequests.startDisabled') : t('staffServiceRequests.startAction')}</button><button type="button" disabled={busyId === request._id} onClick={() => process(request, 'reject')} className="inline-flex items-center gap-2 rounded-xl border border-rose-400/30 px-3 py-2 text-xs font-bold text-rose-200 disabled:opacity-40"><XCircle size={14} />{t('staffServiceRequests.rejectRefund')}</button></div>}
        {current === 'in_progress' && <button type="button" disabled={busyId === request._id} onClick={() => openEvidenceDialog(request, 'complete')} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-3 py-2 text-xs font-black text-black disabled:opacity-40"><CheckCircle2 size={14} />{t('staffServiceRequests.completeAction')}</button>}
        {current === 'done' && <button type="button" onClick={() => setServiceDetailDialog(request)} className="mt-4 inline-flex items-center gap-2 rounded-xl border border-cyan-300/30 px-3 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-300/10"><Eye size={14} />{t('staffServiceRequests.viewDetails')}</button>}
      </div>;
    })}</div>}
    {serviceDetailDialog && (() => {
      const booking = serviceDetailDialog.bookingId || {};
      const user = booking.userId || {};
      const locale = language === 'vi' ? 'vi-VN' : 'en-GB';
      const pre = photoUrl(serviceDetailDialog.preServicePhoto);
      const after = photoUrl(serviceDetailDialog.afterServicePhoto);
      const date = (value) => value ? new Date(value).toLocaleString(locale) : '-';
      const photoPanel = (title, url, evidence) => <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3"><div className="mb-2 text-sm font-bold text-white/80">{title}</div>{url ? <img src={url} alt={t('staffServiceRequests.details.photoAlt', { type: title })} className="h-48 w-full rounded-lg bg-black/30 object-cover" /> : <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-white/10 text-sm text-white/35">{t('staffServiceRequests.details.photoUnavailable')}</div>}<div className="mt-2 text-[11px] text-white/40">{evidence?.uploadedAt ? t('staffServiceRequests.details.uploadedAt', { time: date(evidence.uploadedAt) }) : ''}</div></div>;
      return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-labelledby="service-detail-title">
        <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-cyan-300/25 bg-[#101519] p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-300">{t('staffServiceRequests.details.eyebrow')}</p><h2 id="service-detail-title" className="mt-1 text-xl font-black">{serviceDetailDialog.serviceName}</h2></div><button type="button" onClick={() => setServiceDetailDialog(null)} aria-label={t('staffServiceRequests.details.close')} className="rounded-lg p-2 text-white/50 hover:bg-white/5 hover:text-white"><X size={18} /></button></div>
          <div className="mt-5 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">{[[t('staffServiceRequests.details.customer'), user.username || user.email || '-'], [t('staffServiceRequests.details.licensePlate'), booking.licensePlate || '-'], [t('staffServiceRequests.details.parkingSlot'), booking.parkingSlot || '-'], [t('staffServiceRequests.details.price'), money(serviceDetailDialog.price, language)], [t('staffServiceRequests.details.duration'), t('servicesPage.minutes', { value: serviceDetailDialog.timeCost || 0 })], [t('staffServiceRequests.details.paymentMethod'), serviceDetailDialog.paymentMethod === 'vietqr' ? t('staffServiceRequests.details.vietqr') : t('staffServiceRequests.details.wallet')], [t('staffServiceRequests.details.requestedAt'), date(serviceDetailDialog.requestedAt || serviceDetailDialog.createdAt)], [t('staffServiceRequests.details.startedAt'), date(serviceDetailDialog.startedAt)], [t('staffServiceRequests.details.completedAt'), date(serviceDetailDialog.completedAt)]].map(([label, value]) => <div key={label} className="rounded-lg border border-white/10 bg-white/[0.02] p-3"><div className="text-[11px] font-bold uppercase tracking-wide text-white/40">{label}</div><div className="mt-1 break-words font-semibold text-white/85">{value}</div></div>)}</div>
          <div className="mt-5 grid gap-3 md:grid-cols-2">{photoPanel(t('staffServiceRequests.details.prePhoto'), pre, serviceDetailDialog.preServicePhoto)}{photoPanel(t('staffServiceRequests.details.afterPhoto'), after, serviceDetailDialog.afterServicePhoto)}</div>
          <div className="mt-5 flex justify-end"><button type="button" onClick={() => setServiceDetailDialog(null)} className="rounded-xl border border-white/10 px-4 py-2 text-sm font-bold text-white/70 hover:bg-white/5">{t('staffServiceRequests.details.close')}</button></div>
        </div>
      </div>;
    })()}
    {evidenceDialog && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-labelledby="evidence-dialog-title">
      <div className="w-full max-w-lg rounded-2xl border border-emerald-300/25 bg-[#101519] p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-300">{t('staffServiceRequests.evidence.eyebrow')}</p><h2 id="evidence-dialog-title" className="mt-1 text-xl font-black">{t(`staffServiceRequests.evidence.${evidenceDialog.action === 'start' ? 'preTitle' : 'afterTitle'}`)}</h2><p className="mt-1 text-sm text-white/55">{t(`staffServiceRequests.evidence.${evidenceDialog.action === 'start' ? 'preHint' : 'afterHint'}`)}</p></div><button type="button" onClick={closeEvidenceDialog} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-bold text-white/60 hover:bg-white/5">{t('staffServiceRequests.evidence.cancel')}</button></div>
        <input ref={evidenceInputRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="sr-only" onChange={handleEvidenceChange} />
        <button type="button" onClick={() => evidenceInputRef.current?.click()} className="mt-5 flex min-h-40 w-full items-center justify-center overflow-hidden rounded-xl border border-dashed border-white/20 bg-white/[0.03] text-sm font-bold text-white/60 hover:border-emerald-300/50">{evidenceDialog.preview ? <img src={evidenceDialog.preview} alt={t('staffServiceRequests.evidence.previewAlt')} className="max-h-64 w-full object-contain" /> : t('staffServiceRequests.evidence.choose')}</button>
        {evidenceError && <p className="mt-2 text-sm text-rose-300">{evidenceError}</p>}
        <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={closeEvidenceDialog} className="rounded-xl border border-white/10 px-4 py-2 text-sm font-bold text-white/70 hover:bg-white/5">{t('staffServiceRequests.evidence.cancel')}</button><button type="button" onClick={submitEvidence} disabled={!evidenceDialog.file || busyId === evidenceDialog.request._id} className="rounded-xl bg-emerald-400 px-4 py-2 text-sm font-black text-black disabled:cursor-not-allowed disabled:opacity-40">{t(`staffServiceRequests.evidence.${evidenceDialog.action === 'start' ? 'confirmStart' : 'confirmComplete'}`)}</button></div>
      </div>
    </div>}
  </div>;
}
