import AnimatedNumber from '../../components/AnimatedNumber';
import AdminDateTimePicker from '../../components/Admin/AdminDateTimePicker.jsx';
import AdminBackgroundOverlay from '../../components/Admin/AdminBackgroundOverlay';
import { Fragment, useEffect, useState } from 'react';
import { Menu, Listbox, Transition } from '@headlessui/react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  AlertCircle,
  ArrowDownRight,
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDollarSign,
  Crown,
  RefreshCw,
  WalletCards,
} from 'lucide-react';
import { inspectRevenueResponse } from './revenueAnalyticsData';
import './revenueAnalytics.css';
import './adminPageConsistency.css';
import { getAdminPlatformRevenueByMode } from '../../services/statisticsService';
import { useLanguage } from '../../i18n/hooks/useLanguage';

/* ── Constants ────────────────────────────────────────────────────────── */

const MODE_OPTIONS = [
  { value: '7d', label: '7 Days' },
  { value: 'month', label: 'Month' },
  { value: 'quarter', label: 'Quarter' },
  { value: 'year', label: 'Months in Year' },
  { value: 'custom', label: 'Date & time range' },
];

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const QUARTERS = ['Q1 (Jan–Mar)', 'Q2 (Apr–Jun)', 'Q3 (Jul–Sep)', 'Q4 (Oct–Dec)'];

const SOURCE_COLORS = {
  parkingRevenue: '#F97316',
  violationRevenue: '#F43F5E',
  bookingRevenue: '#3B82F6', // blue-500
  serviceRevenue: '#A855F7', // purple-500
  packageRevenue: '#FACC15', // yellow-400
  membershipTransferFees: '#10B981', // emerald-500
};

/* ── Utilities ────────────────────────────────────────────────────────── */

const safe = (v) => {
  if (typeof v !== 'number' && (typeof v !== 'string' || !v.trim())) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const signed = value => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const number = Number(value); return Number.isFinite(number) ? number : null;
};
const formatCurrency = (value, unavailable = 'Unavailable') => signed(value) === null ? unavailable : `${signed(value).toLocaleString('vi-VN')} VND`;
const formatNumber = (value, unavailable = 'Unavailable') => safe(value) === null ? unavailable : safe(value).toLocaleString('vi-VN');

const formatAxisCurrency = (value) => {
  const number = signed(value);
  if (Math.abs(number) >= 1_000_000) {
    return `${new Intl.NumberFormat('vi-VN', {
      maximumFractionDigits: 1,
    }).format(number / 1_000_000)}M`;
  }
  if (Math.abs(number) >= 1_000) {
    return `${new Intl.NumberFormat('vi-VN', {
      maximumFractionDigits: 0,
    }).format(number / 1_000)}K`;
  }
  return formatNumber(number);
};

const pct = (value, total) => {
  const t = safe(total);
  if (t === 0) return 0;
  return (safe(value) / t) * 100;
};

const formatPeriodLabel = (label, granularity, language = 'en') => {
  if (!label) return '';
  if (granularity === 'year') return label;
  if (granularity === 'month') {
    const [y, m] = label.split('-');
    const month = new Intl.DateTimeFormat(language === 'vi' ? 'vi-VN' : 'en-GB', { month: 'short' }).format(new Date(Date.UTC(Number(y), Number(m) - 1, 1)));
    return `${month} ${y}`;
  }
  try {
    return new Date(`${label}T00:00:00+07:00`).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      timeZone: 'Asia/Ho_Chi_Minh',
    });
  } catch {
    return label;
  }
};

const getCurrentVietnamDate = () => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
  return { year: v.year, month: v.month };
};

const normalizeAvailableYears = (years, currentYear) => {
  const normalized = Array.isArray(years)
    ? [...new Set(years
      .map(Number)
      .filter(year => Number.isInteger(year) && year >= 2000 && year <= currentYear))].sort((a, b) => a - b)
    : [];
  return normalized.length ? normalized : [currentYear];
};

const statusTone = (status = '') => {
  const normalized = String(status).toUpperCase();
  if (normalized === 'COMPLETED') return { color: '#34D399', label: 'Completed' }; // emerald-400
  if (['PAID', 'ACTIVE', 'PAUSED'].includes(normalized)) return { color: '#3B82F6', label: {PAID: 'Paid', ACTIVE: 'Active', PAUSED: 'Paused'}[normalized] }; // blue-500
  if (normalized === 'CANCELLED') return { color: '#FB7185', label: 'Cancelled' }; // rose-400
  if (normalized === 'EXPIRED') return { color: '#64748B', label: 'Expired' }; // slate-500
  if (normalized === 'PENDING') return { color: '#FBBF24', label: 'Pending' }; // amber-400
  return { color: '#94A3B8', label: status || 'Unknown' }; // slate-400
};

/* ── UI Components ────────────────────────────────────────────────────── */

function CustomSelect({ value, options, onChange }) {
  const selected = options.find((o) => o.value === value) || options[0];
  return (
    <Listbox value={value} onChange={onChange}>
      <div className="relative z-30 inline-block">
        <Listbox.Button className="inline-flex h-10 w-full min-w-[100px] items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-3 text-sm font-semibold text-white/80 transition hover:border-yellow-400/40 hover:text-white focus:outline-none">
          <span className="block truncate">{selected?.label}</span>
          <ChevronDown size={14} className="text-white/40" aria-hidden="true" />
        </Listbox.Button>
        <Transition
          as={Fragment}
          leave="transition ease-in duration-100"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <Listbox.Options portal modal={false} anchor={{ to: 'bottom end', gap: 8, padding: 8 }} className="admin-filter-menu ra-select-options max-h-60 w-auto min-w-full overflow-auto rounded-lg border border-white/10 bg-[#121212] py-1 text-sm shadow-xl shadow-black/80 ring-1 ring-black ring-opacity-5 focus:outline-none">
            {options.map((option, idx) => (
              <Listbox.Option
                key={idx}
                className={({ active }) =>
                  `relative cursor-pointer select-none py-2 pl-3 pr-8 transition-colors ${
                    active ? 'bg-white/10 text-white' : 'text-white/70'
                  }`
                }
                value={option.value}
              >
                {({ selected }) => (
                  <span className={`block whitespace-nowrap ${selected ? 'font-bold text-yellow-400' : 'font-medium'}`}>
                    {option.label}
                  </span>
                )}
              </Listbox.Option>
            ))}
          </Listbox.Options>
        </Transition>
      </div>
    </Listbox>
  );
}

