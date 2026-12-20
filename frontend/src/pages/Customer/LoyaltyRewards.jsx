import CustomerPageHeader from '../../components/Customer/CustomerPageHeader';
import AnimatedNumber from '../../components/AnimatedNumber';
import { useCallback, useEffect, useState } from 'react';
import { Gift, Loader2, RefreshCw, Search, Check, ChevronDown } from 'lucide-react';
import { getMyVouchers, getSpendingProgress } from '../../services/loyaltyService';
import { useLanguage } from '../../i18n/hooks/useLanguage';
import './LoyaltyRewards.css';

const statusKeys = ['available', 'used', 'expired', 'revoked'];
const PAGE_SIZE = 6;

export default function LoyaltyRewards() {
  const { language, t } = useLanguage();
  const locale = language === 'vi' ? 'vi-VN' : 'en-US';
  const money = (value) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(value || 0));
  const date = (value) => new Date(value).toLocaleString(locale, { timeZone: 'Asia/Ho_Chi_Minh' });
  const [vouchers, setVouchers] = useState([]);
  const [progress, setProgress] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const load = useCallback(async () => {
    setLoading(true); setError(false);
    try {
      // The existing unfiltered endpoint returns the complete collection (no API pagination).
      const [owned, spending] = await Promise.all([getMyVouchers(), getSpendingProgress()]);
      if (!owned.ok || !spending.ok || !Array.isArray(owned.data.data)) throw new Error('Unable to load rewards');
      setVouchers(owned.data.data); setProgress(spending.data.data);
    } catch { setError(true); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { const timer = setTimeout(load, 0); return () => clearTimeout(timer); }, [load]);
  const benefitText = (benefit) => benefit.type === 'FIXED_DISCOUNT'
    ? t('rewardsPage.fixedDiscount', { amount: money(benefit.discountAmount) })
    : benefit.type === 'PERCENT_DISCOUNT' ? t('rewardsPage.percentDiscount', { value: benefit.discountPercent })
      : t('rewardsPage.freeService', { service: benefit.serviceId?.name || t('rewardsPage.service') });
  const sourceText = (voucher) => t(`rewardsPage.${voucher.source === 'spending' ? 'spendingReward' : voucher.source === 'welcome' ? 'welcomeReward' : voucher.source === 'manual' ? 'giftFromValo' : 'previousVoucher'}`);
  const normalize = (value) => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLocaleLowerCase(locale);
  const query = normalize(search.trim());
  const filtered = vouchers.filter((voucher) => {
    const benefit = voucher.benefitSnapshot || {};
    const display = [benefit.name, benefitText(benefit), t(`rewardsPage.status.${voucher.status}`), t('rewardsPage.orderFrom', { amount: money(benefit.minimumAmount) }), t('rewardsPage.oneUse'), t('rewardsPage.expiresAt', { date: date(voucher.expiresAt) }), t('customer.vietnamTime'), sourceText(voucher), voucher.status === 'available' ? t(`rewardsPage.${voucher.bookingId ? 'heldForBooking' : 'selectForBooking'}`) : ''];
    return (filter === 'all' || voucher.status === filter) && normalize(display.join(' ')).includes(query);
  });
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const tiers = [...(progress?.tiers || [])].sort((a, b) => a.threshold - b.threshold);
  const maxThreshold = Math.max(0, ...tiers.map((tier) => tier.threshold));
  const percent = maxThreshold > 0 ? Math.min(100, Math.max(0, progress.total / maxThreshold * 100)) : 0;
  return (
    <main className="rewards-page">
      <CustomerPageHeader icon={Gift} title={t('rewardsPage.title')} description={t('rewardsPage.description')} className="mb-6" action={<button onClick={load} disabled={loading} className="rewards-refresh" aria-label={t('common.refresh')}><RefreshCw size={18} className={loading ? 'animate-spin' : ''} /></button>} />
      {error && <p role="alert" className="rewards-error">{t('rewardsPage.fetchError')}</p>}
      {progress && <section className="rewards-spending" aria-label={t('rewardsPage.monthlySpend', { month: progress.month })}>
        <div className="rewards-spend-top"><div><p className="rewards-eyebrow">{t('rewardsPage.monthlySpend', { month: progress.month })}</p><p className="rewards-total"><AnimatedNumber value={money(progress.total)} /></p><p className="rewards-note">{t(progress.enabled ? 'rewardsPage.issuanceNote' : 'rewardsPage.paused')}</p></div><div className="rewards-gift" aria-hidden="true"><Gift strokeWidth={1.1} /></div></div>
        {tiers.length > 0 && <><div className="rewards-track" role="progressbar" aria-label={t('rewardsPage.milestoneProgress')} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${money(progress.total)} / ${money(maxThreshold)}`}><span style={{ width: `${percent}%` }} />{tiers.map((tier) => <i key={tier.threshold} className={progress.total >= tier.threshold ? 'is-reached' : ''} style={{ left: `${maxThreshold > 0 ? Math.max(0, Math.min(100, tier.threshold / maxThreshold * 100)) : 0}%` }} />)}</div>
        <div className="rewards-tiers">{tiers.map((tier, index) => <div className={`rewards-tier ${progress.total >= tier.threshold ? 'is-reached' : ''}`} key={tier.threshold}><p className="rewards-tier-label">{t('rewardsPage.tier', { index: index + 1 })}{progress.total >= tier.threshold && <Check size={14} aria-hidden="true" />}</p><h3>{money(tier.threshold)}</h3><p className="rewards-tier-benefit">{tier.rewardType === 'PERCENT_DISCOUNT' ? t('rewardsPage.percentDiscount', { value: tier.discountPercent }) : t('rewardsPage.discount', { amount: money(tier.discountAmount) })}</p><p>{t('rewardsPage.minimumOrder', { amount: money(tier.minimumAmount) })}</p><p>{progress.total >= tier.threshold ? t('rewardsPage.reached') : t('rewardsPage.remaining', { amount: money(tier.threshold - progress.total) })}</p>{tier.remainingRecipients === 0 && <p>{t('rewardsPage.tierFull')}</p>}</div>)}</div></>}
        <details className="rewards-terms"><summary>{t('rewardsPage.termsTitle')}<ChevronDown size={15} /></summary><p>{t('rewardsPage.terms')}</p><p>{t('rewardsPage.expiryHint')}</p><p>{t('rewardsPage.issuanceNote')}</p></details>
      </section>}
      <div className="rewards-tools"><nav className="rewards-tabs" aria-label={t('rewardsPage.filterLabel')}>{['all', ...statusKeys].map((value) => <button key={value} onClick={() => { setFilter(value); setPage(1); }} aria-pressed={filter === value}>{t(value === 'all' ? 'customer.all' : `rewardsPage.status.${value}`)}</button>)}</nav><label className="rewards-search"><Search size={17} aria-hidden="true" /><span className="sr-only">{t('rewardsPage.search')}</span><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder={t('rewardsPage.search')} /></label></div>
      {loading ? <div className="rewards-state" role="status"><Loader2 className="animate-spin" aria-hidden="true" />{t('rewardsPage.loading')}</div> : !error && <>
        <p className="rewards-count" role="status">{t('rewardsPage.resultCount', { count: filtered.length })}</p>
        <div className="rewards-grid">{visible.map((voucher) => { const benefit = voucher.benefitSnapshot || {}; return <article key={voucher._id} className={`reward-ticket is-${voucher.status}`}><div className="reward-ticket-body"><div className="reward-ticket-heading"><Gift size={18} aria-hidden="true" /><span>{t(`rewardsPage.status.${voucher.status}`)}</span></div><p className="reward-discount">{benefitText(benefit)}</p><h2>{benefit.name}</h2><p className="reward-minimum">{t('rewardsPage.orderFrom', { amount: money(benefit.minimumAmount) })} · {t('rewardsPage.oneUse')}</p></div><footer className="reward-ticket-footer"><p>{t('rewardsPage.expiresAt', { date: date(voucher.expiresAt) })} ({t('customer.vietnamTime')})</p><p className="reward-source">{sourceText(voucher)}</p>{voucher.status === 'available' && <p className="reward-booking">{t(`rewardsPage.${voucher.bookingId ? 'heldForBooking' : 'selectForBooking'}`)}</p>}</footer></article>; })}</div>
        {filtered.length === 0 ? <p className="rewards-state">{t('rewardsPage.empty')}</p> : <div className="rewards-pagination"><p>{t('rewardsPage.showing', { start: (currentPage - 1) * PAGE_SIZE + 1, end: Math.min(currentPage * PAGE_SIZE, filtered.length), total: filtered.length })}</p><nav aria-label={t('rewardsPage.pagination')}><button disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>{t('rewardsPage.prev')}</button>{Array.from({ length: pages }, (_, index) => index + 1).filter((value) => value === 1 || value === pages || Math.abs(value - currentPage) <= 1).map((value, index, values) => <span key={value}>{index > 0 && value - values[index - 1] > 1 && <span className="rewards-ellipsis">…</span>}<button aria-label={t('rewardsPage.pageNumber', { page: value })} aria-current={currentPage === value ? 'page' : undefined} onClick={() => setPage(value)}>{value}</button></span>)}<button disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>{t('rewardsPage.next')}</button></nav></div>}
      </>}
    </main>
  );
}
