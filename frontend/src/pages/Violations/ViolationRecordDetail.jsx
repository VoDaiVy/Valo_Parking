import { useEffect, useState } from 'react';
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { AlertCircle, ArrowRight, Camera, CheckCircle2, Clock3, FileText, History, Loader2, MapPin, MessageSquare, RotateCcw, ShieldCheck, Wallet, X } from 'lucide-react';
import { violationRequest } from '../../services/violationIncidentService';
import { apiFetch } from '../../services/api';
import { violationLabel } from '../../utils/violationPresentation';
import { formatLicensePlateDisplay } from '../../utils/licensePlate';
import { recordDate, recordMoney, recordTone } from './violationRecordFormat';
import ViolationChargeCalculation from './ViolationChargeCalculation';

export default function ViolationRecordDetail({ incidentId, role, language, onClose, onChanged }) {
  const vi = language === 'vi';
  const t = (vn, en) => vi ? vn : en;
  const [record, setRecord] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [tab, setTab] = useState('overview');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState(null);
  const [note, setNote] = useState('');
  const [image, setImage] = useState(0);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    violationRequest(`/${encodeURIComponent(incidentId)}`).then(data => { if (alive) { setRecord(data); setError(''); } })
      .catch(err => { if (alive) setError(err.message); });
    return () => { alive = false; };
  }, [incidentId, retry]);
  const allowed = record?.allowedActions || [];
  const charge = record?.violation;
  const refunded = Boolean(record?.refund || charge?.refundedAt || charge?.refund);
  const financialStatus = record?.financialStatus || 'NONE';
  const held = record?.paymentInProgress;
  const actions = [];
  if (role === 'customer' && !held) {
    if (allowed.includes('pay') && financialStatus === 'PENDING' && !refunded) actions.push(['pay', t('Thanh toán bằng ví', 'Pay with wallet'), Wallet]);
    if (allowed.includes('disputes') || allowed.includes('dispute')) actions.push(['explanation', t('Gửi giải trình', 'Submit explanation'), MessageSquare]);
  }
  if (role === 'admin' && !held) {
    if (allowed.includes('exception') && record?.dispute?.status === 'open') actions.push(['uphold', t('Giữ nguyên khoản thu', 'Uphold'), ShieldCheck]);
    if (allowed.includes('exception') && financialStatus === 'PENDING' && !refunded) actions.push(['cancel', t('Hủy khoản thu', 'Cancel charge'), X]);
    if (allowed.includes('refund') && financialStatus === 'PAID' && !refunded) actions.push(['refund', t('Hoàn tiền đã thu', 'Refund payment'), RotateCcw]);
  }
  const chosen = actions.find(([key]) => key === mode);
  async function confirmAction() {
    if (busy || !chosen || (mode !== 'pay' && note.trim().length < 5)) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      let updated;
      if (mode === 'pay') {
        const response = await apiFetch(`/violations/${record.violationId?._id || record.violationId}/pay`, {
          method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('accessToken')}` },
        });
        if (!response.ok || response.data?.success === false) throw new Error(response.data?.message || t('Thanh toán thất bại', 'Payment failed'));
        updated = await violationRequest(`/${encodeURIComponent(incidentId)}`);
      } else updated = await violationRequest(`/${encodeURIComponent(incidentId)}/${mode === 'explanation' ? 'disputes' : 'exception'}`,
        mode === 'explanation' ? { message: note.trim() } : { decision: mode, note: note.trim() });
      setRecord(updated); setMode(null); setNote('');
      setSuccess(t('Đã cập nhật hồ sơ thành công.', 'The incident has been updated.'));
      await onChanged?.();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  const images = [...new Set(record?.evidenceImages || [])].filter(url => typeof url === 'string' && /^(https?:\/\/|data:image\/)/i.test(url));
  const milestones = record ? [
    [record.createdAt, t('Ghi nhận vi phạm', 'Incident recorded')],
    [record.verifiedAt, t('Đã xác minh bằng chứng', 'Evidence verified')],
    [record.warnedAt, t('Đã thông báo yêu cầu dời xe', 'Driver notified')],
    [record.recheckedAt, t('Kiểm tra lại phương tiện', 'Vehicle rechecked')],
    [charge?.createdAt, t('Đã lập khoản thu', 'Charge issued')],
    [record.dispute?.openedAt, t('Đã gửi giải trình', 'Explanation submitted')],
    [record.dispute?.resolvedAt, t('Đã xử lý giải trình', 'Explanation reviewed')],
    [charge?.paidAt, t('Đã thanh toán', 'Payment completed')],
    [record.refund?.createdAt, t('Đã hoàn tiền', 'Payment refunded')],
  ].filter(([date]) => date && !Number.isNaN(new Date(date).getTime())).sort((a, b) => new Date(a[0]) - new Date(b[0])) : [];
  const tabs = [['overview', FileText, t('Tổng quan', 'Overview')], ['evidence', Camera, t('Bằng chứng', 'Evidence')], ['history', History, t('Lịch sử', 'Activity')]];
  return <Dialog open onClose={() => { if (!busy) onClose(); }} className="pv-modal-root">
    <DialogBackdrop className="pv-backdrop" />
    <div className="pv-modal-position"><DialogPanel className="pv-dialog" style={{ maxWidth: 'min(1080px, calc(100vw - 32px))' }}>
      <header className="pv-dialog-header"><div><p className="pv-eyebrow"><ShieldCheck size={13} />{t('HỒ SƠ VI PHẠM', 'INCIDENT DETAILS')} · #{String(incidentId).slice(-8).toUpperCase()}</p>
        <DialogTitle className="pv-dialog-title">{record ? formatLicensePlateDisplay(record.normalizedPlate || '') : t('Đang tải hồ sơ…', 'Loading incident…')}</DialogTitle>
        {record && <p className="pv-subtitle">{violationLabel(record.type, language)}<span> · </span>{recordDate(record.createdAt, language)}</p>}</div>
        <button className="pv-icon-button" onClick={onClose} disabled={busy} aria-label={t('Đóng chi tiết', 'Close details')}><X size={20} /></button>
      </header>
      <div className="pv-detail-tabs" role="tablist" aria-label={t('Thông tin vụ việc', 'Incident information')}>
        {tabs.map(([key, Icon, label], index) => <button key={key} id={`pv-tab-${key}`} role="tab" aria-controls={`pv-panel-${key}`} aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} onClick={() => setTab(key)} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
          setTab(tabs[next][0]); document.getElementById(`pv-tab-${tabs[next][0]}`)?.focus();
        }}><Icon size={15} />{label}{key === 'evidence' && images.length > 0 && <span>{images.length}</span>}</button>)}
      </div>
      <div className="pv-dialog-body" aria-busy={!record || busy}>
        {!record && !error && <div className="pv-empty" role="status"><Loader2 className="pv-spin" /><p>{t('Đang tải chi tiết…', 'Loading details…')}</p></div>}
        {error && <div className="pv-alert" role="alert"><AlertCircle size={17} /><span>{error}</span>{!record && <button onClick={() => setRetry(value => value + 1)}>{t('Thử lại', 'Retry')}</button>}</div>}
        {success && <p className="pv-success" role="status"><CheckCircle2 size={16} />{success}</p>}
        {record && <div role="tabpanel" id={`pv-panel-${tab}`} aria-labelledby={`pv-tab-${tab}`}>
          {tab === 'overview' && <div className="pv-detail-grid">
            <div className="pv-detail-main"><section className="pv-detail-card"><h3><MapPin size={16} />{t('Thông tin đỗ xe', 'Parking details')}</h3>
              <div className="pv-slot-comparison"><div><span>{t('Ô được cấp', 'Assigned space')}</span><strong>{record.expectedSlot || '—'}</strong></div><ArrowRight size={21} /><div><span>{t('Đỗ thực tế', 'Actual space')}</span><strong>{record.actualSlot || '—'}</strong></div></div>
              <dl className="pv-info-grid"><div><dt>{t('Loại vi phạm', 'Violation type')}</dt><dd>{violationLabel(record.type, language)}</dd></div><div><dt>{t('Trạng thái xử lý', 'Correction status')}</dt><dd><span className={`pv-badge pv-${recordTone(record.status)}`}>{violationLabel(record.status, language)}</span></dd></div>
                <div><dt>{t('Phiên gửi xe', 'Parking session')}</dt><dd>{record.sessionId ? `#${String(record.sessionId?._id || record.sessionId).slice(-8).toUpperCase()}` : t('Chưa liên kết', 'Not linked')}</dd></div><div><dt>{t('Liên hệ', 'Contact')}</dt><dd>{record.userId ? t('Tài khoản đặt xe / phiên gửi xe', 'Booking / session account') : t('Khách vãng lai', 'Walk-in guest')}</dd></div></dl>
              {record.correctionDeadline && record.policySnapshot && <p className="pv-inline-note"><Clock3 size={15} />{t('Hạn dời xe', 'Correction deadline')}: {recordDate(record.correctionDeadline, language)}</p>}
            </section>
            <section className="pv-detail-card"><h3><FileText size={16} />{t('Chính sách áp dụng', 'Applied policy')}</h3>
              {record.policySnapshot ? <><p className="pv-policy-title">{record.policySnapshot.title} <span className="pv-badge pv-gold">v{record.policySnapshot.versionNumber}</span></p><p className="pv-muted">{t('Áp dụng phiên bản đã ghi nhận tại thời điểm xử lý vụ việc.', 'This incident retains the policy version applied during its handling.')}</p></>
                : <p className="pv-muted">{t('Chỉ nhắc nhở: chưa có chính sách được xuất bản áp dụng cho cảnh báo này.', 'Reminder only: no published policy applied to this notice.')}</p>}
            </section>
            {record.dispute?.message && <section className="pv-detail-card"><h3><MessageSquare size={16} />{t('Giải trình', 'Explanation')}<span className={`pv-badge pv-${recordTone(record.dispute.status)}`}>{violationLabel(record.dispute.status, language)}</span></h3><p className="pv-prose">{record.dispute.message}</p>
              {record.dispute.note && <div className="pv-review-note"><b>{t('Phản hồi quản trị viên', 'Administrator response')}</b><p>{record.dispute.note}</p></div>}</section>}
            <p className="pv-muted pv-separate-note"><ShieldCheck size={15} />{t('Việc dời xe và thanh toán được theo dõi riêng. Thanh toán không tự kết thúc vi phạm đỗ xe.', 'Parking correction and payment are tracked separately. Paying does not automatically resolve the parking issue.')}</p>
            </div>
            <aside className="pv-detail-card pv-payment-card"><h3><Wallet size={16} />{t('Thông tin khoản thu', 'Charge summary')}</h3>
              <span className={`pv-badge pv-${recordTone(financialStatus)}`}>{violationLabel(financialStatus, language)}</span>
              <strong className="pv-payment-amount">{recordMoney(record.fineAmount, language)}</strong>
              <ViolationChargeCalculation charge={charge} language={language} />
              <p className="pv-muted">{record.violationId ? t('Khoản thu theo biên bản đã lập.', 'Amount on the issued citation.') : t('Đây là thông báo dời xe, chưa phải khoản phạt phải trả.', 'This is a parking notice. No payable charge has been issued.')}</p>
              <dl className="pv-payment-info"><div><dt>{t('Mã khoản thu', 'Charge reference')}</dt><dd>{record.violationId ? `#${String(record.violationId?._id || record.violationId).slice(-8).toUpperCase()}` : '—'}</dd></div>
                {record.paymentDueAt && <div><dt>{t('Hạn thanh toán', 'Payment due')}</dt><dd>{recordDate(record.paymentDueAt, language)}</dd></div>}
                {charge?.paidAt && <div><dt>{t('Thanh toán lúc', 'Paid at')}</dt><dd>{recordDate(charge.paidAt, language)}</dd></div>}
                {charge?.paymentMethod && <div><dt>{t('Phương thức', 'Payment method')}</dt><dd>{{ wallet: t('Ví điện tử', 'Wallet'), cash: t('Tiền mặt', 'Cash'), qr: 'PayOS', vietqr: 'PayOS' }[charge.paymentMethod] || charge.paymentMethod}</dd></div>}</dl>
              {refunded && <p className="pv-success">{t('Đã hoàn tiền. Lịch sử thanh toán gốc được giữ nguyên.', 'Refunded. Original payment history is preserved.')}</p>}
              {held && <p className="pv-inline-note">{t('Đang có thanh toán tại kiosk/quầy. Hoàn tất hoặc đối soát trước khi thanh toán lại.', 'A kiosk/counter payment is in progress. Complete or reconcile it before paying again.')}</p>}
              {record.refundRequiresReconciliation && role === 'admin' && !refunded && <p className="pv-inline-note">{t('Khoản thu tiền mặt/PayOS cần đối soát và hoàn theo phương thức gốc.', 'Counter/PayOS payments require reconciliation and a refund through the original payment method.')}</p>}
              {record.dispute?.status === 'open' && <p className="pv-inline-note">{t('Khoản thu đang được xem xét theo giải trình.', 'This charge is under review.')}</p>}
            </aside>
          </div>}
          {tab === 'evidence' && <section className="pv-evidence"><h3>{t('Ảnh bằng chứng', 'Evidence photos')}</h3><p className="pv-muted">{t('Ảnh được lưu cùng hồ sơ để đối chiếu biển số và vị trí đỗ.', 'Saved evidence helps verify the detected plate and parking location.')}</p>
            {images.length ? <><div className="pv-evidence-preview"><img src={images[Math.min(image, images.length - 1)]} alt={t('Bằng chứng phương tiện đỗ sai vị trí', 'Parking violation evidence')} /></div><div className="pv-evidence-thumbnails">{images.map((url, index) => <button key={url} aria-label={`${t('Xem ảnh', 'View evidence')} ${index + 1}`} aria-pressed={image === index} onClick={() => setImage(index)}><img src={url} loading="lazy" alt={`${t('Ảnh', 'Photo')} ${index + 1}`} /></button>)}</div></>
              : <div className="pv-empty"><Camera size={30} /><h3>{t('Chưa có ảnh bằng chứng', 'No evidence photos available')}</h3><p>{t('Hệ thống không có ảnh đính kèm cho hồ sơ này.', 'There are no saved photos attached to this incident.')}</p></div>}
          </section>}
          {tab === 'history' && <section><h3>{t('Diễn biến vụ việc', 'Incident activity')}</h3><ol className="pv-timeline">{milestones.map(([date, title], index) => <li key={`${title}-${index}`}><span className="pv-timeline-dot" /><div><strong>{title}</strong><time>{recordDate(date, language)}</time></div></li>)}</ol>
            {milestones.length === 0 && <p className="pv-muted">{t('Chưa có mốc thời gian được lưu.', 'No recorded timestamps are available.')}</p>}
            {role === 'admin' && record.audit?.length > 0 && <details className="pv-audit"><summary>{t('Nhật ký xử lý nội bộ', 'Internal handling log')} · {record.audit.length}</summary>{record.audit.map((entry, index) => <div key={index}><b>{entry.action}</b><time>{recordDate(entry.at, language)}</time>{entry.note && <p>{entry.note}</p>}</div>)}</details>}
          </section>}
        </div>}
      </div>
      <footer className="pv-dialog-footer">
        {chosen ? <div className="pv-action-form"><h3>{chosen[1]}</h3><p className="pv-muted">{mode === 'pay' ? `${t('Xác nhận thanh toán', 'Confirm payment of')} ${recordMoney(record.fineAmount, language)} ${t('từ ví của bạn.', 'from your wallet.')}` : t('Nhập lý do cụ thể. Nội dung sẽ được lưu vào hồ sơ xử lý.', 'Provide a clear reason. Your response will be saved with this incident.')}</p>
          {mode !== 'pay' && <label>{mode === 'explanation' ? t('Nội dung giải trình', 'Explanation message') : t('Lý do xử lý', 'Decision reason')}<textarea autoFocus disabled={busy} maxLength={1000} rows={3} value={note} onChange={event => setNote(event.target.value)} /><span>{note.length}/1000 · {t('Tối thiểu 5 ký tự', 'At least 5 characters')}</span></label>}
          <div className="pv-footer-actions"><button className="pv-button" disabled={busy} onClick={() => { setMode(null); setNote(''); }}>{t('Hủy', 'Cancel')}</button><button className={`pv-button ${['refund', 'cancel'].includes(mode) ? 'pv-danger-button' : 'pv-primary'}`} onClick={confirmAction} disabled={busy || (mode !== 'pay' && note.trim().length < 5)}>{busy ? <Loader2 size={15} className="pv-spin" /> : <CheckCircle2 size={15} />}{t('Xác nhận', 'Confirm')}</button></div>
        </div> : <><p className="pv-muted">{t('Mọi thay đổi đều được lưu trong hồ sơ.', 'All changes are recorded in the incident history.')}</p><div className="pv-footer-actions"><button className="pv-button" onClick={onClose}>{t('Đóng', 'Close')}</button>{actions.map(([key, label, Icon], index) => <button className={`pv-button ${index === 0 ? 'pv-primary' : ''}`} key={key} onClick={() => { setMode(key); setError(''); setSuccess(''); }}><Icon size={15} />{label}</button>)}</div></>}
      </footer>
    </DialogPanel></div>
  </Dialog>;
}
