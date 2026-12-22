export default function ViolationChargeCalculation({ charge, language = 'en' }) {
  if (charge?.chargeType !== 'percentage' && !charge?.rateBasisPoints) return null;
  const vi = language === 'vi';
  const rate = (charge.rateBasisPoints || charge.calculationSnapshot?.rateBasisPoints || 0) / 100;
  const snapshot = charge.calculationSnapshot;
  const prePackage = charge.percentageBase === 'NORMAL_TARIFF_PRE_PACKAGE' || snapshot?.parkingFeeBase?.baseType === 'NORMAL_TARIFF_PRE_PACKAGE';
  const money = amount => `${Number(amount).toLocaleString(vi ? 'vi-VN' : 'en-US')} VND`;
  if (prePackage && charge.assessmentStatus === 'pending_checkout') return <p className="pv-muted">{rate}% {vi ? 'phí bảng giá trước quyền lợi gói, tính khi checkout.' : 'of the normal visit tariff before package coverage, calculated at checkout.'}</p>;
  if (charge.assessmentStatus === 'pending_checkout') return <p className="pv-muted">{rate}% · {vi ? 'Chờ tính khi checkout trên phí gửi xe thuần.' : 'Calculated at checkout on the net parking fee.'}</p>;
  if (!snapshot?.parkingFeeBase) return null;
  return <div className="pv-muted">{prePackage && <p>{vi ? "Cơ sở: bảng giá trước quyền lợi gói" : "Basis: normal tariff before package coverage"}</p>}<p>{rate}% × {money(snapshot.parkingFeeBase.amount)} = {money(charge.fineAmount)}</p>
    {!prePackage && snapshot.parkingFeeBase.amount === 0 && <p>{vi ? 'Phí gửi xe thuần của phiên là 0đ nên khoản phạt theo % bằng 0đ.' : 'The session net parking fee is zero, so the percentage charge is zero.'}</p>}
  </div>;
}
