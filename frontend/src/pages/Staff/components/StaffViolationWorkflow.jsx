import { useEffect, useState } from 'react';
import { ArrowRight, BellRing, Check, CheckCircle2, ChevronDown, Clock, FileText, Loader2, MoreHorizontal, RefreshCw, ScanLine, ShieldCheck } from 'lucide-react';
import { violationLabel } from '../../../utils/violationPresentation';
import './staffViolationWorkflow.css';

export default function StaffViolationWorkflow({ incident, quote, busy, pendingAction, note, onNoteChange,
  error, success, feedbackRef, language, onAction, onNotify, onRefresh, onAllowSlot }) {
  const [resolution, setResolution] = useState(null);
  const [clock, setClock] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const vi = language === 'vi';
  const t = (vn, en) => vi ? vn : en;
  const allowed = incident?.allowedActions || [];
  const issued = Boolean(incident?.violationId);
  const closed = incident?.active === false || ['corrected', 'dismissed'].includes(incident?.status);
  const hasPolicy = Boolean(incident?.policySnapshot?.rule);
  const warned = Boolean(incident?.warnedAt || incident?.correctionDeadline || ['warned', 'awaiting_recheck'].includes(incident?.status));
  const reminderOnly = warned && !hasPolicy && !issued;
  const deadline = hasPolicy && incident?.correctionDeadline ? new Date(incident.correctionDeadline) : null;
  const expired = deadline && deadline <= new Date();
  const rechecked = Boolean(expired && incident?.stillViolating && incident?.recheckedAt && new Date(incident.recheckedAt) >= deadline);
  const stage = issued || rechecked ? 3 : expired ? 2 : warned ? 1 : 0;
  const amount = Number(quote?.amount ?? quote?.fineAmount ?? 0);
  const money = value => `${Number(value || 0).toLocaleString(vi ? 'vi-VN' : 'en-US')} VND`;
  const steps = [
    { label: t('Thông báo', 'Notify'), icon: BellRing },
    { label: t('Chờ khắc phục', 'Correction window'), icon: Clock },
    { label: t('Kiểm tra lại', 'Recheck'), icon: ScanLine },
    { label: t('Lập biên bản', 'Citation'), icon: FileText },
  ];
  const title = closed ? t('Đã kết thúc xử lý', 'Case closed') : issued && incident.escalation ? t('Theo d\u00f5i b\u1eadc x\u1eed l\u00fd', 'Track timed escalation') : issued ? t('Đã lập biên bản', 'Citation issued')
    : reminderOnly ? t('Chỉ nhắc nhở — chưa có chính sách áp dụng', 'Reminder only — no published policy applied')
    : stage === 0 ? t('Thông báo chủ xe trước khi xử lý', 'Notify the driver first')
    : stage === 1 ? t('Đang chờ chủ xe di chuyển', 'Waiting for the driver to move')
    : stage === 2 ? t('Đã hết hạn — kiểm tra lại xe', 'Correction window ended — recheck the vehicle')
    : t('Kiểm tra mức thu trước khi lập biên bản', 'Review the amount before issuing');
  const descriptions = [
    t('Kiểm tra ảnh và biển số, sau đó gửi yêu cầu di chuyển. Chưa phát sinh khoản thu ở bước này.', 'Review the evidence and plate, then ask the driver to move. No charge is created at this step.'),
    t('Chờ đến hạn khắc phục theo chính sách. Nếu xe đã chuyển đúng vị trí, có thể kết thúc ngay.', 'Wait until the policy correction deadline. If the vehicle has moved correctly, you can close the case now.'),
    t('Xem ảnh camera mới nhất rồi chọn kết quả. Hết giờ không tự động tạo khoản thu.', 'Check fresh camera evidence and choose the result. Expiry does not automatically create a charge.'),
    t('Mức thu do chính sách tính. Kiểm tra thông tin và xác nhận; chưa thu tiền khi bạn chỉ xem mức áp dụng.', 'The policy determines the amount. Review and confirm; displaying a quote does not collect payment.'),
  ];
  const working = name => busy && pendingAction === name;
  const button = (name, label, handler, primary = false, disabled = false) => <button type="button"
    className={`violation-workflow__button ${primary ? 'violation-workflow__button--primary' : ''}`}
    disabled={busy || disabled} onClick={handler}>
    {working(name) ? <Loader2 size={15} className="animate-spin" /> : null}{working(name) ? t('Đang xử lý…', 'Processing…') : label}
    {primary && !working(name) && <ArrowRight size={15} />}
  </button>;
  const chooseResolution = mode => { setResolution(mode); };
  return <section className="violation-workflow" aria-label={t('Quy trình xử lý vi phạm', 'Violation workflow')}>
    <header className="violation-workflow__header">
      <div className="violation-workflow__brand"><span className="violation-workflow__icon"><ShieldCheck size={19} /></span>
        <div><p className="violation-workflow__eyebrow">{t('XỬ LÝ VI PHẠM', 'VIOLATION RESPONSE')}</p>
          <h2>{t('Hướng dẫn xử lý', 'Guided resolution')}</h2></div>
      </div>
      <button type="button" onClick={onRefresh} disabled={busy} className="violation-workflow__refresh" aria-label={t('Làm mới trạng thái', 'Refresh status')} title={t('Làm mới trạng thái', 'Refresh status')}><RefreshCw size={16} /></button>
    </header>
    {!incident ? <div className="violation-workflow__body"><p role={error ? 'alert' : 'status'}>{error || t('Đang tải trạng thái…', 'Loading incident status…')}</p></div> : <>
      <div className="violation-workflow__context"><strong>{incident.normalizedPlate}</strong>
        <span>{t('Ô được phân', 'Assigned')} <b>{incident.expectedSlot || '—'}</b><ArrowRight size={12} />{t('Đang đỗ', 'Parked at')} <b>{incident.actualSlot || '—'}</b></span>
        <span className={`violation-workflow__badge ${closed || issued ? 'violation-workflow__badge--done' : ''}`}>{closed ? t('Đã đóng', 'Closed') : issued ? t('Đã lập biên bản', 'Issued') : `${t('Bước', 'Step')} ${stage + 1}/4`}</span>
      </div>
      <ol className="violation-workflow__steps" aria-label={t('Tiến trình xử lý', 'Resolution progress')}>
        {steps.map(({ label, icon: Icon }, index) => {
          const done = index < stage || (index === stage && (closed || issued));
          return <li key={label} className={`${index === stage && !closed && !issued ? 'is-current' : ''} ${done ? 'is-done' : ''}`}
            aria-current={index === stage && !closed && !issued ? 'step' : undefined}>
            <span className="violation-workflow__step-number">{done ? <Check size={13} /> : index + 1}</span><span><Icon size={13} />{label}</span>
          </li>;
        })}
      </ol>
      <div className="violation-workflow__body">
        <div className="violation-workflow__stage-title"><span>{closed || issued ? <CheckCircle2 size={19} /> : reminderOnly ? <BellRing size={19} /> : stage === 1 ? <Clock size={19} /> : <ScanLine size={19} />}</span><h3>{title}</h3></div>
        <p className="violation-workflow__description">{closed
          ? (issued ? t('Trạng thái đỗ xe và thanh toán vẫn được lưu riêng.', 'Parking correction and payment remain separate records.') : t('Vụ việc đã kết thúc. Không phát sinh khoản thu.', 'This case is closed. No charge was created.'))
          : issued ? t('Khoản thu đã được ghi nhận. Khách có thể thanh toán theo luồng được hỗ trợ; không lập lại biên bản cho cùng vụ.', 'The charge is recorded. The driver can use a supported payment method; do not issue another citation for this case.')
          : reminderOnly ? t('Đã nhắc chủ xe. Chưa có chính sách được xuất bản áp dụng cho cảnh báo này nên không có hạn xử phạt hoặc khoản thu. Publish sau không áp dụng ngược.', 'The warning is recorded. No published policy applied to this warning, so there is no penalty deadline or charge. Publishing later does not apply retroactively.')
          : descriptions[stage]}</p>
        {deadline && !closed && !issued && stage < 3 && <div className={`violation-workflow__deadline ${expired ? 'is-expired' : ''}`}>
          <Clock size={17} /><div><span>{expired ? t('Đã hết hạn khắc phục', 'Correction deadline passed') : t('Hạn khắc phục', 'Correction deadline')}</span><strong>{deadline.toLocaleString(vi ? 'vi-VN' : 'en-US')}</strong></div>
          <small>{expired ? t('Cần kiểm tra lại', 'Recheck required') : t('Chưa lập biên bản', 'Citation unavailable')}</small>
        </div>}
        {stage === 3 && !issued && !closed && <div className="violation-workflow__amount"><span>{t('Mức áp dụng theo chính sách', 'Policy amount')}</span><strong>{quote?.deferred ? `${quote.rateBasisPoints / 100}% - ${t("Ch\u1edd t\u00ednh khi checkout", "Calculated at checkout")}` : quote ? money(amount) : t('Đang chờ tính mức thu', 'Awaiting calculation')}</strong>
          <small>{quote && !quote.deferred && amount === 0 ? t('Bậc áp dụng chỉ cảnh cáo, không tạo khoản thu tiền.', 'This policy tier is warning only; no monetary citation will be created.') : t('Chỉ tạo khoản thu sau khi bạn xác nhận lập biên bản.', 'A charge is created only after your explicit confirmation.')}</small>
        </div>}
        {issued && <div className="violation-workflow__amount"><span>{violationLabel(incident.financialStatus || 'PENDING', language)}</span><strong>{incident.violation?.assessmentStatus === "pending_checkout" ? t("Ch\u1edd t\u00ednh khi checkout", "Calculated at checkout") : money(incident.fineAmount)}</strong></div>}
        {incident.escalation && !closed && <section className="violation-workflow__deadline"><div>
          <strong>{t('B\u1eadc hi\u1ec7n t\u1ea1i', 'Current tier')} {Number(incident.escalation.tierIndex ?? 0) + 1}: {incident.violation?.chargeType === 'percentage' ? `${incident.violation.rateBasisPoints / 100}%` : money(incident.fineAmount)}</strong>
          {incident.escalation.nextTierAt ? <><p>{t('M\u1ed1c ti\u1ebfp theo', 'Next tier at')}: {new Date(incident.escalation.nextTierAt).toLocaleString(vi ? 'vi-VN' : 'en-US')}</p><p role="status">{Math.floor(Math.max(0, Math.ceil((new Date(incident.escalation.nextTierAt).getTime() - clock) / 1000)) / 60)}:{String(Math.max(0, Math.ceil((new Date(incident.escalation.nextTierAt).getTime() - clock) / 1000)) % 60).padStart(2, '0')}</p></> : <p>{t('\u0110\u00e3 \u0111\u1ea1t b\u1eadc cu\u1ed1i', 'Final tier reached')}</p>}
          <small>{t('M\u1ee9c m\u1edbi thay m\u1ee9c c\u0169; c\u1ea7n b\u1eb1ng ch\u1ee9ng m\u1edbi tr\u01b0\u1edbc khi x\u00e1c nh\u1eadn.', 'New amount replaces the old charge. Fresh evidence is required before confirmation.')}</small>
          {quote && issued && <p>{t('Xem tr\u01b0\u1edbc m\u1ee9c thay th\u1ebf', 'Preview replacement')}: {incident.violation?.rateBasisPoints ? `${incident.violation.rateBasisPoints / 100}%` : money(incident.fineAmount)} → {quote.chargeType === 'percentage' ? `${quote.rateBasisPoints / 100}%` : money(quote.amount)}</p>}
          <div className="violation-workflow__actions">
            {incident.escalation.nextTierAt && allowed.includes('recheck') && button('recheck', t('Xác nhận vẫn vi phạm và ghi nhận bậc phạt', 'Confirm continued violation & record tier'), () => onAction('recheck', { stillViolating: true }), true)}
          </div>
          {(incident.escalationHistory || incident.violation?.escalationHistory || []).length > 0 && <details><summary>{t('L\u1ecbch s\u1eed n\u00e2ng b\u1eadc', 'Escalation history')}</summary>{(incident.escalationHistory || incident.violation?.escalationHistory || []).map((entry, index) => <p key={index}>{new Date(entry.at).toLocaleString(vi ? 'vi-VN' : 'en-US')}: {entry.previousRateBasisPoints ? `${entry.previousRateBasisPoints / 100}%` : money(entry.previousAmount)} → {entry.rateBasisPoints ? `${entry.rateBasisPoints / 100}%` : money(entry.amount)}</p>)}</details>}
        </div></section>}
        {resolution && !closed ? <div className="violation-workflow__resolution">
          <label>{resolution === 'correct' ? t('Ghi nhận kết quả khắc phục', 'Record how parking was corrected') : resolution === 'contact' ? t('Ghi nhận đã liên hệ trực tiếp', 'Record direct contact with the driver') : t('Lý do bác bỏ cảnh báo', 'Reason for dismissing this alert')}
            <textarea value={note} onChange={event => onNoteChange(event.target.value)} disabled={busy} maxLength={1000} rows={3} placeholder={t('Nhập ghi chú xác nhận của nhân viên…', 'Enter your verification note…')} />
          </label>
          <div className="violation-workflow__actions">
            {button(resolution, resolution === 'correct' ? t('Xác nhận đã khắc phục', 'Confirm correction') : resolution === 'contact' ? t('Xác nhận đã liên hệ', 'Confirm direct contact') : t('Xác nhận bác bỏ', 'Confirm dismissal'), async () => { if (await onAction(resolution)) setResolution(null); }, true, note.trim().length < (resolution === 'contact' ? 5 : 1))}
            {button('back', t('Quay lại', 'Back'), () => setResolution(null))}
          </div>
        </div> : !closed && <div className="violation-workflow__actions">
          {stage === 0 && allowed.includes('notify') && button('notify', t('Gửi thông báo chủ xe', 'Notify / Issue Warning'), onNotify, true)}
          {stage === 2 && !incident.escalation && allowed.includes('recheck') && button('recheck', t('Xe vẫn đỗ sai', 'Confirm continued violation & record charge'), () => onAction('recheck', { stillViolating: true }), true)}
          {stage === 3 && !issued && !incident.escalation && allowed.includes('recheck') && button('recheck', t('Xác nhận vẫn vi phạm và ghi nhận mức phạt', 'Confirm continued violation & record charge'), () => onAction('recheck', { stillViolating: true }), true)}
          {allowed.includes('correct') && button('correct', t('Xe đã di chuyển', 'Corrected'), () => chooseResolution('correct'), stage === 1 || issued)}
        </div>}
        {(error || success) && <p ref={feedbackRef} role={error ? 'alert' : 'status'} className={`violation-workflow__feedback ${error ? 'is-error' : ''}`}>{error || success}</p>}
        {!closed && <details className="violation-workflow__other"><summary><MoreHorizontal size={16} />{t('Thao tác khác', 'Other actions')}<ChevronDown size={13} /></summary><div>
          {stage > 0 && allowed.includes('notify') && button('notify', t('Gửi lại thông báo', 'Send reminder'), onNotify)}
          {!warned && !incident.userId && allowed.includes('contact') && button('contact', t('Liên hệ trực tiếp khách vãng lai', 'Record direct contact'), () => chooseResolution('contact'))}
          {onAllowSlot && button('allow', t(`Cho phép đỗ tại ${incident.actualSlot || 'ô hiện tại'}`, `Allow slot ${incident.actualSlot || 'reassignment'}`), onAllowSlot)}
          {allowed.includes('dismiss') && button('dismiss', t('Bác bỏ cảnh báo / AI nhận nhầm', 'Dismiss incorrect detection'), () => chooseResolution('dismiss'))}
        </div></details>}
      </div>
      <footer className="violation-workflow__footer"><ShieldCheck size={13} /><span>{hasPolicy ? `${incident.policySnapshot.title || t('Chính sách vi phạm', 'Violation policy')} · v${incident.policySnapshot.versionNumber || 1}` : t('Chỉ nhắc nhở nếu chưa có chính sách áp dụng', 'Reminder only unless a published policy applies')}</span>
        {!issued && <span>{t('Chưa phát sinh khoản thu', 'No charge created')}</span>}
      </footer>
    </>}
  </section>;
}
