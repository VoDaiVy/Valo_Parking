import { useLanguage } from "../../i18n/hooks/useLanguage";

export default function ViolationRuleSummary({ value }) {
  const { language } = useLanguage();
  const vi = language === "vi";
  if (!value) return null;
  const names = vi
    ? {
        WRONG_SLOT: "Đỗ sai ô",
        RESTRICTED_SLOT: "Chiếm ô hạn chế",
        DOUBLE_PARKING: "Chiếm nhiều ô",
        BLOCKED_ACCESS: "Chặn lối đi",
      }
    : {
        WRONG_SLOT: "Wrong slot",
        RESTRICTED_SLOT: "Restricted slot",
        DOUBLE_PARKING: "Multiple spaces",
        BLOCKED_ACCESS: "Blocked access",
      };
  return (
    <section className="my-5 space-y-4 rounded-xl border border-amber-500/30 p-4">
      <h3 className="font-bold">
        {vi ? "Quy tắc xử lý vi phạm" : "Parking violation rules"}
      </h3>
      <p className="text-sm">
        {vi ? "Thời hạn thanh toán" : "Payment window"}:{" "}
        {value.paymentWindowHours}h · {vi ? "Cửa sổ tái phạm" : "Repeat window"}
        : {value.repeatLookbackDays} {vi ? "ngày" : "days"}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {value.types?.map((type) => (
          <article
            key={type.code}
            className="min-w-0 space-y-2 rounded-lg border border-current/15 p-3"
          >
            <h4 className="font-semibold">{names[type.code] || type.code}</h4>
            <p className="text-sm">
              {vi ? "Khoảng đệm" : "Grace"}: {type.gracePeriodMinutes}{" "}
              {vi ? "phút" : "min"} ·{" "}
              {vi ? "Khắc phục trong" : "Correct within"}:{" "}
              {type.correctionWindowMinutes} {vi ? "phút" : "min"}
            </p>
            <ul className="text-sm">
              {type.tiers?.map((tier) => (
                <li key={tier.fromOccurrence}>
                  {vi ? "Từ lần" : "From occurrence"} {tier.fromOccurrence}:{" "}
                  {tier.amount === 0
                    ? vi
                      ? "Cảnh cáo, không thu tiền"
                      : "Warning only, no charge"
                    : `${Number(tier.amount).toLocaleString(vi ? "vi-VN" : "en-US")} VND`}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      <p className="text-sm">
        {vi
          ? "Nhân viên xác minh bằng chứng trước khi lập biên bản. Khắc phục và thanh toán được theo dõi riêng."
          : "Staff verifies evidence before issuing a citation. Correction and payment are tracked separately."}
      </p>
    </section>
  );
}
