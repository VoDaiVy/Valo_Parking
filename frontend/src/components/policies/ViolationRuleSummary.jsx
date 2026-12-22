import { Clock3, ShieldCheck, Timer, ArrowUpRight } from "lucide-react";
import { useLanguage } from "../../i18n/hooks/useLanguage";
import { violationLabel } from "../../utils/violationPresentation";
import "./violationRule.css";

export default function ViolationRuleSummary({ value }) {
  const { language } = useLanguage();
  const vi = language === "vi";
  const t = (vn, en) => vi ? vn : en;
  if (!value) return null;
  const types = value.types || [];
  const hasTimed = types.some(type => type.tierMode === "elapsed_time");
  const hasRecurrence = types.some(type => type.tierMode !== "elapsed_time");
  const minutes = n => `${n} ${t("ph\u00fat", "min")}`;
  const charge = tier => tier.chargeType === "percentage" ? `${tier.rateBasisPoints / 100}%`
    : tier.amount === 0 ? t("Ch\u1ec9 c\u1ea3nh c\u00e1o", "Warning only, no charge")
      : `${Number(tier.amount).toLocaleString(vi ? "vi-VN" : "en-US")} VND`;
  return <section className="violation-summary" aria-label={t("T\u1ed5ng quan quy t\u1eafc vi ph\u1ea1m", "Parking violation rules overview")}>
    <header className="violation-summary__header"><span className="violation-summary__icon"><ShieldCheck size={20} /></span>
      <div><h3>{t("Quy t\u1eafc x\u1eed l\u00fd vi ph\u1ea1m", "Parking violation rules")}</h3><p>{hasTimed
        ? t("Th\u1eddi gian kh\u1eafc ph\u1ee5c v\u00e0 c\u00e1c b\u1eadc x\u1eed l\u00fd trong c\u00f9ng v\u1ee5 vi\u1ec7c.", "Correction deadlines and escalation tiers within the same incident.")
        : t("M\u1ee9c x\u1eed l\u00fd theo s\u1ed1 l\u1ea7n vi ph\u1ea1m trong kho\u1ea3ng theo d\u00f5i.", "Charges by occurrence within the repeat window.")}</p></div>
    </header>
    <div className="violation-summary__meta">
      {hasTimed && <span><Clock3 size={14} />{t("Thu theo b\u1eadc cu\u1ed1i \u0111\u00e3 x\u00e1c nh\u1eadn khi checkout", "Collect the last confirmed tier at checkout")}</span>}
      {hasRecurrence && <><span>{t("Th\u1eddi h\u1ea1n thanh to\u00e1n", "Payment window")}: {value.paymentWindowHours}h</span><span>{t("Theo d\u00f5i t\u00e1i ph\u1ea1m", "Repeat window")}: {value.repeatLookbackDays} {t("ng\u00e0y", "days")}</span></>}
      <span><ShieldCheck size={14} />{t("\u0110\u1ed9 m\u1edbi b\u1eb1ng ch\u1ee9ng", "Evidence max age")}: {minutes(value.evidenceMaxAgeMinutes)}</span>
    </div>
    <div className="violation-summary__grid">{types.map(type => {
      const timed = type.tierMode === "elapsed_time";
      return <article key={type.code} className="violation-summary__card">
        <header><h4>{violationLabel(type.code, language)}</h4><span className="violation-summary__mode">{timed ? t("Theo th\u1eddi gian", "Time-based") : t("Theo l\u1ea7n vi ph\u1ea1m", "By occurrence")}</span></header>
        <dl className="violation-summary__timing"><div><dt>{t("Ch\u1edd tr\u01b0\u1edbc x\u00e1c minh", "Verification grace")}</dt><dd>{minutes(type.gracePeriodMinutes)}</dd></div>
          <div><dt>{t("Kh\u1eafc ph\u1ee5c sau c\u1ea3nh b\u00e1o", "Correct after warning")}</dt><dd>{minutes(type.correctionWindowMinutes)}</dd></div></dl>
        {timed && <p className="violation-summary__anchor"><Timer size={13} />{t("C\u00e1c m\u1ed1c t\u00ednh t\u1eeb l\u00fac h\u1ebft h\u1ea1n kh\u1eafc ph\u1ee5c", "All tiers start from the correction deadline")}</p>}
        <ol className="violation-summary__tiers">{type.tiers?.map((tier, index) => <li key={index}>
          <span className="violation-summary__number">{index + 1}</span>
          <div className="violation-summary__threshold"><strong>{timed
            ? tier.afterMinutes === 0 ? t("Ngay khi h\u1ebft h\u1ea1n", "At correction deadline") : `+${minutes(tier.afterMinutes)}`
            : `${t("T\u1eeb l\u1ea7n", "From occurrence")} ${tier.fromOccurrence}`}</strong>
            {tier.chargeType === "percentage" && <small>{t("T\u00ednh tr\u00ean ph\u00ed g\u1eedi xe thu\u1ea7n khi checkout", "Net parking fee, calculated at checkout")}</small>}</div>
          <span className={`violation-summary__charge ${tier.amount === 0 ? "is-warning" : ""}`}>{charge(tier)}
            {type.packageVehicleMode === 'custom' && tier.packageCharge && <small className="block mt-1 text-amber-300">
              {vi ? 'Xe mua gói' : 'Package vehicles'}: {charge(tier.packageCharge)}
              {tier.packageCharge.chargeType === 'percentage' && (vi ? ' phí trước quyền lợi gói' : ' of tariff before package coverage')}
            </small>}
          </span>
        </li>)}</ol>
        {timed && <p className="violation-summary__rule"><ArrowUpRight size={14} />{t("B\u1eadc m\u1edbi thay b\u1eadc c\u0169, kh\u00f4ng c\u1ed9ng d\u1ed3n. D\u1eebng t\u0103ng \u1edf b\u1eadc cu\u1ed1i.", "New tiers replace earlier charges, never add up. The final tier is the cap.")}</p>}
      </article>;
    })}</div>
    <footer><ShieldCheck size={15} /><p>{t("Nh\u00e2n vi\u00ean ph\u1ea3i x\u00e1c nh\u1eadn b\u1eb1ng ch\u1ee9ng m\u1edbi tr\u01b0\u1edbc khi l\u1eadp ho\u1eb7c n\u00e2ng b\u1eadc. H\u1ebft th\u1eddi gian kh\u00f4ng t\u1ef1 \u0111\u1ed9ng ph\u00e1t sinh ti\u1ec1n ph\u1ea1t.", "Staff must confirm fresh evidence before issuing or escalating. A deadline alone never creates a charge.")}</p></footer>
  </section>;
}
