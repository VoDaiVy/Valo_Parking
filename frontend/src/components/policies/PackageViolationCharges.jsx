import AdminSelect from '../Admin/AdminSelect';
import { BadgeCheck, Info } from 'lucide-react';
import './violationRule.css';

export default function PackageViolationCharges({ type, onChange, vi }) {
  const custom = type.packageVehicleMode === 'custom';
  const update = (index, charge) => onChange({ ...type,
    tiers: type.tiers.map((tier, i) => i === index ? { ...tier, packageCharge: charge } : tier) });
  return <section className="package-violation">
    <div className="package-violation__header">
      <div className="package-violation__heading">
        <span className="package-violation__icon"><BadgeCheck size={19} aria-hidden="true" /></span>
        <div><h5>{vi ? 'Xe mua gói' : 'Package vehicles'}</h5>
          <p>{vi ? 'Chọn mức phạt áp dụng cho phiên gửi xe theo gói.' : 'Choose how violations apply to package parking sessions.'}</p>
        </div>
      </div>
      <span className="package-violation__badge">{custom ? (vi ? 'Mức riêng' : 'Custom charges') : (vi ? 'Theo mức chung' : 'Standard charges')}</span>
    </div>
    <div className="package-violation__mode">
      <span className="package-violation__label">{vi ? 'Cách áp dụng' : 'Charge settings'}</span>
    <AdminSelect ariaLabel={vi ? 'Mức áp dụng cho xe mua gói' : 'Package vehicle charges'}
      icon={null} className="package-violation__select" buttonClassName="package-violation__select-button" menuAnchor="bottom start"
      value={custom ? 'custom' : 'inherit'} onChange={mode => onChange({ ...type, packageVehicleMode: mode,
        tiers: type.tiers.map(tier => {
          const { packageCharge, ...standard } = tier;
          return mode === 'custom' ? { ...standard, packageCharge: packageCharge || { amount: 0 } } : standard;
        }) })}
      options={[{ value: 'inherit', label: vi ? 'Dùng mức thông thường (cách tính cũ)' : 'Use standard charges (legacy basis)' },
        { value: 'custom', label: vi ? 'Cấu hình riêng cho xe mua gói' : 'Configure package charges' }]} />
    </div>
    <div className="package-violation__note"><Info size={16} aria-hidden="true" /><p>{custom
      ? (vi ? 'Phạt % tính trên phí bảng giá toàn lượt gửi trước quyền lợi gói. Phí gửi xe phải trả vẫn theo gói.'
        : 'Percentages use the whole-visit tariff before package benefits. Parking fees still follow package coverage.')
      : (vi ? 'Dùng các mức phạt phía trên. Khoản % giữ cách tính trên phí gửi xe thuần sau quyền lợi gói.'
        : 'Uses the standard tiers above. Percentages retain the net parking fee basis after package benefits.')}</p></div>
    {custom && <div className="package-violation__tiers">{type.tiers.map((tier, index) => {
      const charge = tier.packageCharge || { amount: 0 };
      const kind = charge.chargeType === 'percentage' ? 'percentage' : charge.amount === 0 ? 'warning' : 'fixed';
      return <div key={index} className="package-violation__tier">
        <div className="package-violation__threshold">
          <span className="package-violation__number">{index + 1}</span>
          <div><strong>{vi ? 'Bậc' : 'Tier'} {index + 1}</strong>
            <span>{type.tierMode === 'elapsed_time'
              ? tier.afterMinutes === 0 ? (vi ? 'Ngay khi hết hạn khắc phục' : 'At correction deadline')
                : `${vi ? 'Sau hạn khắc phục' : 'After deadline'} +${tier.afterMinutes} ${vi ? 'phút' : 'min'}`
              : `${vi ? 'Từ lần vi phạm' : 'From occurrence'} ${tier.fromOccurrence}`}</span>
          </div>
        </div>
        <div className="early-rule-field package-violation__kind"><span>{vi ? 'Hình thức xử lý' : 'Charge type'}</span>
        <AdminSelect ariaLabel={`${vi ? 'Hình thức xe gói bậc' : 'Package charge tier'} ${index + 1}`} value={kind}
          icon={null} className="package-violation__select" buttonClassName="package-violation__select-button" menuAnchor="bottom start"
          onChange={value => update(index, value === 'percentage' ? { chargeType: value, rateBasisPoints: '', percentageBase: 'NORMAL_TARIFF_PRE_PACKAGE' }
            : { amount: value === 'warning' ? 0 : '' })}
          options={[{ value: 'warning', label: vi ? 'Chỉ cảnh cáo' : 'Warning only' }, { value: 'fixed', label: vi ? 'Số tiền cố định' : 'Fixed amount' }, { value: 'percentage', label: vi ? 'Phần trăm phí trước gói' : 'Percentage before benefits' }]} />
        </div>
        {kind === 'warning' ? <div className="package-violation__warning"><span className="package-violation__label">{vi ? 'Mức thu' : 'Charge'}</span>
          <div><BadgeCheck size={15} aria-hidden="true" /><span>{vi ? 'Không thu tiền' : 'No charge'}</span></div>
        </div> : <label className="early-rule-field package-violation__amount"><span>{kind === 'percentage' ? (vi ? 'Tỷ lệ áp dụng' : 'Percentage') : (vi ? 'Mức phạt' : 'Charge amount')}</span>
          <div className="early-rule-input"><input type="number" required
            aria-label={`${vi ? 'Mức phạt xe gói bậc' : 'Package charge amount tier'} ${index + 1}`}
            placeholder={kind === 'percentage' ? (vi ? 'Nhập tỷ lệ' : 'Enter rate') : (vi ? 'Nhập số tiền' : 'Enter amount')}
            min={kind === 'percentage' ? 0.01 : 10000} max={kind === 'percentage' ? 100 : 50000000} step={kind === 'percentage' ? 0.01 : 1}
            value={kind === 'percentage' ? (charge.rateBasisPoints === '' ? '' : charge.rateBasisPoints / 100) : charge.amount}
            onChange={event => update(index, kind === 'percentage' ? { chargeType: 'percentage', percentageBase: 'NORMAL_TARIFF_PRE_PACKAGE',
              rateBasisPoints: event.target.value === '' ? '' : Math.round(Number(event.target.value) * 100) }
              : { amount: event.target.value === '' ? '' : Number(event.target.value) })} />
            <span className="early-rule-suffix">{kind === 'percentage' ? '%' : 'VND'}</span>
          </div>
        </label>}
        {kind === 'percentage' && <p className="package-violation__basis">{vi ? 'Cơ sở: phí bảng giá trước quyền lợi gói, tính khi checkout.' : 'Basis: normal tariff before package coverage, calculated at checkout.'}</p>}
      </div>;
    })}</div>}
    {custom && <p className="package-violation__footer">{vi ? 'Dùng chung mốc thời gian với các bậc phía trên. Thêm hoặc xóa bậc ở phần mức chung.' : 'Shares the thresholds above. Add or remove tiers in the standard charges section.'}</p>}
  </section>;
}
