import { useId, useState } from 'react';
import { Calculator, Plus, Trash2 } from 'lucide-react';
import AdminSelect from '../Admin/AdminSelect';
import { useLanguage } from '../../i18n/hooks/useLanguage';
import { createDefaultEarlyArrivalRule, validateEarlyArrivalRule } from '../../utils/earlyArrivalPolicy';
import './earlyArrivalRule.css';

export default function EarlyArrivalRuleEditor({ value, onChange, readOnly = false }) {
  const { language } = useLanguage();
  const vi = language === 'vi';
  const id = useId();
  const [unit, setUnit] = useState(1);
  const rule = value || createDefaultEarlyArrivalRule();
  const valid = validateEarlyArrivalRule(rule);
  const update = (patch) => onChange?.({ ...rule, ...patch });
  const updateTier = (index, patch) => update({ tiers: rule.tiers.map((tier, i) => i === index ? { ...tier, ...patch } : tier) });
  const timeValue = (raw) => raw === '' ? '' : Math.round(Number(raw) * unit);
  const money = (amount) => new Intl.NumberFormat(vi ? 'vi-VN' : 'en-US', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(amount);
  const addTier = () => {
    const tiers = [...rule.tiers];
    tiers.splice(tiers.length - 1, 0, { upToMinutes: Number(tiers.at(-2)?.upToMinutes ?? rule.graceMinutes) + 30, feeType: 'percent', value: 0 });
    update({ tiers });
  };
  const field = (label, input, suffix) => <label className="early-rule-field"><span>{label}</span><div className="early-rule-input">{input}{suffix && <span className="early-rule-suffix">{suffix}</span>}</div></label>;
  return (
    <div className="early-rule-shell"><div className="early-rule-layout">
      <section className="early-rule-editor" aria-labelledby={id + '-title'}>
        <header>
          <h3 id={id + '-title'}>{vi ? 'Quy tắc phụ thu đến sớm' : 'Executable early arrival rules'}</h3>
          <p>{vi ? 'Cấu hình thời gian và phụ thu booking. Lưu cùng nội dung chính sách và xem ví dụ trước khi xuất bản.' : 'These values drive early booking surcharges. Save them with the policy text and review the examples before publishing.'}</p>
        </header>
        <div className="early-rule-toolbar">
          <h4>{vi ? 'Các mức phụ thu' : 'Early arrival tiers'}</h4>
          {!readOnly && <div className="early-rule-actions">
            <AdminSelect ariaLabel={vi ? 'Đơn vị thời gian' : 'Time unit'} icon={null} value={unit} onChange={setUnit} options={[{ value: 1, label: vi ? 'Phút' : 'Minutes' }, { value: 60, label: vi ? 'Giờ' : 'Hours' }]} menuAnchor="bottom start" className="early-rule-unit" menuClassName="!min-w-[150px]" buttonClassName="!h-8 !text-xs !px-3" />
            <button type="button" onClick={addTier} disabled={rule.tiers.length >= 20}><Plus size={14} />{vi ? 'Thêm mức' : 'Add tier'}</button>
          </div>}
        </div>
        <p className="early-rule-hint">{vi ? 'Các mốc tăng dần sau khoảng miễn phí. Mức cuối áp dụng cho toàn bộ thời gian còn lại.' : 'Thresholds increase after the free period. The last tier covers all remaining arrival times.'}</p>
        <div className="early-rule-tiers">
          {rule.tiers.map((tier, index) => <div key={index} className="early-rule-tier">
            {field(vi ? 'Đến sớm tối đa' : 'Early arrival, up to', tier.upToMinutes === null
              ? <input aria-label={vi ? 'Mức không giới hạn' : 'Unlimited tier'} value={vi ? 'Không giới hạn' : 'Unlimited'} readOnly />
              : <input aria-label={(vi ? 'Mốc thời gian ' : 'Time threshold ') + (index + 1)} type="number" min="0" step={1 / unit} disabled={readOnly} value={tier.upToMinutes === '' ? '' : tier.upToMinutes / unit} onChange={(e) => updateTier(index, { upToMinutes: timeValue(e.target.value) })} />, tier.upToMinutes === null ? null : unit === 1 ? 'min' : 'h')}
            {field(vi ? 'Cách tính phí' : 'Fee type', <AdminSelect ariaLabel={vi ? 'Cách tính phí' : 'Fee type'} icon={null} disabled={readOnly} value={tier.feeType} onChange={(feeType) => updateTier(index, { feeType, value: feeType === 'free' ? 0 : tier.value })} options={[{ value: 'free', label: vi ? 'Miễn phí' : 'Free' }, { value: 'percent', label: vi ? 'Phần trăm' : 'Percentage' }, { value: 'fixed', label: vi ? 'Cố định' : 'Fixed amount' }]} menuAnchor="bottom start" className="w-full" menuClassName="!min-w-[190px]" buttonClassName="!h-10 !rounded-[13px] !bg-black !px-3 !text-xs" />)}
            {field(vi ? 'Mức phụ thu' : 'Surcharge', <input aria-label={(vi ? 'Mức phụ thu ' : 'Fee amount ') + (index + 1)} type="number" min="0" max={tier.feeType === 'percent' ? 100 : 100000000} disabled={readOnly || tier.feeType === 'free'} value={tier.value} onChange={(e) => updateTier(index, { value: e.target.value === '' ? '' : Number(e.target.value) })} />, tier.feeType === 'percent' ? '%' : 'VND')}
            {!readOnly && <button type="button" className="early-rule-delete" disabled={tier.upToMinutes === null} aria-label={(vi ? 'Xóa mức ' : 'Remove tier ') + (index + 1)} onClick={() => update({ tiers: rule.tiers.filter((_, i) => i !== index) })}><Trash2 size={15} /></button>}
          </div>)}
        </div>
        <div className="early-rule-settings">
          {field(vi ? 'Khoảng đến sớm miễn phí' : 'Free early entry', <input type="number" min="0" max={1440 / unit} step={1 / unit} disabled={readOnly} value={rule.graceMinutes === '' ? '' : rule.graceMinutes / unit} onChange={(e) => update({ graceMinutes: timeValue(e.target.value) })} />, unit === 1 ? 'min' : 'h')}
          {field(vi ? 'Bước làm tròn tiền' : 'Rounding step', <input type="number" min="1" max="100000" step="1" disabled={readOnly} value={rule.roundingStep} onChange={(e) => update({ roundingStep: e.target.value === '' ? '' : Number(e.target.value) })} />, 'VND')}
        </div>
        {!valid && <p role="alert" className="early-rule-error">{vi ? 'Kiểm tra mốc thời gian tăng dần, phần trăm 0-100 và số tiền hợp lệ.' : 'Check increasing thresholds, percentages from 0-100 and valid fee amounts.'}</p>}
      </section>
      <aside className="early-rule-preview" aria-labelledby={id + '-preview'}>
        <h3 id={id + '-preview'}><Calculator size={17} />{vi ? 'Xem trước quy tắc' : 'Rule preview'}</h3>
        <h4>{vi ? 'Ví dụ phụ thu đến sớm' : 'Early arrival example'}</h4>
        <p>{vi ? 'Dựa trên 120.000 VND giá đỗ khoảng đến sớm.' : 'Based on 120,000 VND parking for the early arrival period.'}</p>
        {valid ? <div className="early-rule-examples">
          <div><span>≤ {rule.graceMinutes} min</span><strong>{vi ? 'Miễn phí' : 'Free'} · {money(0)}</strong></div>
          {rule.tiers.map((tier, index) => {
            const lower = index ? rule.tiers[index - 1].upToMinutes : rule.graceMinutes;
            const raw = tier.feeType === 'fixed' ? tier.value : tier.feeType === 'percent' ? 120000 * tier.value / 100 : 0;
            const amount = Math.round(raw / rule.roundingStep) * rule.roundingStep;
            return <div key={index}><span>{tier.upToMinutes === null ? '> ' + lower : '> ' + lower + '-' + tier.upToMinutes} min</span><strong>{tier.feeType === 'percent' ? tier.value + '% · ' : ''}{money(amount)}</strong></div>;
          })}
        </div> : <p className="early-rule-error">{vi ? 'Hoàn thiện cấu hình để xem ví dụ.' : 'Complete valid rules to see the preview.'}</p>}
        <div className="early-rule-preview-note"><h4>{vi ? 'Thu phí khi checkout' : 'Settled at checkout'}</h4><p>{vi ? 'Phí được khách xác nhận lúc vào bãi. Thay đổi chính sách không đổi phí của phiên đang đỗ.' : 'Guests confirm the fee at entry. Policy changes do not change the fee of an active session.'}</p><p>{vi ? 'Chỉ được vào ô khi ô khả dụng.' : 'Entry requires an available parking slot.'}</p></div>
      </aside>
    </div></div>
  );
}
