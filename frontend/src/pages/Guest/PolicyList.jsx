import { useLanguage } from '../../i18n/hooks/useLanguage';
import '../../components/policies/policies.css';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, Clock3, FileText, Loader2, LockKeyhole, ParkingCircle, RotateCcw, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { getPolicies } from '../../services/policyService';

const categoryLabel = (value = '') =>
  String(value || '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase()) || 'Policy';

const categoryIcons = { terms: FileText, privacy: LockKeyhole, refund: RotateCcw, booking: CalendarDays, early_arrival: Clock3, booking_limits: SlidersHorizontal, parking_rules: ParkingCircle, safety: ShieldCheck };

export default function PolicyList() {
  const { language, t } = useLanguage();
  const vi = language === 'vi';
  const [page, setPage] = useState(1);
  const [policies, setPolicies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    getPolicies()
      .then((res) => {
        if (res.ok && res.data?.success) {
          setPolicies(res.data.data || []);
        } else {
          setError(res.data?.message || 'Unable to load policies.');
        }
      })
      .catch(() => setError('Unable to load policies.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    document.title = 'Policies & Regulations | VALO Parking';
  }, [language]);

  const pageCount = Math.max(1, Math.ceil(policies.length / 6));
  const visiblePolicies = policies.slice((page - 1) * 6, page * 6);

  return (
    <div className="policy-page bg-stone-50 pb-10 pt-20">
      <header className="border-b border-gold/20 bg-charcoal py-6 text-white sm:py-7">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="mb-3 inline-flex items-center gap-2 text-xs font-black uppercase tracking-[0.22em] text-gold">
            <ShieldCheck size={14} />
            {vi ? 'Chính sách VALO' : 'VALO Policies'}
          </div>
          <h1 className="text-3xl font-black tracking-tight sm:text-4xl">Policies &amp; Regulations</h1>
        </div>
      </header>
      <div className="mx-auto max-w-[1200px] px-4 pt-5 sm:px-6">
        {loading ? (
          <div role="status" className="flex items-center justify-center gap-3 rounded-[20px] border border-gray-200 bg-white py-10 text-sm font-bold text-gray-500">
            <Loader2 size={18} className="animate-spin motion-reduce:animate-none" />
            {vi ? 'Đang tải chính sách' : 'Loading policies'}
          </div>
        ) : error ? (
          <div role="alert" className="rounded-[20px] border border-red-200 bg-red-50 p-8 text-red-700">{error}</div>
        ) : policies.length === 0 ? (
          <div className="rounded-[20px] border border-gray-200 bg-white p-10 text-center text-gray-500">
            {vi ? 'Chưa có chính sách được công bố.' : 'No published policies are available yet.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {visiblePolicies.map((policy) => {
              const Icon = categoryIcons[policy.category] || FileText;
              return (
              <Link
                key={policy._id}
                to={`/policies/${policy.slug}`}
                className="group flex min-w-0 items-start gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm transition-colors hover:border-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold sm:gap-4 sm:p-5 [overflow-wrap:anywhere]"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gold/20 bg-gold/10 text-gold-deep">
                  <Icon size={19} aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-gray-500">{t(`policyUi.categories.${policy.category}`, { defaultValue: categoryLabel(policy.category) })}</p>
                <h2 className="text-base font-bold sm:text-lg text-gray-950">
                  {policy.currentVersion?.title || policy.title}
                </h2>
                <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold text-gray-500">
                  {policy.requiresAcceptance && (
                    <span className="rounded-md bg-gold/10 py-1 text-amber-700">
                      {vi ? 'Cần chấp nhận' : 'Acceptance required'}
                    </span>
                  )}
                </div>
                </div>
                <ArrowRight size={18} className="mt-2 shrink-0 text-gray-400 group-hover:text-gold-deep" aria-hidden="true" />
              </Link>
              );
            })}
          </div>
        )}
        {!loading && !error && policies.length > 0 && (
          <nav aria-label="Policy pagination" className="policy-pagination mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-5 text-sm text-gray-600">
            <p aria-live="polite">{vi ? 'Hiển thị' : 'Showing'} {(page - 1) * 6 + 1}–{Math.min(page * 6, policies.length)} {vi ? 'trong' : 'of'} {policies.length} {vi ? 'chính sách' : 'policies'}</p>
            {pageCount > 1 && <div className="flex gap-2">
              <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>{vi ? 'Trước' : 'Previous'}</button>
              <button type="button" disabled={page === pageCount} onClick={() => setPage(page + 1)}>{vi ? 'Tiếp' : 'Next'}</button>
            </div>}
          </nav>
        )}
      </div>
    </div>
  );
}