/* ── Main Component ───────────────────────────────────────────────────── */

export default function RevenueAnalytics() {
  const { t } = useLanguage();
  const { year: vnYear, month: vnMonth } = getCurrentVietnamDate();
  const [mode, setMode] = useState('7d');
  const [selectedYear, setSelectedYear] = useState(vnYear);
  const [availableYears, setAvailableYears] = useState(() => [vnYear]);
  const [selectedMonth, setSelectedMonth] = useState(vnMonth);
  const [selectedQuarter, setSelectedQuarter] = useState(Math.ceil(vnMonth / 3));
  const [customRange, setCustomRange] = useState({ from: '', to: '' });
  const nowVietnam = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).replace(' ', 'T').slice(0, 16);
  const validRange = customRange.from && customRange.to && customRange.from <= nowVietnam && customRange.from <= customRange.to && new Date(`${customRange.to}+07:00`) - new Date(`${customRange.from}+07:00`) < 3660 * 86400000;
  const [refreshKey, setRefreshKey] = useState(0);
  const [transactionPage, setTransactionPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) { setLoading(true); setError(''); setData(null); }
    });

    if (mode === 'custom' && !validRange) {
      queueMicrotask(() => { if (active) { setData(null); setLoading(false); setError(t('adminPages.revenueUi.error')); } });
      return () => { active = false; };
    }
    const params = { mode, transactionPage };
    if (mode === 'custom') {
      params.startDate = `${customRange.from}+07:00`;
      params.endDate = `${customRange.to}+07:00`;
    }
    if (mode !== '7d' && mode !== 'custom') params.year = String(selectedYear);
    if (mode === 'month') params.month = String(selectedMonth);
    if (mode === 'quarter') params.quarter = String(selectedQuarter);

    getAdminPlatformRevenueByMode(params).then((result) => {
      if (!active) return;
      if (result?.ok && result.data?.success && result.data.data && typeof result.data.data === 'object') {
        setData(result.data.data);
        setAvailableYears(normalizeAvailableYears(result.data.data.availableYears, vnYear));
        setUpdatedAt(new Date());
        setError('');
      } else {
        setData(null);
        setError(t('adminPages.revenueUi.error'));
      }
      setLoading(false);
    }).catch(() => {
      if (!active) return;
      setData(null);
      setError(t('adminPages.revenueUi.error'));
      setLoading(false);
    });

    return () => { active = false; };
  }, [mode, selectedYear, selectedMonth, selectedQuarter, refreshKey, transactionPage, customRange, validRange, t, vnYear]);

  const report = inspectRevenueResponse(data);
  const summary = report.summary;
  const trend = report.trend;
  const traffic = data?.traffic ?? null;
  const trafficSummary = data?.trafficSummary || {};
  const statusDistribution = data?.statusDistribution ?? null;
  const packageBreakdown = report.packages;
  const granularity = data?.period?.granularity || 'day';
  const trafficGranularity = data?.trafficGranularity || granularity;

  return (
    <div className="admin-consistency admin-revenue-analytics relative min-h-[calc(100vh-70px)] overflow-auto bg-[#090909] px-4 py-5 text-slate-200 lg:px-8">
      <AdminBackgroundOverlay />
      
      <div className="ra-workspace relative mx-auto max-w-[1400px]">
        {/* Header */}
        <header className="c4-header ra-header mb-5 flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
          <div>
            <div className="c4-title-line"><h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">
              {t('adminPages.revenue.title')}
            </h1><div className="c4-badge">
              <BarChart3 size={11} strokeWidth={2.5} />
              {t('adminPages.revenueAnalyticsExtra.badge')}
            </div></div>
            <p className="mt-1 text-[13px] text-slate-400">
              {t('adminPages.revenue.subtitle')}
            </p>
          </div>

          <div className="c4-controls flex items-center gap-2.5">
            {mode !== '7d' && mode !== 'custom' && (
              <SecondarySelector
                mode={mode}
                year={selectedYear}
                month={selectedMonth}
                quarter={selectedQuarter}
                availableYears={availableYears}
                onYearChange={(value) => { setSelectedYear(value); setTransactionPage(1); }}
                onMonthChange={(value) => { setSelectedMonth(value); setTransactionPage(1); }}
                onQuarterChange={(value) => { setSelectedQuarter(value); setTransactionPage(1); }}
              />
            )}
            {mode === 'custom' && <>
              <AdminDateTimePicker label={t('adminPages.revenueAnalyticsExtra.customFrom')} value={customRange.from} max={nowVietnam} nowValue={() => nowVietnam} onChange={from => {
                if (from > nowVietnam) return;
                setCustomRange(previous => ({ from, to: previous.to && previous.to < from ? '' : previous.to }));
                setTransactionPage(1);
              }} />
              <span className="text-xs text-white/40">{t('common.to', { defaultValue: 'to' })}</span>
              <AdminDateTimePicker label={t('adminPages.revenueAnalyticsExtra.customTo')} value={customRange.to} min={customRange.from || undefined} disabled={!customRange.from} nowValue={() => nowVietnam} onChange={to => {
                if (!customRange.from || to < customRange.from) return;
                setCustomRange(previous => ({ ...previous, to })); setTransactionPage(1);
              }} />
            </>}
            <ModeMenu mode={mode} onChange={(m) => m !== mode && (setMode(m), setTransactionPage(1))} />
            <button
              type="button"
              onClick={() => setRefreshKey(v => v + 1)}
              disabled={loading}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-yellow-400/25 bg-yellow-400/10 px-4 text-sm font-bold text-yellow-300 transition hover:bg-yellow-400/20 disabled:opacity-50"
            >
              <RefreshCw size={14} strokeWidth={2.5} className={loading ? 'animate-spin' : ''} />
              {t('adminPages.revenueUi.refresh')}
            </button>

          </div>
        </header>
        <div className="ra-update"><span>{loading ? t('adminPages.revenueAnalyticsExtra.updating') : updatedAt ? `${t('adminPages.revenueAnalyticsExtra.lastUpdated')}: ${updatedAt.toLocaleString('en-GB', {timeZone: 'Asia/Ho_Chi_Minh'})} ICT` : t('adminPages.revenueAnalyticsExtra.notUpdated')}</span><span>{t('adminPages.revenueAnalyticsExtra.allAmountsVnd')}</span></div>

        {error && (
          <div className="mb-5 flex flex-col gap-3 rounded-lg border-l-2 border-amber-400 bg-amber-400/[0.06] px-4 py-3 text-sm text-amber-100 sm:flex-row sm:items-center">
            <AlertCircle size={16} className="mt-0.5 shrink-0 text-amber-300" />
            <span>{error}</span>
          </div>
        )}

        {loading && !data ? (
          <RevenueSkeleton />
        ) : data ? (
          <div className="ra-content">
            <KPIStrip summary={summary} reduceMotion={reduceMotion} />
            {report.issues.length > 0 && <div className="ra-integrity" role="status">{report.issues.map((issue) => {
              const issueKey = {
                'Some revenue amounts are unavailable in the reporting response.': 'amountsUnavailable',
                'Revenue totals do not reconcile with the reported sources. Total and composition are unavailable.': 'totalsMismatch',
                'Revenue trend contains incomplete or inconsistent amounts.': 'trendIncomplete',
                'Revenue trend does not reconcile with the selected-period totals.': 'trendMismatch',
                'Package attribution is incomplete.': 'packageIncomplete',
                'Package rows do not reconcile with Package Revenue.': 'packageMismatch',
              }[issue];
              return <p key={issue}>{issueKey ? t(`adminPages.revenueAnalyticsExtra.issues.${issueKey}`) : issue}</p>;
            })}</div>}
            <div className="ra-row ra-primary">
              <RevenueTrendChart trend={trend} granularity={granularity} reduceMotion={reduceMotion} />
              <RevenueBySourceSection summary={summary} reduceMotion={reduceMotion} />
            </div>
            <div className="ra-row ra-secondary">
              <PackageValueSection packageBreakdown={packageBreakdown} reduceMotion={reduceMotion} />
              <VehicleTrafficSection traffic={traffic} trafficSummary={trafficSummary} granularity={trafficGranularity} reduceMotion={reduceMotion} />
            </div>
            <div className="ra-row ra-bottom">
              <StatusDistributionSection statusDistribution={statusDistribution} reduceMotion={reduceMotion} />
              <RecentRevenueTransactions transactions={data.recentTransactions} pagination={data.transactionPagination} onPageChange={setTransactionPage} loading={loading} />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ── Mode Menu ────────────────────────────────────────────────────────── */

function ModeMenu({ mode, onChange }) {
  const { t } = useLanguage();
  const labels = {
    '7d': t('adminPages.revenueUi.periods.days7'),
    month: t('adminPages.revenueUi.periods.month'),
    quarter: t('adminPages.revenueUi.periods.quarter'),
    year: t('adminPages.revenueUi.periods.year'),
    years: t('adminPages.revenueAnalyticsExtra.years'),
    custom: t('adminPages.revenueAnalyticsExtra.custom'),
  };
  return (
    <Menu as="div" className="ra-mode-menu relative z-40 inline-block text-left">
      <Menu.Button className="inline-flex h-10 w-full min-w-[120px] items-center justify-between gap-2 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.02] px-3 text-sm font-semibold text-white/80 transition hover:border-yellow-400/40 hover:text-white">
        <CalendarDays size={14} className="text-white/40" />
        <span>{labels[mode]}</span>
        <ChevronDown size={14} className="text-white/40" />
      </Menu.Button>
      <Transition
        as={Fragment}
        enter="transition ease-out duration-150"
        enterFrom="opacity-0 translate-y-1"
        enterTo="opacity-100 translate-y-0"
        leave="transition ease-in duration-100"
        leaveFrom="opacity-100 translate-y-0"
        leaveTo="opacity-0 translate-y-1"
      >
        <Menu.Items portal modal={false} anchor={{ to: 'bottom end', gap: 8, padding: 8 }} className="admin-filter-menu w-40 origin-top-right overflow-hidden rounded-lg border border-white/10 bg-[#121212] py-1 shadow-xl shadow-black/80 ring-1 ring-black ring-opacity-5 focus:outline-none">
          {MODE_OPTIONS.map((option) => (
            <Menu.Item key={option.value}>
              {({ active }) => (
                <button
                  type="button"
                  onClick={() => onChange(option.value)}
                  className={`group flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors ${
                    active ? 'bg-white/10 text-white' : 'text-white/70'
                  }`}
                >
                  {mode === option.value ? (
                    <Check size={14} className="text-yellow-400" />
                  ) : (
                    <span className="w-3.5" />
                  )}
                  <span className="font-medium">{labels[option.value]}</span>
                </button>
              )}
            </Menu.Item>
          ))}
        </Menu.Items>
      </Transition>
    </Menu>
  );
}

/* ── Secondary Selectors ──────────────────────────────────────────────── */

function SecondarySelector({
  mode, year, month, quarter, availableYears,
  onYearChange, onMonthChange, onQuarterChange,
}) {
  const { t } = useLanguage();
  const yearOpts = availableYears.map(y => ({ label: String(y), value: y }));
  const monthOpts = MONTHS.map((m, i) => ({ label: t(`common.months.${i + 1}`, { defaultValue: m }), value: i + 1 }));
  const quarterOpts = QUARTERS.map((q, i) => ({ label: t(`common.quarters.${i + 1}`, { defaultValue: q }), value: i + 1 }));

  return (
    <div className="flex items-center gap-2">
      <CustomSelect value={year} options={yearOpts} onChange={onYearChange} />
      {mode === 'month' && (
        <CustomSelect value={month} options={monthOpts} onChange={onMonthChange} />
      )}
      {mode === 'quarter' && (
        <CustomSelect value={quarter} options={quarterOpts} onChange={onQuarterChange} />
      )}
    </div>
  );
}

/* ── 4 KPI Cards ──────────────────────────────────────────────────────── */

function KPIStrip({ summary, reduceMotion }) {
  const { t } = useLanguage();
  const unavailable = t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' });
  const metrics = [
    { icon: CircleDollarSign, label: t('adminPages.revenueUi.cards.total'), value: formatCurrency(summary.totalRevenue, unavailable), colorClass: 'text-yellow-400' },
    { icon: WalletCards, label: t('adminPages.revenueUi.cards.booking'), value: formatCurrency(summary.bookingRevenue, unavailable), colorClass: 'text-blue-400' },
    { icon: Crown, label: t('adminPages.revenueUi.cards.package'), value: formatCurrency(summary.packageRevenue, unavailable), colorClass: 'text-yellow-400' },
    { icon: ArrowDownRight, label: t('adminPages.revenueUi.cards.refunds'), value: formatCurrency(summary.refunds, unavailable), colorClass: 'text-rose-400' },
  ];

  return (
    <motion.section
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={reduceMotion ? undefined : { opacity: 1, y: 0 }}
      className="c4-kpis ra-kpis grid grid-cols-1 gap-y-3 min-[480px]:grid-cols-2 md:grid-cols-4"
    >
      {metrics.map((metric) => (
        <div key={metric.label} className="flex items-center gap-3 border-r border-white/[0.04] px-2 last:border-0">
          <div className={`flex shrink-0 items-center justify-center ${metric.colorClass}`}>
            <metric.icon size={16} strokeWidth={2.5} />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[9px] font-bold uppercase tracking-[0.12em] text-slate-500">
              {metric.label}
            </p>
            <p className="c4-kpi-value admin-type-kpi admin-type-kpi-compact mt-0.5 text-[18px] font-black leading-tight tracking-tight text-white">
              <AnimatedNumber value={metric.value} />
            </p>
          </div>
        </div>
      ))}
    </motion.section>
  );
}

/* ── Revenue Trend Chart ──────────────────────────────────────────────── */

function RevenueTrendChart({ trend, granularity, reduceMotion }) {
  const { t, language } = useLanguage();
  const unavailable = t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' });
  const sourceLabel = (key) => key === 'totalRevenue'
    ? t('adminPages.revenueUi.cards.total')
    : key === 'refunds'
      ? t('adminPages.revenueUi.refundsDeducted', { defaultValue: 'Refunds (already deducted)' })
      : t(`adminPages.revenueUi.source.${key === 'bookingRevenue' ? 'booking' : key === 'serviceRevenue' ? 'service' : key === 'packageRevenue' ? 'package' : key === 'parkingRevenue' ? 'parking' : key === 'violationRevenue' ? 'violation' : 'transfer'}`);
  const [viewMode, setViewMode] = useState('total');
  const [hoveredIndex, setHoveredIndex] = useState(null);
  const points = trend || [];
  const keys = viewMode === 'total' ? ['totalRevenue'] : Object.keys(SOURCE_COLORS);
  const width = 720; const height = 310;
  const pad = {left: 64, right: 16, top: 20, bottom: 36};
  const plotWidth = width - pad.left - pad.right; const plotHeight = height - pad.top - pad.bottom;
  const band = plotWidth / Math.max(points.length, 1);
  const barWidth = Math.min(64, band * .7);
  const max = Math.max(1, ...points.map((point) => keys.reduce((sum, key) => sum + Math.max(0, signed(point[key]) || 0), 0))) * 1.1;
  const min = Math.min(0, ...points.map((point) => keys.reduce((sum, key) => sum + Math.min(0, signed(point[key]) || 0), 0))) * 1.1;
  const x = (i) => pad.left + band * (i + .5);
  const y = (value) => pad.top + plotHeight * (max - value) / (max - min);
  const active = hoveredIndex !== null ? points[hoveredIndex] : null;
  const tooltipKeys = viewMode === 'total' ? ['totalRevenue'] : [...Object.keys(SOURCE_COLORS), 'refunds', 'totalRevenue'];
  const tooltipDate = active && /^\d{4}-\d{2}-\d{2}$/.test(active.period) ? new Date(`${active.period}T00:00:00Z`).toLocaleDateString(language === 'vi' ? 'vi-VN' : 'en-GB', {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'}) : active?.period;
  const hasActivity = points.some((point) => keys.some((key) => signed(point[key]) !== null && signed(point[key]) !== 0));
  return <section className="ra-trend">
    <div className="ra-section-heading"><div><h2><BarChart3 size={20} />{t('adminPages.revenueUi.trend.title')}</h2><p>{t('adminPages.revenueUi.trend.totalDescription')} {t('adminPages.revenueUi.trend.overPeriod')}</p></div>
      <div className="ra-switch" aria-label={t('adminPages.revenueUi.trend.chartView', { defaultValue: 'Revenue chart view' })}>
        <button type="button" aria-pressed={viewMode === 'total'} onClick={() => { setViewMode('total'); setHoveredIndex(null); }}>{t('adminPages.revenueUi.trend.total')}</button>
        <button type="button" aria-pressed={viewMode === 'bySource'} onClick={() => { setViewMode('bySource'); setHoveredIndex(null); }}>{t('adminPages.revenueUi.trend.bySource')}</button>
      </div>
    </div>
    {trend === null ? <EmptyState text={t('adminPages.revenueUi.trend.unavailable', { defaultValue: 'Revenue trend unavailable: the reporting data is missing or does not reconcile.' })} /> : hasActivity ? <div className="ra-chart-scroll">
      <svg className="ra-revenue-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={granularity === 'year' ? t('adminPages.revenueUi.trend.annualChart', { defaultValue: 'Annual revenue bar chart' }) : t('adminPages.revenueUi.trend.chart', { defaultValue: 'Revenue bar chart' })}>
        <defs>{keys.map((key) => <linearGradient key={key} id={`ra-revenue-${key}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={key === 'totalRevenue' ? '#FFE894' : SOURCE_COLORS[key]} stopOpacity="1" />
          <stop offset="15%" stopColor={key === 'totalRevenue' ? '#F5C84C' : SOURCE_COLORS[key]} stopOpacity=".95" />
          <stop offset="100%" stopColor={key === 'totalRevenue' ? '#B88622' : SOURCE_COLORS[key]} stopOpacity=".18" />
        </linearGradient>)}</defs>
        {[0, .333, .666, 1].map((ratio) => <g key={ratio}>
          <line x1={pad.left} x2={width-pad.right} y1={pad.top+plotHeight*ratio} y2={pad.top+plotHeight*ratio} stroke="#24313A" strokeWidth="1" />
          <text x={pad.left-10} y={pad.top+plotHeight*ratio+4} textAnchor="end" fill="#9AADC0" fontSize="12">{formatAxisCurrency(max-(max-min)*ratio)}</text>
        </g>)}
        {points.map((point,i) => <g key={point.period} className={hoveredIndex === i ? 'ra-trend-active' : undefined}>
          {keys.map((key,j) => {
            const amount = signed(point[key]);
            const base = keys.slice(0,j).reduce((sum, source) => sum + (amount < 0 ? Math.min(0, signed(point[source]) || 0) : Math.max(0, signed(point[source]) || 0)), 0);
            const top = Math.min(y(base), y(base + amount));
            return amount !== null && amount !== 0 ? <g key={key}>
              <rect data-series={key} data-amount={amount} x={x(i)-barWidth/2} y={top} width={barWidth} height={Math.abs(y(base)-y(base+amount))} rx={viewMode === 'total' ? 3 : 0} fill={`url(#ra-revenue-${key})`} opacity={hoveredIndex===null || hoveredIndex===i ? 1 : .55}><title>{`${point.period} - ${sourceLabel(key)}: ${formatCurrency(amount, unavailable)}`}</title></rect>
              <line x1={x(i)-barWidth/2+2} x2={x(i)+barWidth/2-2} y1={top+1} y2={top+1} stroke={key==='totalRevenue' ? '#FFF0B0' : SOURCE_COLORS[key]} opacity=".7" />
            </g> : null;
          })}
          {(points.length<=8 || i===0 || i===points.length-1 || i%Math.ceil(points.length/6)===0) && <text x={x(i)} y={height-10} fill="#9AADC0" textAnchor="middle" fontSize="12">{formatPeriodLabel(point.period,granularity,language)}</text>}
          <rect x={x(i)-band/2} y={pad.top} width={band} height={plotHeight} fill="transparent" tabIndex={0} role="img" aria-label={`${point.period}: ${formatCurrency(point.totalRevenue, unavailable)}`} onMouseEnter={() => setHoveredIndex(i)} onMouseLeave={() => setHoveredIndex(null)} onFocus={() => setHoveredIndex(i)} onBlur={() => setHoveredIndex(null)} onKeyDown={(event) => {if(event.key==='Escape') setHoveredIndex(null);}} />
        </g>)}
        {active && <foreignObject x={Math.min(width-300,Math.max(pad.left,x(hoveredIndex)-140))} y={pad.top} width="285" height={viewMode === 'total' ? 100 : 280} pointerEvents="none"><div className="ra-tooltip" role="tooltip"><strong>{tooltipDate}</strong>{tooltipKeys.map((key) => <div key={key}><span>{sourceLabel(key)}</span><b>{formatCurrency(active[key], unavailable)}</b></div>)}</div></foreignObject>}
      </svg>
    </div> : <EmptyState text={t('adminPages.revenueUi.trend.empty')} />}
    {viewMode === 'bySource' && <div className="ra-chart-legend ra-trend-legend" aria-label={t('adminPages.revenueUi.source.title')}>{Object.keys(SOURCE_COLORS).map((key) => <span key={key}><i style={{background:SOURCE_COLORS[key]}} />{t(`adminPages.revenueUi.source.${key === 'bookingRevenue' ? 'booking' : key === 'serviceRevenue' ? 'service' : key === 'packageRevenue' ? 'package' : key === 'parkingRevenue' ? 'parking' : key === 'violationRevenue' ? 'violation' : 'transfer'}`)}</span>)}</div>}
    <span className="sr-only">{reduceMotion ? t('adminPages.revenueUi.reducedMotion', { defaultValue: 'Reduced motion enabled.' }) : ''}</span>
  </section>;
}

/* ── Revenue by Source ─────────────────────────────────────────────────── */

function RevenueBySourceSection({ summary }) {
  const { t } = useLanguage();
  const unavailable = t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' });
  const total = signed(summary.sourceCompositionTotal);
  const sources = Object.keys(SOURCE_COLORS);
  const valid = total !== null && sources.every((key) => signed(summary[key]) !== null);

  return <section className="ra-sources"><div className="ra-section-heading"><div><h2><BarChart3 size={20} />{t('adminPages.revenueUi.source.title')}</h2><p>{t('adminPages.revenueUi.source.description', { defaultValue: 'Same selected period; refunds already deducted from booking/service.' })}</p></div></div>
    {valid && total > 0 ? <div className="ra-donut-layout"><div className="ra-donut">
      <svg viewBox="0 0 200 200" role="img" aria-label={t('adminPages.revenueUi.source.compositionAria', { defaultValue: 'Revenue composition' })}><circle cx="100" cy="100" r="78" fill="none" stroke="#16212A" strokeWidth="26" />
        {sources.map((key,index) => {const length=Number(summary[key])/total*100; const start=sources.slice(0,index).reduce((sum,item)=>sum+Number(summary[item])/total*100,0); const sourceKey = key === 'bookingRevenue' ? 'booking' : key === 'serviceRevenue' ? 'service' : key === 'packageRevenue' ? 'package' : key === 'parkingRevenue' ? 'parking' : key === 'violationRevenue' ? 'violation' : 'transfer'; return length>0 && !sources.some(source => Number(summary[source]) < 0) ? <circle key={key} cx="100" cy="100" r="78" fill="none" stroke={SOURCE_COLORS[key]} strokeWidth="26" pathLength="100" strokeDasharray={`${length} ${100-length}`} strokeDashoffset={-start} transform="rotate(-90 100 100)"><title>{`${t(`adminPages.revenueUi.source.${sourceKey}`)}: ${formatCurrency(summary[key], unavailable)}`}</title></circle> : null;})}
      </svg><div><strong>{formatNumber(total, unavailable)}</strong><span>VND</span><small>{t('adminPages.revenueUi.cards.total')}</small></div>
    </div><div className="ra-source-legend">{sources.map((key) => { const sourceKey = key === 'bookingRevenue' ? 'booking' : key === 'serviceRevenue' ? 'service' : key === 'packageRevenue' ? 'package' : key === 'parkingRevenue' ? 'parking' : key === 'violationRevenue' ? 'violation' : 'transfer'; return <div key={key}><span><i style={{background:SOURCE_COLORS[key]}} />{t(`adminPages.revenueUi.source.${sourceKey}`)}</span><span>{pct(summary[key],total).toFixed(1)}%</span><b>{formatCurrency(summary[key], unavailable)}</b></div>; })}</div></div> : <EmptyState text={valid ? t('adminPages.revenueUi.trend.empty') : t('adminPages.revenueUi.source.empty', { defaultValue: 'Revenue composition unavailable.' })} />}
  </section>;
}

/* ── Vehicle Traffic ──────────────────────────────────────────────────── */

function VehicleTrafficSection({ traffic, trafficSummary, granularity }) {
  const { t, language } = useLanguage();
  const unavailable = t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' });
  const [activePeriod, setActivePeriod] = useState(null);
  const valid = Array.isArray(traffic) && traffic.every((point) => point.period && ['entries','exits'].every((key) => safe(point[key]) !== null && Number.isInteger(Number(point[key]))));
  const points = valid ? traffic : [];
  const maxTraffic = Math.max(...points.flatMap((point) => [safe(point.entries),safe(point.exits)]),1);
  const width=640; const height=230; const pad={left:36,right:12,top:14,bottom:32};
  const band=(width-pad.left-pad.right)/Math.max(points.length,1); const bar=Math.min(22,band*.3);
  const y=(value)=>pad.top+(height-pad.top-pad.bottom)*(1-value/maxTraffic);
  const hasTraffic=points.some((point)=>point.entries>0 || point.exits>0);
  const activeIndex = points.findIndex((point) => point.period === activePeriod);
  const activePoint = points[activeIndex];
  return <section className="ra-traffic"><div className="ra-section-heading"><div><h2><WalletCards size={20} />{t('adminPages.revenueUi.traffic.title')}</h2><p>{t('adminPages.revenueUi.traffic.subtitle')}</p></div></div>
    <div className="ra-traffic-toolbar">
    <div className="ra-traffic-summary"><span>{t('adminPages.revenueUi.traffic.entries')} <b>{formatNumber(trafficSummary.totalEntries, t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' }))}</b></span><span>{t('adminPages.revenueUi.traffic.exits')} <b>{formatNumber(trafficSummary.totalExits, t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' }))}</b></span><span>{t('adminPages.revenueUi.traffic.parked')} <b>{formatNumber(trafficSummary.currentlyParked, t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' }))}</b></span></div>
    <div className="ra-chart-legend"><span><i style={{background:'#34D399'}} />{t('adminPages.revenueUi.traffic.entries')}</span><span><i style={{background:'#FB7185'}} />{t('adminPages.revenueUi.traffic.exits')}</span></div>
    </div>
    {valid && hasTraffic ? <div className="ra-chart-scroll"><svg viewBox={`0 0 ${width} ${height}`} className="ra-traffic-chart" role="img" aria-label={t('adminPages.revenueUi.traffic.chartLabel')}>
      <defs>{[['entries','#34D399'],['exits','#FB7185']].map(([key,color])=><linearGradient key={key} id={`ra-traffic-${key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} /><stop offset="100%" stopColor={color} stopOpacity=".25" /></linearGradient>)}</defs>
      {[0,.5,1].map((ratio)=><g key={ratio}><line x1={pad.left} x2={width-pad.right} y1={y(maxTraffic*ratio)} y2={y(maxTraffic*ratio)} stroke="#24313A" /><text x={pad.left-6} y={y(maxTraffic*ratio)+4} fill="#9AADC0" textAnchor="end" fontSize="11">{formatNumber(Math.round(maxTraffic*ratio), unavailable)}</text></g>)}
      {points.map((point, i) => {
        const center = pad.left + band * (i + .5);
        return <g key={point.period}>
          {['entries', 'exits'].map((key, j) => <rect key={key} data-series={key} data-count={point[key]} x={center + (j === 0 ? -bar - 1 : 1)} y={y(point[key])} width={bar} height={y(0) - y(point[key])} rx="2" fill={`url(#ra-traffic-${key})`} opacity={activePoint && activeIndex !== i ? .45 : 1} />)}
          {(points.length <= 7 || i === 0 || i === points.length - 1 || i % Math.ceil(points.length / 5) === 0) && <text x={center} y={height - 8} textAnchor="middle" fill="#9AADC0" fontSize="11">{formatPeriodLabel(point.period, granularity, language)}</text>}
          <path d={`M ${center-band/2} ${pad.top} h ${band} v ${height-pad.top-pad.bottom} h ${-band} Z`} fill="transparent" tabIndex={0} role="img" aria-label={`${point.period}: ${t('adminPages.revenueUi.traffic.entries')}: ${formatNumber(point.entries, t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' }))}, ${t('adminPages.revenueUi.traffic.exits')}: ${formatNumber(point.exits, t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' }))}`} onPointerEnter={() => setActivePeriod(point.period)} onPointerLeave={() => setActivePeriod(null)} onFocus={() => setActivePeriod(point.period)} onBlur={() => setActivePeriod(null)} onKeyDown={(event) => { if (event.key === 'Escape') setActivePeriod(null); }} />
        </g>;
      })}
      {activePoint && <foreignObject x={Math.min(width - 222, Math.max(pad.left, pad.left + band * (activeIndex + .5) - 105))} y={pad.top + 4} width="210" height="130" pointerEvents="none"><div className="ra-tooltip ra-traffic-tooltip" role="tooltip"><strong>{activePoint.period}</strong><div><span>{t('adminPages.revenueUi.traffic.entries')}</span><b style={{color:'#34D399'}}>{formatNumber(activePoint.entries, t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' }))}</b></div><div><span>{t('adminPages.revenueUi.traffic.exits')}</span><b style={{color:'#FB7185'}}>{formatNumber(activePoint.exits, t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' }))}</b></div></div></foreignObject>}
    </svg></div> : <EmptyState text={valid ? t('adminPages.revenueUi.traffic.empty') : t('adminPages.revenueUi.traffic.unavailable', { defaultValue: 'Vehicle traffic unavailable.' })} />}
  </section>;
}

/* ── Status Distribution ──────────────────────────────────────────────── */

function StatusDistributionSection({ statusDistribution, reduceMotion }) {
  const { t } = useLanguage();
  const unavailable = t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' });
  const statusRows = statusDistribution?.byStatus || [];
  const valid = statusDistribution && safe(statusDistribution.totalBookings) !== null && Array.isArray(statusDistribution.byStatus) && statusRows.every((row)=>safe(row.count)!==null) && statusRows.reduce((sum,row)=>sum+Number(row.count),0)===Number(statusDistribution.totalBookings);
  const totalBookings = safe(statusDistribution?.totalBookings);
  const size = 130; // COMPACT
  const strokeWidth = 14;
  const radius = (size - strokeWidth) / 2;
  const circumference = radius * 2 * Math.PI;


  return (
    <motion.section initial={reduceMotion ? false : { opacity: 0, y: 12 }} animate={reduceMotion ? undefined : { opacity: 1, y: 0 }}>
      <div className="mb-5">
        <h3 className="text-[16px] font-bold text-white">{t('adminPages.revenueUi.status.title')}</h3>
        <p className="mt-0.5 text-[12px] text-slate-400">{t('adminPages.revenueUi.status.subtitle')}</p>
      </div>
      {valid && statusRows.length > 0 && totalBookings > 0 ? (
        <div className="flex flex-row items-center gap-8">
          <div className="relative shrink-0" style={{ width: size, height: size }}>
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
              <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="rgba(255,255,255,0.04)" strokeWidth={strokeWidth} />
              {statusRows.map((row, index) => {
                const ratio = safe(row.count) / totalBookings;
                if (ratio === 0) return null;
                const dashArray = `${ratio * circumference} ${circumference}`;
                const dashOffset = -statusRows.slice(0, index).reduce((sum, item) => sum + Number(item.count) / totalBookings * circumference, 0);
                return (
                  <circle key={row.status} cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={statusTone(row.status).color} strokeWidth={strokeWidth} strokeDasharray={dashArray} strokeDashoffset={dashOffset} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
                );
              })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center pt-1">
              <span className="text-xl font-black leading-none text-white">{formatNumber(totalBookings)}</span>
              <span className="mt-0.5 text-[8px] font-bold uppercase tracking-wider text-slate-500">{t('adminPages.revenueUi.status.bookings')}</span>
            </div>
          </div>
          <div className="flex-1 space-y-2.5">
            {statusRows.map((row) => {
              const tone = statusTone(row.status);
              const percent = pct(row.count, totalBookings);
              return (
                <div key={row.status} className="flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: tone.color }} />
                    <span className="font-bold text-slate-200">{t(`adminPages.revenueUi.statusLabels.${String(row.status).toLowerCase()}`, { defaultValue: tone.label })}</span>
                  </div>
                  <span className="font-semibold tabular-nums text-slate-400">
              <span className="mr-2 text-white">{formatNumber(row.count, unavailable)}</span>{percent.toFixed(1)}%
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <EmptyState text={valid ? t('adminPages.revenueUi.status.empty') : t('adminPages.revenueUi.status.unavailable', { defaultValue: 'Booking status distribution unavailable.' })} />
      )}
    </motion.section>
  );
}

/* ── Package Value ────────────────────────────────────────────────────── */

function PackageValueSection({ packageBreakdown }) {
  const { t } = useLanguage();
  const unavailable = t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' });
  const rows = packageBreakdown ? [...packageBreakdown].sort((a,b)=>Number(b.totalAmount)-Number(a.totalAmount)) : null;
  const total = rows?.reduce((sum,row)=>sum+Number(row.totalAmount),0) || 0;
  const labels = ['#', t('adminPages.revenueUi.package.name', { defaultValue: 'Package Name' }), t('adminPages.revenueUi.package.type', { defaultValue: 'Type' }), t('adminPages.revenueUi.package.purchases'), t('adminPages.revenueUi.package.renewals'), t('adminPages.revenueUi.package.revenue', { defaultValue: 'Revenue' }), t('adminPages.revenueUi.package.share', { defaultValue: 'Share' })];
  return <section className="ra-packages"><div className="ra-section-heading"><div><h2><Crown size={20} />{t('adminPages.revenueUi.package.title')}</h2><p>{t('adminPages.revenueUi.package.subtitle')}</p></div></div>
    {rows?.length ? <div className="ra-table-scroll"><table className="admin-responsive-table"><thead><tr>{labels.map((label)=><th key={label}>{label}</th>)}</tr></thead><tbody>{rows.map((row,index)=>{const share=total>0?Number(row.totalAmount)/total*100:0; return <tr key={row.packageId || `${row.packageName}-${index}`}><td data-label={labels[0]}>{index+1}</td><td data-label={labels[1]}><strong>{row.packageName || t('adminPages.revenueUi.package.archived')}</strong>{!row.isActive && <small>{t('adminPages.revenueUi.package.archivedSuffix')}</small>}</td><td data-label={labels[2]}>{row.packageType || unavailable}</td><td data-label={labels[3]}>{formatNumber(row.purchaseCount, unavailable)}</td><td data-label={labels[4]}>{formatNumber(row.renewalCount, unavailable)}</td><td data-label={labels[5]}>{formatCurrency(row.totalAmount, unavailable)}</td><td data-label={labels[6]}><span>{share.toFixed(1)}%</span><div className="ra-share-track"><i style={{width:`${share}%`}} /></div></td></tr>;})}</tbody></table></div> : <EmptyState text={rows ? t('adminPages.revenueUi.package.empty') : t('adminPages.revenueUi.package.unavailableBreakdown', { defaultValue: 'Package breakdown unavailable: reporting attribution is missing or does not reconcile.' })} />}
  </section>;
}

function RecentRevenueTransactions({ transactions, pagination, onPageChange, loading }) {
  const { t, language } = useLanguage();
  const unavailable = t('adminPages.revenueUi.unavailable', { defaultValue: 'Unavailable' });
  const valid = Array.isArray(transactions) && transactions.every(row => row.id && row.paidAt && !Number.isNaN(new Date(row.paidAt).getTime()) && safe(row.amount) !== null);
  const rows = valid ? transactions : [];
  const { page = 1, totalPages = 1, total = 0 } = pagination || {};
  const firstPage = Math.max(1, Math.min(page - 3, totalPages - 6));
  const labels = [t('adminPages.revenueAnalyticsExtra.transactions.dateTime'), t('adminPages.revenueAnalyticsExtra.transactions.description'), t('adminPages.revenueAnalyticsExtra.transactions.amount'), t('adminPages.revenueAnalyticsExtra.transactions.status'), t('adminPages.revenueAnalyticsExtra.transactions.method')];
  return <section className="ra-transactions" aria-busy={loading}>
    <div className="ra-section-heading"><div><h2><WalletCards size={20} />{t('adminPages.revenueAnalyticsExtra.transactions.title')}</h2><p>{t('adminPages.revenueAnalyticsExtra.transactions.subtitle')}</p></div></div>
    <div className="ra-transaction-table"><table className="admin-responsive-table"><colgroup>{['date', 'description', 'amount', 'status', 'method'].map(key => <col key={key} className={`ra-col-${key}`} />)}</colgroup><thead><tr>{labels.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>
      {rows.length ? rows.map(row => {
        const dateLocale = language === 'vi' ? 'vi-VN' : 'en-GB';
        const fullDate = new Date(row.paidAt).toLocaleString(dateLocale, { timeZone: 'Asia/Ho_Chi_Minh' });
        const shortDate = new Date(row.paidAt).toLocaleString(dateLocale, { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
        const typeLabel = {
          PAYMENT: t('adminPages.revenueAnalyticsExtra.transactions.payment'), REFUND: t('adminPages.revenueAnalyticsExtra.transactions.refund'), TRANSFER_FEE: t('adminPages.revenueAnalyticsExtra.transactions.transferFee'),
          VIOLATION: t('adminPages.revenueUi.source.violation'), VIOLATION_REFUND: `${t('adminPages.revenueAnalyticsExtra.transactions.refund')} · ${t('adminPages.revenueUi.source.violation')}`,
          PACKAGE_PURCHASE: t('adminPages.revenueAnalyticsExtra.transactions.packagePurchase'), PACKAGE_RENEWAL: t('adminPages.revenueAnalyticsExtra.transactions.packageRenewal'),
        }[row.type] || row.type?.replaceAll('_', ' ').toLowerCase();
        const detail = row.description || '';
        const description = typeLabel && !detail.toLowerCase().includes(typeLabel.toLowerCase())
          ? `${typeLabel}${detail ? `: ${detail}` : ''}`
          : detail || typeLabel || t('adminPages.revenueUi.package.unavailable', { defaultValue: 'Unavailable' });
        return <tr key={row.id}>
          <td data-label={labels[0]}><time dateTime={row.paidAt} title={`${fullDate} ICT`}>{shortDate}</time>{row.dateBasis === 'legacy_created_at' && <small>{t('adminPages.revenueAnalyticsExtra.transactions.legacyDate')}</small>}</td>
          <td data-label={labels[1]}><span className="ra-transaction-description" title={description} tabIndex={0}>{description}</span></td>
          <td data-label={labels[2]} className="ra-transaction-amount">{row.type === 'REFUND' ? '- ' : ''}{formatCurrency(row.amount, unavailable)}</td>
          <td data-label={labels[3]}><span className="ra-transaction-status" style={{ color: statusTone(row.status).color }}>{t(`adminPages.revenueUi.statusLabels.${String(row.status || '').toLowerCase()}`, { defaultValue: statusTone(row.status).label })}</span></td>
          <td className="ra-transaction-method" data-label={labels[4]}>{row.paymentMethod ? row.paymentMethod.toUpperCase() : t('adminPages.revenueUi.package.unavailable', { defaultValue: 'Unavailable' })}</td>
        </tr>;
      }) : <tr><td colSpan={5}>{valid ? t('adminPages.revenueAnalyticsExtra.transactions.empty') : t('adminPages.revenueAnalyticsExtra.transactions.unavailable')}</td></tr>}
    </tbody></table></div>
    <nav className="ra-pagination" aria-label={t('adminPages.revenueAnalyticsExtra.transactions.pagination')}>
      <span>{pagination && valid ? t('adminPages.revenueAnalyticsExtra.transactions.pageOf', { page, totalPages, total }) : t('adminPages.revenueAnalyticsExtra.transactions.paginationUnavailable')}</span>
      <div>
        <button disabled={loading || !pagination || !valid || page <= 1} onClick={() => onPageChange(page - 1)}>&larr; {t('common.previous', { defaultValue: 'Prev' })}</button>
        {pagination && valid && Array.from({ length: Math.min(totalPages, 7) }, (_, index) => firstPage + index).map(number => <button key={number} aria-label={`Page ${number}`} aria-current={number === page ? 'page' : undefined} disabled={loading} onClick={() => onPageChange(number)}>{number}</button>)}
        <button disabled={loading || !pagination || !valid || page >= totalPages} onClick={() => onPageChange(page + 1)}>{t('common.next', { defaultValue: 'Next' })} &rarr;</button>
      </div>
    </nav>
  </section>;
}

/* ── Shared Components ────────────────────────────────────────────────── */

function EmptyState({ text }) {
  return <div className="rounded-xl border border-dashed border-white/[0.06] px-4 py-6 text-center text-xs font-semibold text-slate-500">{text}</div>;
}

function RevenueSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading...">
      <div className="h-12 w-full animate-pulse rounded bg-white/[0.02]" />
      <div className="border-t border-white/[0.04]" />
      <div className="h-[300px] w-full animate-pulse rounded bg-white/[0.02]" />
      <div className="border-t border-white/[0.04]" />
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="h-40 w-full animate-pulse rounded bg-white/[0.02]" />
        <div className="h-40 w-full animate-pulse rounded bg-white/[0.02]" />
      </div>
    </div>
  );
}
