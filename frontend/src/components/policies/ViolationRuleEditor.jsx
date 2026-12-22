import { useId } from "react";
import PackageViolationCharges from './PackageViolationCharges';
import { Plus, Trash2 } from "lucide-react";
import AdminSelect from "../Admin/AdminSelect";
import { useLanguage } from "../../i18n/hooks/useLanguage";
import { defaultViolationRule } from "../../utils/violationRule";
import { violationLabel } from "../../utils/violationPresentation";
import "./earlyArrivalRule.css";
import "./violationRule.css";

export default function ViolationRuleEditor({ value, onChange }) {
  const id = useId();
  const { language } = useLanguage();
  const vi = language === "vi";
  const rule = value || defaultViolationRule();
  const updateType = (index, patch) => onChange({ ...rule,
    types: rule.types.map((type, i) => i === index ? { ...type, ...patch } : type),
  });
  const field = (label, current, change, unit, min = 0, max, readOnly = false, disabled = false) => (
    <label className="early-rule-field"><span>{label}</span>
      <div className="early-rule-input">
        <input type="number" min={min} max={max} step={unit === "%" ? "0.01" : "1"} required value={current} readOnly={readOnly} disabled={disabled}
          onChange={event => change(event.target.value === "" ? "" : Number(event.target.value))} />
        {unit && <span className="early-rule-suffix">{unit}</span>}
      </div>
    </label>
  );
  return (
    <div className="early-rule-shell"><div className="early-rule-layout violation-rule-layout">
      <section className="early-rule-editor" aria-labelledby={`${id}-title`}>
        <header>
          <h3 id={`${id}-title`}>{vi ? "Quy tắc xử lý vi phạm" : "Executable parking violation rules"}</h3>
          <p>{vi ? "Cấu hình thời gian khắc phục và mức thu theo từng lần vi phạm. Lưu cùng nội dung chính sách và xuất bản để áp dụng."
            : "Set correction windows and charges by occurrence. Save these rules with the policy text and publish to apply."}</p>
        </header>
        <div className="violation-rule-types">
          {rule.types.map((type, index) => (
            <section key={type.code} className="violation-rule-type" aria-labelledby={`${id}-${type.code}`}>
              <div className="early-rule-toolbar">
                <h4 id={`${id}-${type.code}`}>{violationLabel(type.code, language)}</h4>
                <div className="early-rule-actions">
                  <button type="button" disabled={type.tiers.length >= 20}
                    aria-label={`${vi ? "Thêm bậc" : "Add tier"}: ${violationLabel(type.code, language)}`}
                    onClick={() => updateType(index, { tiers: [...type.tiers, { ...(type.tierMode === "elapsed_time" ? { afterMinutes: Number(type.tiers.at(-1)?.afterMinutes || 0) + 10 } : { fromOccurrence: Number(type.tiers.at(-1)?.fromOccurrence || 1) + 1 }), ...(type.packageVehicleMode === 'custom' ? { packageCharge: { ...type.tiers.at(-1)?.packageCharge } } : {}), ...(type.tiers.at(-1)?.chargeType === "percentage" ? { chargeType: "percentage", rateBasisPoints: type.tiers.at(-1).rateBasisPoints } : { amount: type.tiers.at(-1)?.amount || 0 }) }] })}>
                    <Plus size={14} aria-hidden="true" />{vi ? "Thêm bậc" : "Add tier"}
                  </button>
                </div>
              </div>
              {type.tierMode !== "elapsed_time" && <button type="button" className="violation-rule-convert" onClick={() => updateType(index, { tierMode: "elapsed_time", tiers: type.tiers.map((tier, i) => { const charge = { ...tier }; delete charge.fromOccurrence; return { ...charge, afterMinutes: i * 10 }; }) })}>{vi ? "Chuy\u1ec3n b\u1ea3n nh\u00e1p sang b\u1eadc theo th\u1eddi gian" : "Convert draft to time-based tiers"}</button>}
              {type.tierMode === "elapsed_time" && <p>{vi ? "S\u1ed1 ph\u00fat sau h\u1ea1n kh\u1eafc ph\u1ee5c. B\u1eadc m\u1edbi thay m\u1ee9c c\u0169; b\u1eadc cu\u1ed1i l\u00e0 tr\u1ea7n." : "Minutes after correction deadline. The new tier replaces the old amount; the final tier is the cap."}</p>}
              <p hidden={type.tierMode === "elapsed_time"} className="early-rule-hint">{vi ? "Các mốc tăng dần từ lần 1. Mức cuối áp dụng cho các lần tiếp theo; 0 VND là chỉ cảnh cáo."
                : "Occurrences start at 1 and increase. The last tier applies to later occurrences; 0 VND means warning only."}</p>
              <div className="early-rule-tiers">
                {type.tiers.map((tier, tierIndex) => (
                  <div key={tierIndex} className="early-rule-tier violation-rule-tier">
                    {field(type.tierMode === "elapsed_time" ? (vi ? "Sau h\u1ea1n kh\u1eafc ph\u1ee5c" : "After correction deadline") : (vi ? "From occurrence" : "From occurrence"), type.tierMode === "elapsed_time" ? tier.afterMinutes : tier.fromOccurrence,
                      value => updateType(index, { tiers: type.tiers.map((entry, i) => i === tierIndex ? { ...entry, [type.tierMode === "elapsed_time" ? "afterMinutes" : "fromOccurrence"]: value } : entry) }), type.tierMode === "elapsed_time" ? "min" : "", type.tierMode === "elapsed_time" ? 0 : 1, 10000, tierIndex === 0)}
                    <div className="early-rule-field"><span>{vi ? "Hình thức áp dụng" : "Charge type"}</span>
                      <div className="early-rule-input">
                        <AdminSelect ariaLabel={vi ? "Hình thức áp dụng" : "Charge type"} icon={null}
                          value={tier.chargeType === "percentage" ? "percentage" : tier.amount === 0 ? "warning" : "fixed"}
                          onChange={chargeType => updateType(index, { tiers: type.tiers.map((entry, i) => i === tierIndex
                            ? chargeType === "percentage" ? { ...(type.tierMode === "elapsed_time" ? { afterMinutes: entry.afterMinutes } : { fromOccurrence: entry.fromOccurrence }), ...(entry.packageCharge ? { packageCharge: entry.packageCharge } : {}), chargeType, rateBasisPoints: entry.rateBasisPoints || 1000 } : { ...(type.tierMode === "elapsed_time" ? { afterMinutes: entry.afterMinutes } : { fromOccurrence: entry.fromOccurrence }), ...(entry.packageCharge ? { packageCharge: entry.packageCharge } : {}), amount: chargeType === "warning" ? 0 : Math.max(10000, Number(entry.amount) || 0) }
                            : entry) })}
                          options={[
                            { value: "percentage", label: vi ? "Phần trăm phí gửi xe" : "Percentage of parking fee" },
                            { value: "warning", label: vi ? "Chỉ cảnh cáo" : "Warning only" },
                            { value: "fixed", label: vi ? "Số tiền cố định" : "Fixed amount" },
                          ]}
                          menuAnchor="bottom start" className="w-full violation-rule-select" menuClassName="!min-w-[190px]"
                          buttonClassName="!h-10 !rounded-[13px] !bg-black !px-3 !text-xs" />
                      </div>
                    </div>
                    {tier.chargeType === "percentage" ? <div>{field(vi ? "Tỷ lệ" : "Percentage", tier.rateBasisPoints === "" ? "" : tier.rateBasisPoints / 100,
                      rate => updateType(index, { tiers: type.tiers.map((entry, i) => i === tierIndex ? { ...entry, rateBasisPoints: rate === "" ? "" : Math.round(rate * 100) } : entry) }), "%", 0.01, 100)}
                      <small>{vi ? "Tính khi checkout, trên phí gửi xe thuần." : "Calculated at checkout on the net parking fee."}</small></div>
                      : field(vi ? "Mức thu" : "Charge", tier.amount,
                      amount => updateType(index, { tiers: type.tiers.map((entry, i) => i === tierIndex ? { ...entry, amount: amount === 0 ? "" : amount } : entry) }), "VND", tier.amount === 0 ? 0 : 10000, 50000000, false, tier.amount === 0)}
                    <button type="button" className="early-rule-delete" disabled={tierIndex === 0}
                      aria-label={`${vi ? "Xóa bậc" : "Remove tier"} ${tierIndex + 1}: ${violationLabel(type.code, language)}`}
                      onClick={() => updateType(index, { tiers: type.tiers.filter((_, i) => i !== tierIndex) })}>
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
              <PackageViolationCharges type={type} vi={vi} onChange={nextType => onChange({ ...rule, schemaVersion: 2,
                types: rule.types.map((entry, i) => i === index ? nextType : entry) })} />
              <div className="early-rule-settings violation-rule-timing">
                {field(vi ? "Khoảng đệm trước xác minh" : "Grace before verification", type.gracePeriodMinutes,
                  gracePeriodMinutes => updateType(index, { gracePeriodMinutes }), vi ? "phút" : "min", 0, 1440)}
                {field(vi ? "Khắc phục sau khi nhắc" : "Correct after warning", type.correctionWindowMinutes,
                  correctionWindowMinutes => updateType(index, { correctionWindowMinutes }), vi ? "phút" : "min", 0, 1440)}
              </div>
            </section>
          ))}
        </div>
        <footer className="violation-rule-footer">
          <h4>{vi ? "Thiết lập chung" : "General settings"}</h4>
          <div className="early-rule-settings violation-rule-general">
            {field(vi ? "Thời hạn thanh toán" : "Payment window", rule.paymentWindowHours,
              paymentWindowHours => onChange({ ...rule, paymentWindowHours }), vi ? "giờ" : "hrs", 1, 8760)}
            {rule.types.some(type => type.tierMode !== "elapsed_time") && <div>{field(vi ? "Tái phạm trong" : "Repeat window", rule.repeatLookbackDays,
              repeatLookbackDays => onChange({ ...rule, repeatLookbackDays }), vi ? "ngày" : "days", 1, 3650)}</div>}
            {field(vi ? "Độ mới bằng chứng tối đa" : "Evidence max age", rule.evidenceMaxAgeMinutes,
              evidenceMaxAgeMinutes => onChange({ ...rule, evidenceMaxAgeMinutes }), vi ? "phút" : "min", 1, 60)}
          </div>
          <p>{vi ? "Khoản cố định tối thiểu 10.000 VND. Khoản phần trăm tính khi checkout và không tự nâng lên mức tối thiểu đó." : "Fixed charges start at 10,000 VND. Percentage charges use the net parking fee at checkout and are not raised to that minimum."}</p>
        </footer>
      </section>
    </div></div>
  );
}
