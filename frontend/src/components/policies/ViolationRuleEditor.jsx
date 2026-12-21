import { useId } from "react";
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
        <input type="number" min={min} max={max} step="1" required value={current} readOnly={readOnly} disabled={disabled}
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
                    onClick={() => updateType(index, { tiers: [...type.tiers, { fromOccurrence: Number(type.tiers.at(-1)?.fromOccurrence || 1) + 1, amount: 0 }] })}>
                    <Plus size={14} aria-hidden="true" />{vi ? "Thêm bậc" : "Add tier"}
                  </button>
                </div>
              </div>
              <p className="early-rule-hint">{vi ? "Các mốc tăng dần từ lần 1. Mức cuối áp dụng cho các lần tiếp theo; 0 VND là chỉ cảnh cáo."
                : "Occurrences start at 1 and increase. The last tier applies to later occurrences; 0 VND means warning only."}</p>
              <div className="early-rule-tiers">
                {type.tiers.map((tier, tierIndex) => (
                  <div key={tierIndex} className="early-rule-tier violation-rule-tier">
                    {field(vi ? "Từ lần vi phạm" : "From occurrence", tier.fromOccurrence,
                      fromOccurrence => updateType(index, { tiers: type.tiers.map((entry, i) => i === tierIndex ? { ...entry, fromOccurrence } : entry) }), "", 1, 10000, tierIndex === 0)}
                    <div className="early-rule-field"><span>{vi ? "Hình thức áp dụng" : "Charge type"}</span>
                      <div className="early-rule-input">
                        <AdminSelect ariaLabel={vi ? "Hình thức áp dụng" : "Charge type"} icon={null}
                          value={tier.amount === 0 ? "warning" : "fixed"}
                          onChange={chargeType => updateType(index, { tiers: type.tiers.map((entry, i) => i === tierIndex
                            ? { ...entry, amount: chargeType === "warning" ? 0 : Math.max(10000, Number(entry.amount) || 0) }
                            : entry) })}
                          options={[
                            { value: "warning", label: vi ? "Chỉ cảnh cáo" : "Warning only" },
                            { value: "fixed", label: vi ? "Số tiền cố định" : "Fixed amount" },
                          ]}
                          menuAnchor="bottom start" className="w-full violation-rule-select" menuClassName="!min-w-[190px]"
                          buttonClassName="!h-10 !rounded-[13px] !bg-black !px-3 !text-xs" />
                      </div>
                    </div>
                    {field(vi ? "Mức thu" : "Charge", tier.amount,
                      amount => updateType(index, { tiers: type.tiers.map((entry, i) => i === tierIndex ? { ...entry, amount: amount === 0 ? "" : amount } : entry) }), "VND", tier.amount === 0 ? 0 : 10000, 50000000, false, tier.amount === 0)}
                    <button type="button" className="early-rule-delete" disabled={tierIndex === 0}
                      aria-label={`${vi ? "Xóa bậc" : "Remove tier"} ${tierIndex + 1}: ${violationLabel(type.code, language)}`}
                      onClick={() => updateType(index, { tiers: type.tiers.filter((_, i) => i !== tierIndex) })}>
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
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
            {field(vi ? "Tái phạm trong" : "Repeat window", rule.repeatLookbackDays,
              repeatLookbackDays => onChange({ ...rule, repeatLookbackDays }), vi ? "ngày" : "days", 1, 3650)}
            {field(vi ? "Độ mới bằng chứng tối đa" : "Evidence max age", rule.evidenceMaxAgeMinutes,
              evidenceMaxAgeMinutes => onChange({ ...rule, evidenceMaxAgeMinutes }), vi ? "phút" : "min", 1, 60)}
          </div>
          <p>{vi ? "Mức có thu từ 10.000 VND. Staff xác minh và kiểm tra lại trước khi lập biên bản; mức thu được tính theo chính sách."
            : "Paid charges start at 10,000 VND. Staff verifies and rechecks before issuing a citation; amounts follow the policy."}</p>
        </footer>
      </section>
    </div></div>
  );
}
