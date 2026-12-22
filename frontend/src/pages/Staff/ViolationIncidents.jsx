import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useLanguage } from "../../i18n/hooks/useLanguage";
import { violationRequest } from "../../services/violationIncidentService";
import ConfirmModal from "../../components/Admin/ConfirmModal";
import { violationLabel } from "../../utils/violationPresentation";
import ViolationNotifyModal from "./components/ViolationNotifyModal";
import StaffViolationWorkflow from "./components/StaffViolationWorkflow";
import ViolationRecordsPage from "../Violations/ViolationRecordsPage";
import { staffViolationTiming } from '../../utils/staffViolationTiming';
export default function ViolationIncidents(props) {
  if (!props.embedded && ['admin', 'customer'].includes(props.role)) return <ViolationRecordsPage role={props.role} />;
  return <StaffViolationIncidents {...props} />;
}
function StaffViolationIncidents({ role = "staff", embedded = false, incidentId, sourceLogId, sourceResolved = false, onUpdated, onAllowSlot }) {
  const { language } = useLanguage();
  const vi = language === "vi";
  const [params, setParams] = useSearchParams();
  const detailRequest = useRef(0);
  const mutation = useRef(false);
  const confirmationKey = useRef(null);
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pendingAction, setPendingAction] = useState(null);
  const feedbackRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [page, setPage] = useState(1);
  const [exceptionOnly, setExceptionOnly] = useState(role === "admin");
  const [violationType, setViolationType] = useState("WRONG_SLOT");
  const [channels, setChannels] = useState(["app"]);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const closeNotification = useCallback(() => setNotifyOpen(false), []);
  const load = useCallback(async () => {
    if (embedded) return;
    try {
      const data = await violationRequest(
        `?page=${page}&limit=20${exceptionOnly ? "&exceptions=true" : ""}`,
      );
      setItems(Array.isArray(data) ? data : data.items || []);
    } catch (e) {
      setError(e.message);
    }
  }, [page, exceptionOnly, embedded]);
  const open = useCallback(async (id) => {
    const sequence = ++detailRequest.current;
    setSelected(null);
    setQuote(null);
    setNote("");
    setSuccess("");
    setError("");
    try {
      const data = await violationRequest("/" + encodeURIComponent(id));
      if (sequence === detailRequest.current) setSelected(data);
    } catch (e) {
      if (sequence === detailRequest.current) setError(e.message);
    }
  }, []);
  const invalidateDetail = useCallback(() => {
    detailRequest.current++;
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const id = embedded ? incidentId : params.get("incidentId");
    if (id) void open(id);
    return invalidateDetail;
  }, [params, open, invalidateDetail, embedded, incidentId]);
  useEffect(() => {
    if (!embedded || !selected?._id || selected.active === false || !selected.correctionDeadline || (selected.violationId && !selected.escalation?.nextTierAt)) return;
    const timing = staffViolationTiming(selected);
    const remaining = timing.deadline ? new Date(timing.deadline).getTime() - timing.now : 0;
    if (remaining <= 0) return;
    const timer = setTimeout(() => { void open(selected._id); }, remaining + 250);
    return () => clearTimeout(timer);
  }, [embedded, selected, open]);
  useEffect(() => {
    if (!embedded || !selected?._id || sourceResolved) return;
    let disposed = false;
    const id = selected._id;
    const refresh = async () => {
      if (mutation.current || document.visibilityState === 'hidden') return;
      const sequence = detailRequest.current;
      try {
        const data = await violationRequest('/' + encodeURIComponent(id));
        if (!disposed && !mutation.current && sequence === detailRequest.current) setSelected(data);
      } catch (error) { if (!disposed) setError(error.message); }
    };
    const timer = setInterval(() => void refresh(), 5000);
    document.addEventListener('visibilitychange', refresh);
    return () => { disposed = true; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [embedded, selected?._id, sourceResolved]);
  useEffect(() => {
    if (error || success) feedbackRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [error, success]);
  async function action(name, payload = {}) {
    if (!selected || mutation.current) return;
    mutation.current = true;
    setBusy(true);
    setError("");
    setSuccess("");
    setPendingAction(name);
    const sequence = detailRequest.current;
    try {
      const confirming = name === "recheck" && payload.stillViolating;
      if (confirming) confirmationKey.current ||= crypto.randomUUID();
      const data = await violationRequest(`/${selected._id}/${confirming ? "confirm-continued" : name}`, {
        ...(confirming ? { idempotencyKey: confirmationKey.current } : {}),
        note,
        ...payload,
      });
      if (sequence !== detailRequest.current) return;
      if (name === "quote") setQuote(data);
      else {
        setSelected(data);
        setQuote(null);
        if (name === "recheck" && payload.stillViolating) {
          confirmationKey.current = null;
          setSuccess(data.violationId
            ? (vi ? "\u0110\u00e3 x\u00e1c nh\u1eadn v\u00e0 ghi nh\u1eadn m\u1ee9c ph\u1ea1t, thu khi checkout." : "Continued violation confirmed. The policy charge has been recorded for checkout.")
            : (vi ? "\u0110\u00e3 ghi nh\u1eadn c\u1ea3nh c\u00e1o; b\u1eadc n\u00e0y ch\u01b0a thu ti\u1ec1n." : "Warning recorded. No monetary charge applies at this tier."));
        }
        await load();
        onUpdated?.({ action: name, incidentId: selected._id });
      }
      return true;
    } catch (e) {
      if (sequence === detailRequest.current) setError(e.message);
      return false;
    } finally {
      mutation.current = false;
      setBusy(false);
      setPendingAction(null);
    }
  }
  const allowed = selected?.allowedActions || [];
  const refunded = Boolean(
    selected?.violation?.refundedAt ||
    selected?.refund ||
    selected?.violation?.refund,
  );
  async function pay() {
    if (!selected?.violationId || mutation.current || !allowed.includes("pay"))
      return;
    mutation.current = true;
    setBusy(true);
    try {
      const { apiFetch } = await import("../../services/api");
      const response = await apiFetch(
        "/violations/" +
          (selected.violationId._id || selected.violationId) +
          "/pay",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + localStorage.getItem("accessToken"),
          },
        },
      );
      if (!response.ok)
        throw new Error(response.data?.message || "Payment failed");
      await open(selected._id);
    } catch (e) {
      setError(e.message);
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }
  const readyForCitation = Boolean(selected?.correctionDeadline && new Date(selected.correctionDeadline) <= new Date()
    && selected.stillViolating && selected.recheckedAt && new Date(selected.recheckedAt) >= new Date(selected.correctionDeadline));
  const button = (name, text, payload) =>
    (!["quote", "issue"].includes(name) || readyForCitation) && (name !== "issue" || quote?.deferred || Number(quote?.amount ?? quote?.fineAmount ?? 0) >= 10000) && (allowed.includes(name) ||
      (name === "disputes" && allowed.includes("dispute"))) && (
      <button
        disabled={busy}
        type="button"
        className="min-h-11 rounded-lg border border-yellow-500/30 px-4 py-2 disabled:opacity-50"
        onClick={() =>
          embedded && name === "notify" ? setNotifyOpen(true) : ["issue", "exception"].includes(name)
            ? setConfirmation({ title: text, run: () => action(name, payload) })
            : action(name, payload)
        }
      >
        {pendingAction === name ? (vi ? "Đang xử lý…" : "Processing…") : text}
      </button>
    );
  const dialogs = (<>      {embedded && notifyOpen && selected && <ViolationNotifyModal logId={sourceLogId || selected.logId} incidentId={selected._id}
        onClose={closeNotification}
        onNotified={async () => {
          const data = await violationRequest("/" + encodeURIComponent(selected._id));
          setSelected(data);
          onUpdated?.({ action: "notify", incidentId: selected._id });
        }} />}
      <ConfirmModal
        isDestructive={role === "admin"}
        isOpen={Boolean(confirmation)}
        title={confirmation?.title || ""}
        message={
          vi
            ? "Xác nhận thao tác trên vụ việc đã chọn?"
            : "Confirm this action on the selected incident?"
        }
        onClose={() => setConfirmation(null)}
        onConfirm={() => {
          const run = confirmation?.run;
          setConfirmation(null);
          void run?.();
        }}
      /></>);
  if (embedded) return <>
    <StaffViolationWorkflow key={selected?._id || incidentId} incident={selected && sourceResolved ? { ...selected, active: false, status: 'corrected', allowedActions: [] } : selected} quote={quote}
      busy={busy} pendingAction={pendingAction} note={note} onNoteChange={setNote}
      error={error} success={success} feedbackRef={feedbackRef} language={language}
      onAction={action} onRefresh={() => open(incidentId)} onNotify={() => setNotifyOpen(true)}
      onAllowSlot={onAllowSlot}
      onIssue={() => setConfirmation({ title: vi ? 'Xác nhận lập biên bản' : 'Issue citation',
        run: () => action('issue', { revision: quote?.revision, idempotencyKey: crypto.randomUUID() }) })} />
    {dialogs}
  </>;

  return (
    <div className={embedded ? "min-w-0 space-y-4 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4 text-slate-100" : "min-h-full space-y-5 bg-[#0d0d0d] p-4 text-white sm:p-6"}>
      <h1 className="text-2xl font-bold">
        {embedded ? (vi ? "Theo dõi sau thông báo" : "Follow-up after warning") : (vi ? "Vi phạm đỗ xe" : "Parking violations")}
      </h1>
      {embedded && selected?.correctionDeadline && !selected.violationId && !readyForCitation && <p role="status" className="text-sm text-amber-200">
        {new Date(selected.correctionDeadline) > new Date()
          ? (vi ? "Đã thông báo. Đang chờ khách di chuyển xe; chưa được lập biên bản." : "Driver notified. Waiting for the correction deadline; citation is not available yet.")
          : (vi ? "Đã hết hạn khắc phục. Kiểm tra lại xe trước khi lập biên bản." : "Correction window ended. Recheck the vehicle before issuing a citation.")}
      </p>}
      {!selected && error && (
        <p
          ref={feedbackRef}
          role="alert"
          className="rounded border border-red-500/30 p-3 text-red-300"
        >
          {error}
        </p>
      )}
      <button type="button" disabled={busy} onClick={() => embedded ? open(incidentId) : load()}>
        {vi ? "Làm mới" : "Refresh"}
      </button>
      {role === "admin" && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={exceptionOnly}
            disabled={busy}
            onChange={(event) => {
              setExceptionOnly(event.target.checked);
              setPage(1);
            }}
          />
          {vi
            ? "Chỉ vụ việc đang chờ giải quyết ngoại lệ"
            : "Only open exceptions"}
        </label>
      )}
      <div className={embedded ? "min-w-0" : "grid gap-5 lg:grid-cols-2"}>
        {!embedded && <div className="space-y-3">
          {items.length === 0 && (
            <p>{vi ? "Chưa có vụ việc." : "No incidents."}</p>
          )}
          {items.map((item) => (
            <button
              disabled={busy}
              type="button"
              key={item._id}
              onClick={() => {
                setParams({ incidentId: item._id });
              }}
              className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-white/15 p-4 text-left"
            >
              <strong>{item.normalizedPlate}</strong>
              <span>
                {violationLabel(item.type, language)} ·{" "}
                {violationLabel(item.status, language)}
              </span>
              <span>{vi ? "Xem chi tiết" : "View details"} →</span>
            </button>
          ))}
        </div>}
        {selected && (
          <section className={embedded ? "min-w-0 space-y-4" : "min-w-0 space-y-4 rounded-xl border border-white/15 p-4"}>
            <h2 className="text-xl font-bold">{selected.normalizedPlate}</h2>
            <p>
              {violationLabel(selected.financialStatus || "NONE", language)} ·{" "}
              {Number(selected.fineAmount || 0).toLocaleString()} VND
            </p>
            {selected.policySnapshot && (
              <p className="text-sm text-gray-400">
                {vi ? "Chính sách áp dụng" : "Applied policy"}:{" "}
                {selected.policySnapshot.title} · v
                {selected.policySnapshot.versionNumber}
              </p>
            )}
            {selected.paymentDueAt && (
              <p>
                {vi ? "Hạn thanh toán" : "Payment deadline"}:{" "}
                {new Date(selected.paymentDueAt).toLocaleString()}
              </p>
            )}
            {selected.dispute?.message && (
              <div className="rounded-lg border border-white/15 p-3">
                <p className="font-semibold">
                  {vi ? "Giải trình" : "Explanation"} ·{" "}
                  {violationLabel(selected.dispute.status, language)}
                </p>
                <p className="mt-2 whitespace-pre-wrap break-words">
                  {selected.dispute.message}
                </p>
                {selected.dispute.note && (
                  <p className="mt-2 text-gray-400">{selected.dispute.note}</p>
                )}
              </div>
            )}
            {selected.refundRequiresReconciliation && role === "admin" && (
              <p className="rounded border border-amber-500/30 p-3 text-amber-300">
                {vi ? "Khoản thu tại quầy/PayOS cần đối soát và hoàn theo phương thức gốc." : "Counter/PayOS payments require reconciliation and a refund through the original payment method."}
              </p>
            )}
            {selected.paymentInProgress && (
              <p className="rounded border border-amber-500/30 p-3 text-amber-300">
                {vi ? "Khoản này đang chờ thanh toán tại cổng. Hoàn tất hoặc xác nhận hủy giao dịch trước khi xử lý tiếp." : "A gate payment is in progress. Complete or confirm cancellation of that payment before continuing."}
              </p>
            )}
            {refunded && (
              <p
                role="status"
                className="rounded border border-green-500/30 p-3 text-green-300"
              >
                {vi
                  ? "Đã hoàn tiền. Lịch sử thanh toán gốc được giữ nguyên."
                  : "Refunded. Original payment history is preserved."}
              </p>
            )}
            {!embedded && selected.evidenceImages?.map((url, index) => (
              <a key={url} href={url} target="_blank" rel="noreferrer">
                <img
                  src={url}
                  alt={(vi ? "Bằng chứng " : "Evidence ") + (index + 1)}
                  className="max-h-60 w-full object-contain"
                />
              </a>
            ))}
            <p>
              {violationLabel(selected.type, language)} ·{" "}
              {violationLabel(selected.status, language)}
            </p>
            <p>
              {vi ? "Ô được cấp / ô thực tế" : "Assigned / actual slot"}:{" "}
              {selected.expectedSlot || "—"} / {selected.actualSlot || "—"}
            </p>
            {selected.correctionDeadline && (
              <p>
                {vi ? "Hạn khắc phục" : "Correction deadline"}:{" "}
                {new Date(selected.correctionDeadline).toLocaleString()}
              </p>
            )}
            <p>
              {vi
                ? "Thanh toán và khắc phục được theo dõi riêng."
                : "Payment and correction are tracked separately."}
            </p>
            {role === "staff" && allowed.includes("verify") && (
              <label className="block">
                {vi ? "Loại vi phạm" : "Violation type"}
                <select
                  value={violationType}
                  onChange={(event) => setViolationType(event.target.value)}
                  className="block w-full rounded border border-white/20 bg-black p-3"
                >
                  {[
                    "WRONG_SLOT",
                    "RESTRICTED_SLOT",
                    "DOUBLE_PARKING",
                    "BLOCKED_ACCESS",
                  ].map((code) => (
                    <option key={code} value={code}>
                      {violationLabel(code, language)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block">
              {vi ? "Ghi chú / giải trình" : "Note / explanation"}
              <textarea
                className="mt-2 w-full rounded-lg border border-white/20 bg-black p-3"
                disabled={busy}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            {!embedded && role === "staff" && allowed.includes("notify") && (
              <fieldset className="flex flex-wrap gap-4">
                <legend className="mb-2 text-sm">
                  {vi ? "Kênh nhắc nhở" : "Warning channels"}
                </legend>
                {[
                  ["app", "App"],
                  ["email", "Email"],
                  ["telegram", "Telegram"],
                ].map(([code, label]) => (
                  <label
                    key={code}
                    className="inline-flex min-h-11 items-center gap-2"
                  >
                    <input
                      type="checkbox"
                      checked={channels.includes(code)}
                      disabled={busy}
                      onChange={(event) =>
                        setChannels((current) =>
                          event.target.checked
                            ? [...current, code]
                            : current.filter((value) => value !== code),
                        )
                      }
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="flex flex-wrap gap-2">
              {role === "staff" && (
                <>
                  {button("verify", vi ? "Xác minh" : "Verify", {
                    type: violationType,
                  })}
                  {button("notify", vi ? "Gửi nhắc" : "Send reminder", {
                    channels,
                    ...(note.trim() ? { message: note } : {}),
                    idempotencyKey: crypto.randomUUID(),
                  })}
                  {button("recheck", vi ? "Vẫn đỗ sai" : "Still violating", {
                    stillViolating: true,
                  })}
                  {button(
                    "contact",
                    vi
                      ? "Ghi nhận đã liên hệ trực tiếp"
                      : "Record direct contact",
                  )}
                  {button("correct", vi ? "Đã khắc phục" : "Corrected")}
                  {button("dismiss", vi ? "Bác bỏ cảnh báo" : "Dismiss")}
                  {button("quote", vi ? "Xem mức áp dụng" : "Calculate amount")}
                  {quote && (
                    <>
                      <p className="w-full">
                        {Number(
                          quote.amount ?? quote.fineAmount ?? 0,
                        ).toLocaleString()}{" "}
                        VND
                      </p>
                      {Number(quote.amount ?? quote.fineAmount ?? 0) === 0 && <p className="w-full text-amber-200">{vi ? "Bậc áp dụng chỉ cảnh cáo, không tạo khoản thu tiền." : "This policy tier is warning only; no monetary citation will be created."}</p>}
                      {button("issue", vi ? "Lập biên bản" : "Issue citation", {
                        revision: quote.revision,
                        idempotencyKey: crypto.randomUUID(),
                      })}
                    </>
                  )}
                </>
              )}
              {role === "customer" &&
                allowed.includes("pay") &&
                !refunded &&
                selected.financialStatus === "PENDING" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setConfirmation({
                        title: vi ? "Thanh toán bằng ví" : "Pay with wallet",
                        run: pay,
                      })
                    }
                    className="min-h-11 rounded border border-yellow-500 px-4"
                  >
                    {vi ? "Thanh toán bằng ví" : "Pay with wallet"}
                  </button>
                )}
              {role === "customer" &&
                button(
                  "disputes",
                  vi ? "Gửi giải trình" : "Submit explanation",
                  { message: note },
                )}
              {role === "admin" && (
                <>
                  {button("exception", vi ? "Giữ nguyên khoản thu" : "Uphold", {
                    decision: "uphold",
                  })}
                  {selected.financialStatus === "PENDING" &&
                    button(
                      "exception",
                      vi ? "Hủy khoản thu" : "Cancel charge",
                      {
                        decision: "cancel",
                      },
                    )}
                  {selected.financialStatus === "PAID" &&
                    !refunded &&
                    allowed.includes("refund") && (
                      <button
                        type="button"
                        className="min-h-11 rounded-lg border border-yellow-500/30 px-4 py-2 disabled:opacity-50"
                        disabled={busy || !note.trim()}
                        onClick={() =>
                          setConfirmation({
                            title: vi ? "Hoàn tiền đã thu" : "Refund payment",
                            run: () =>
                              action("exception", { decision: "refund" }),
                          })
                        }
                      >
                        {vi ? "Hoàn tiền đã thu" : "Refund payment"}
                      </button>
                    )}
                </>
              )}
            </div>
            {(error || success) && <p ref={feedbackRef} role={error ? "alert" : "status"}
              className={`rounded-lg border p-3 text-sm ${error ? "border-red-500/30 text-red-300" : "border-emerald-500/30 text-emerald-300"}`}>
              {error || success}
            </p>}
          </section>
        )}
      </div>
      {!embedded && <nav
        className="flex flex-wrap items-center gap-3"
        aria-label={vi ? "Phân trang vụ việc" : "Incident pagination"}
      >
        <button
          className="min-h-11 rounded border border-white/20 px-3 disabled:opacity-50"
          type="button"
          disabled={busy || page === 1}
          onClick={() => setPage((value) => value - 1)}
        >
          {vi ? "Trước" : "Previous"}
        </button>
        <span>{page}</span>
        <button
          className="min-h-11 rounded border border-white/20 px-3 disabled:opacity-50"
          type="button"
          disabled={busy || items.length < 20}
          onClick={() => setPage((value) => value + 1)}
        >
          {vi ? "Sau" : "Next"}
        </button>
      </nav>}
      {dialogs}
    </div>
  );
}
