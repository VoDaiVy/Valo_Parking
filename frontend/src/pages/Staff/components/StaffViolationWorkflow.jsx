import { useEffect, useState } from 'react';
import { ArrowRight, BellRing, Check, CheckCircle2, ChevronDown, Clock, FileText, Loader2, MoreHorizontal, RefreshCw, ScanLine, ShieldCheck } from 'lucide-react';
import { violationLabel } from '../../../utils/violationPresentation';
import { staffViolationTiming } from '../../../utils/staffViolationTiming';
import './staffViolationWorkflow.css';

export default function StaffViolationWorkflow({ incident, quote, busy, pendingAction, note, onNoteChange,
  error, success, feedbackRef, language, onAction, onNotify, onRefresh, onAllowSlot }) {
  const [resolution, setResolution] = useState(null);
  const [clock, setClock] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const vi = language === 'vi';
  const t = (vn, en) => vi ? vn : en;
  const allowed = (incident?.allowedActions || []).filter(action => !incident?.paymentInProgress || !['recheck', 'issue', 'quote', 'escalate'].includes(action));
  const issued = Boolean(incident?.violationId);
  const closed = incident?.active === false || ['corrected', 'dismissed'].includes(incident?.status);
  const hasPolicy = Boolean(incident?.policySnapshot?.rule);
  const warned = Boolean(incident?.warnedAt || incident?.correctionDeadline || ['warned', 'awaiting_recheck'].includes(incident?.status));
  const reminderOnly = warned && !hasPolicy && !issued;
  const timing = staffViolationTiming(incident, clock);
  const deadline = hasPolicy && incident?.correctionDeadline ? new Date(incident.correctionDeadline) : null;
  const expired = deadline && +deadline <= timing.now;
  const rechecked = Boolean(expired && incident?.stillViolating && incident?.recheckedAt && new Date(incident.recheckedAt) >= deadline);
  const stage = issued || rechecked ? 3 : expired ? 2 : warned ? 1 : 0;
  const amount = Number(quote?.amount ?? quote?.fineAmount ?? 0);
  const money = value => `${Number(value || 0).toLocaleString(vi ? 'vi-VN' : 'en-US')} VND`;
  if (incident && closed) {
    if (!issued) return null;
    return <section className="violation-workflow" aria-label={t('Khoản phạt đã ghi nhận', 'Recorded policy charge')}>
      <div className="violation-workflow__body">
        <p>{t('Đã kết thúc vi phạm. Giữ nguyên khoản đã ghi nhận theo policy.', 'Violation resolved. The recorded policy charge is retained.')}</p>
        <div className="violation-workflow__amount"><span>{violationLabel(incident.financialStatus || 'PENDING', language)}</span>
          <strong>{incident.violation?.assessmentStatus === 'pending_checkout'
            ? `${incident.violation.rateBasisPoints / 100}% · ${t('Tính khi checkout', 'Calculated at checkout')}` : money(incident.fineAmount)}</strong>
        </div>
      </div>
    </section>;
  }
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
        {incident.checkoutPayment && <div className="violation-workflow__amount" role="status">
          <span>{t('Biên nhận đang mở của đúng phiên này', 'Open checkout receipt for this parking visit')}</span>
          {incident.checkoutPayment.receipts.map(receipt => <p key={receipt.id}>
            {receipt.method === 'CASH' ? t('Tiền mặt', 'Cash') : t('QR ngân hàng', 'Bank QR')} · {money(receipt.amount)} · {receipt.status}
            {receipt.createdAt ? ` · ${new Date(receipt.createdAt).toLocaleString(vi ? 'vi-VN' : 'en-US')}` : ''}
          </p>)}
          <small>{t('Giao dịch xe khác không chặn vụ này. Kiểm tra biên nhận trước khi đổi số tiền của cùng phiên.', 'Payments for other vehicles do not block this case. Review this visit’s receipt before changing its invoice.')}</small>
          {incident.checkoutPayment.canCloseUnpaidQr && button('reconcile-checkout', t('Kiểm tra và đóng QR chưa trả để ghi vi phạm', 'Verify & close unpaid QR to record violation'), () => {
            if (window.confirm(t('Ngừng dùng QR cũ? Hệ thống chỉ đóng khi ngân hàng xác nhận chưa nhận tiền. Sau đó hãy xác nhận vi phạm và lấy hóa đơn mới.', 'Stop using the old QR? It will close only after the bank verifies no money was received. Then confirm the violation and request an updated invoice.')))
              return onAction('reconcile-checkout', { confirmCloseUnpaidQr: true });
          }, true)}
          {incident.checkoutPayment.receipts.filter(receipt => receipt.canCancelCash).map(receipt => <div key={receipt.id}>
            {button('reconcile-checkout', t('Hủy giữ hóa đơn — chưa nhận tiền mặt', 'Release cash preparation — no cash received'), () => {
              if (window.confirm(t('Chỉ xác nhận nếu chưa nhận tiền mặt cho biên nhận này. Nếu đã nhận tiền, quay lại checkout để hoàn tất.', 'Confirm only if no cash was received for this receipt. If money was received, complete the original checkout.')))
                return onAction('reconcile-checkout', { noCashReceived: true, cashPreparationId: receipt.id });
            })}
          </div>)}
          {!incident.checkoutPayment.canCloseUnpaidQr && !incident.checkoutPayment.receipts.some(receipt => receipt.canCancelCash)
            && <p>{t('Biên nhận đã nhận tiền hoặc cần nhân viên giữ hóa đơn xử lý. Hoàn tất checkout bằng biên nhận gốc; không thu thêm.', 'The receipt has received money or is held by another staff member. Complete its original checkout; do not collect again.')}</p>}
        </div>}
        {deadline && !closed && !issued && stage < 3 && <div className={`violation-workflow__deadline ${expired ? 'is-expired' : ''}`}>
          <Clock size={17} /><div><span>{expired ? t('Đã hết hạn khắc phục', 'Correction deadline passed') : t('Hạn khắc phục', 'Correction deadline')}</span><strong>{deadline.toLocaleString(vi ? 'vi-VN' : 'en-US')}</strong></div>
          <small role="status">{timing.deadline ? `${Math.floor(timing.seconds / 60)}:${String(timing.seconds % 60).padStart(2, '0')}` : ''} · {expired ? t('Cần kiểm tra lại', 'Recheck required') : t('Chưa lập biên bản', 'Citation unavailable')}</small>
        </div>}
        {stage === 3 && !issued && !closed && !incident.applicableCharge && <div className="violation-workflow__amount"><span>{t('Mức áp dụng theo chính sách', 'Policy amount')}</span><strong>{quote?.deferred ? `${quote.rateBasisPoints / 100}% - ${t("Ch\u1edd t\u00ednh khi checkout", "Calculated at checkout")}` : quote ? money(amount) : t('Đang chờ tính mức thu', 'Awaiting calculation')}</strong>
          <small>{quote && !quote.deferred && amount === 0 ? t('Bậc áp dụng chỉ cảnh cáo, không tạo khoản thu tiền.', 'This policy tier is warning only; no monetary citation will be created.') : t('Chỉ tạo khoản thu sau khi bạn xác nhận lập biên bản.', 'A charge is created only after your explicit confirmation.')}</small>
        </div>}
        {issued && <div className="violation-workflow__amount"><span>{violationLabel(incident.financialStatus || 'PENDING', language)}</span><strong>{incident.violation?.assessmentStatus === "pending_checkout" ? `${incident.violation.rateBasisPoints / 100}% ? ${t("T?nh khi checkout", "Calculated at checkout")}` : money(incident.fineAmount)}</strong></div>}
        {!issued && !closed && incident.applicableCharge && <div className="violation-workflow__amount">
          <span>{incident.applicableCharge.warningOnly ? t('Bậc cảnh báo', 'Warning tier') : t('Mức phạt theo policy — chưa ghi thu', 'Policy charge — not recorded yet')}</span>
          <strong>{incident.applicableCharge.warningOnly ? t('Chỉ cảnh báo, không thu tiền', 'Warning only, no charge')
            : incident.applicableCharge.rateBasisPoints ? `${incident.applicableCharge.rateBasisPoints / 100}% · ${t('Tính khi checkout', 'Calculated at checkout')}` : money(incident.applicableCharge.amount)}</strong>
        </div>}
        {incident.escalation && timing.assessed && !closed && <section className="violation-workflow__deadline"><div>
          <strong>{t('B\u1eadc hi\u1ec7n t\u1ea1i', 'Current tier')} {Number(incident.escalation.tierIndex ?? 0) + 1}: {!issued ? t('Chỉ cảnh báo', 'Warning only') : incident.violation?.chargeType === 'percentage' ? `${incident.violation.rateBasisPoints / 100}%` : money(incident.fineAmount)}</strong>
          {incident.escalation.nextTierAt ? <><p>{t('M\u1ed1c ti\u1ebfp theo', 'Next tier at')}: {new Date(incident.escalation.nextTierAt).toLocaleString(vi ? 'vi-VN' : 'en-US')}</p><p role="status">{Math.floor(Math.max(0, Math.ceil((new Date(incident.escalation.nextTierAt).getTime() - timing.now) / 1000)) / 60)}:{String(Math.max(0, Math.ceil((new Date(incident.escalation.nextTierAt).getTime() - timing.now) / 1000)) % 60).padStart(2, '0')}</p></> : <p>{t('\u0110\u00e3 \u0111\u1ea1t b\u1eadc cu\u1ed1i', 'Final tier reached')}</p>}
          <small>{t('M\u1ee9c m\u1edbi thay m\u1ee9c c\u0169; c\u1ea7n b\u1eb1ng ch\u1ee9ng m\u1edbi tr\u01b0\u1edbc khi x\u00e1c nh\u1eadn.', 'New amount replaces the old charge. Fresh evidence is required before confirmation.')}</small>
          {quote && issued && <p>{t('Xem tr\u01b0\u1edbc m\u1ee9c thay th\u1ebf', 'Preview replacement')}: {incident.violation?.rateBasisPoints ? `${incident.violation.rateBasisPoints / 100}%` : money(incident.fineAmount)} → {quote.chargeType === 'percentage' ? `${quote.rateBasisPoints / 100}%` : money(quote.amount)}</p>}
          <div className="violation-workflow__actions">
            {incident.escalation.nextTierAt && timing.expired && allowed.includes('recheck') && button('recheck', t('Xác nhận vẫn vi phạm và ghi nhận bậc phạt', 'Confirm continued violation & record tier'), () => onAction('recheck', { stillViolating: true }), true)}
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
          {stage === 2 && !timing.assessed && allowed.includes('recheck') && button('recheck', t('Xe vẫn đỗ sai', 'Confirm continued violation & record charge'), () => onAction('recheck', { stillViolating: true }), true)}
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
