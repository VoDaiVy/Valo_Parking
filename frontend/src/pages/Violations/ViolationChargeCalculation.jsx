export default function ViolationChargeCalculation({ charge, language = 'en' }) {
  if (charge?.chargeType !== 'percentage' && !charge?.rateBasisPoints) return null;
  const vi = language === 'vi';
  const rate = (charge.rateBasisPoints || charge.calculationSnapshot?.rateBasisPoints || 0) / 100;
  const snapshot = charge.calculationSnapshot;
  const money = amount => `${Number(amount).toLocaleString(vi ? 'vi-VN' : 'en-US')} VND`;
  if (charge.assessmentStatus === 'pending_checkout') return <p className="pv-muted">{rate}% · {vi ? 'Chờ tính khi checkout trên phí gửi xe thuần.' : 'Calculated at checkout on the net parking fee.'}</p>;
  if (!snapshot?.parkingFeeBase) return null;
  return <div className="pv-muted"><p>{rate}% × {money(snapshot.parkingFeeBase.amount)} = {money(charge.fineAmount)}</p>
    {snapshot.parkingFeeBase.amount === 0 && <p>{vi ? 'Phí gửi xe thuần của phiên là 0đ nên khoản phạt theo % bằng 0đ.' : 'The session net parking fee is zero, so the percentage charge is zero.'}</p>}
  </div>;
}
