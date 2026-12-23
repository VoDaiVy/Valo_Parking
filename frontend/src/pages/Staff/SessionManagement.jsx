import AnimatedNumber from '../../components/AnimatedNumber';
import { createPortal } from 'react-dom';
import PackageParkingBreakdown from '../../components/PackageParkingBreakdown';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Camera, ChevronLeft, ChevronRight, Loader2, Search, ShieldCheck, X, MonitorCheck, Car, CheckCircle2, Clock, RefreshCw, ZoomIn } from 'lucide-react';
import { getAllSessions } from '../../services/sessionService';
import { filterAndSortSessions, getPaginationPages, paginateSessions } from './sessionPagination.js';
import { matchesSessionTime } from './sessionTimeFilter.js';
import AdminDateTimePicker from '../../components/Admin/AdminDateTimePicker.jsx';
import StaffDropdown from './components/StaffDropdown.jsx';
import './components/staffManagement.css';
import './components/staffSessionManagement.css';
import '../Admin/sessionManagement.css';
import './components/sessionFilters.css';
import { sessionMetrics } from './sessionMetrics.js';
import './components/sessionDetails.css';
import { useLocation, useSearchParams } from 'react-router-dom';
import { createSessionVerification, verifiedSessionForQuery, sessionRowTarget, highlightSessionRow } from './sessionDeepLink.js';
import { useLanguage } from '../../i18n/hooks/useLanguage';

export default function SessionManagement() {
  const { t, language } = useLanguage();
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [manualSession, setSelectedSession] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateScope, setDateScope] = useState('today'); // 'today' | '7d' | '30d' | 'all'
  const [timeFilter, setTimeFilter] = useState({ mode: 'all', value: '', from: '', to: '' });
  const updateTimeFilter = (patch) => { setTimeFilter(previous => ({ ...previous, ...patch })); setCurrentPage(1); };
  const invalidTimeRange = timeFilter.mode === 'range' && timeFilter.from && timeFilter.to && timeFilter.from > timeFilter.to;
  const [sortBy, setSortBy] = useState('newest');
  const [previewImage, setPreviewImage] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const sessionIdQuery = searchParams.get('sessionId');
  const location = useLocation();
  const isAdminPage = location.pathname === '/admin/sessions';
  const [verification, setVerification] = useState({ status: 'idle' });
  const [verificationAttempt, setVerificationAttempt] = useState(0);
  const [rowFocus, setRowFocus] = useState(null);
  const verifier = useMemo(() => createSessionVerification(() => getAllSessions({ cache: 'no-store', date: dateScope === 'all' ? '' : dateScope }), (result) => {
    setVerification(result);
    if (result.sessions) {
      setSessions(result.sessions);
      setError('');
      setLoading(false);
    } else if (result.status !== 'loading') {
      setLoading(false);
      setError(t('sessionManagementUi.fetchErrorVi', { defaultValue: 'Unable to load parking sessions. Please try again.' }));
    }
  }), [setVerification, setSessions, setError, setLoading, t]);
  const adminDeepLink = isAdminPage && Boolean(sessionIdQuery);
  const verificationKey = `${location.key}:${verificationAttempt}`;
  const linkedSession = adminDeepLink ? verifiedSessionForQuery(verification, sessionIdQuery, verificationKey) : null;
  const selectedSession = adminDeepLink ? null : manualSession;
  const verificationStatus = verification.sessionId === sessionIdQuery && verification.requestKey === verificationKey
    ? verification.status : 'loading';
  const selectManualSession = (session) => {
    setSelectedSession(session);
    if (adminDeepLink) {
      verifier.cancel();
      const params = new URLSearchParams(searchParams);
      params.delete('sessionId');
      setSearchParams(params, { replace: true });
    }
  };

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    try {
      const response = await getAllSessions({ date: dateScope === 'all' ? '' : dateScope });
      if (response.ok && response.data?.success) {
        setSessions(response.data.data || []);
        setCurrentPage(1);
        setError('');
      } else {
        setError(response.data?.message || t('sessionManagementUi.fetchError', { defaultValue: 'Failed to load sessions. Please try again.' }));
      }
    } catch (error) {
      console.error('Failed to fetch sessions:', error);
      setError(t('sessionManagementUi.fetchError', { defaultValue: 'Failed to load sessions. Please try again.' }));
    } finally {
      setLoading(false);
    }
  }, [t, dateScope]);

  useEffect(() => {
    if (adminDeepLink) return;
    const timerId = setTimeout(fetchSessions, 0);
    return () => clearTimeout(timerId);
  }, [fetchSessions, adminDeepLink]);

  useEffect(() => {
    const timerId = setTimeout(() => {
      verifier.verify(isAdminPage ? 'admin' : 'staff', sessionIdQuery, verificationKey);
    }, 0);
    return () => { clearTimeout(timerId); verifier.cancel(); };
  }, [verifier, isAdminPage, sessionIdQuery, verificationKey]);

  useEffect(() => {
    const pageScroller = document.querySelector('main');
    pageScroller?.classList.add('scrollbar-hidden');

    return () => pageScroller?.classList.remove('scrollbar-hidden');
  }, []);

  useEffect(() => {
    if (!isAdminPage && sessions.length > 0 && sessionIdQuery) {
      const targetSession = sessions.find(s => s._id === sessionIdQuery);
      if (targetSession) {
        const timerId = setTimeout(() => {
          setSelectedSession(targetSession);
          const newParams = new URLSearchParams(searchParams);
          newParams.delete('sessionId');
          setSearchParams(newParams, { replace: true });
        }, 0);
        return () => clearTimeout(timerId);
      }
    }
  }, [sessions, sessionIdQuery, searchParams, setSearchParams, isAdminPage]);

  const formatDate = (dateString) => {
    if (!dateString) return '-';
    return new Date(dateString).toLocaleString(language === 'vi' ? 'vi-VN' : 'en-US', { timeZone: 'Asia/Ho_Chi_Minh' });
  };

  const formatPrice = (price) => {
    const formatter = new Intl.NumberFormat(language === 'vi' ? 'vi-VN' : 'en-US', {
      style: isAdminPage ? 'currency' : 'decimal',
      currency: 'VND',
      maximumFractionDigits: 0,
    });
    const amount = formatter.format(Number(price) || 0);
    return isAdminPage ? amount : `${amount} VND`;
  };

  const filteredSessions = useMemo(
    () => filterAndSortSessions(isAdminPage ? sessions.filter(session => matchesSessionTime(session.checkInTime, timeFilter)) : sessions, {
      searchQuery,
      status: statusFilter,
      sortBy,
    }),
    [sessions, searchQuery, statusFilter, sortBy, isAdminPage, timeFilter],
  );

  const pagination = useMemo(
    () => paginateSessions(filteredSessions, currentPage),
    [filteredSessions, currentPage],
  );
  const pageControls = useMemo(
    () => getPaginationPages(pagination.currentPage, pagination.totalPages),
    [pagination.currentPage, pagination.totalPages],
  );

  useEffect(() => {
    if (!linkedSession) return;
    const target = sessionRowTarget(linkedSession._id, verification.sessions);
    if (!target) return;
    const timer = setTimeout(() => {
      setSelectedSession(null);
      setSearchQuery('');
      setStatusFilter('all');
      setTimeFilter({ mode: 'all', value: '', from: '', to: '' });
      setSortBy('newest');
      setCurrentPage(target.page);
      setRowFocus({ ...target, requestKey: verificationKey });
    }, 0);
    return () => clearTimeout(timer);
  }, [linkedSession, verification.sessions, verificationKey]);

  useEffect(() => {
    if (!adminDeepLink || rowFocus?.requestKey !== verificationKey) return;
    return highlightSessionRow(document.getElementById(`session-row-${rowFocus.id.toLowerCase()}`));
  }, [rowFocus, adminDeepLink, verificationKey]);

  const [metricsNow, setMetricsNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setMetricsNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, [isAdminPage]);
  const metrics = useMemo(() => sessionMetrics(sessions, metricsNow), [sessions, metricsNow]);

  const renderSessionLayer = content => isAdminPage ? createPortal(content, document.body) : content;

  return (
    <div className={`g3-management-page g3-session-page ${isAdminPage ? 'admin-session-management' : 'staff-session-management'} min-h-full bg-[#080808] px-4 py-6 text-white sm:px-6 lg:px-8`}>
      {isAdminPage && <div className="pointer-events-none absolute inset-0 opacity-[0.035] [background-image:linear-gradient(rgba(255,255,255,.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.6)_1px,transparent_1px)] [background-size:46px_46px]" />}
      {adminDeepLink && verificationStatus !== 'verified' && (
        <div role={verificationStatus === 'loading' ? 'status' : 'alert'} className="mb-4 rounded-xl border border-yellow-500/20 bg-yellow-500/10 p-4 text-sm text-yellow-200">
          {verificationStatus === 'loading' ? t('sessionManagementUi.verifying', { defaultValue: 'Verifying the linked session...' })
            : verificationStatus === 'missing' ? t('sessionManagementUi.sessionNotFound', { defaultValue: 'Session not found.' })
              : verificationStatus === 'unavailable' ? t('sessionManagementUi.accessUnavailable', { defaultValue: 'Session access is unavailable. Check your sign-in and permissions.' })
                : t('sessionManagementUi.verifyFailed', { defaultValue: 'Unable to verify this session. Please try again.' })}
          {verificationStatus !== 'loading' && <button type="button" className="ml-3 underline" onClick={() => {
            setVerification({ sessionId: sessionIdQuery, status: 'loading', session: null });
            setVerificationAttempt((attempt) => attempt + 1);
          }}>{t('sessionManagementUi.retry', { defaultValue: 'Retry' })}</button>}
        </div>
      )}
      <div className="g3-management-content g3-header mb-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          {isAdminPage ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">{t('sessionManagementUi.title', { defaultValue: 'Session Management' })}</h1>
              <div className="inline-flex shrink-0 items-center gap-2 rounded-full border border-yellow-500/20 bg-yellow-500/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-yellow-300">
                <MonitorCheck size={12} /> {t('sessionManagementUi.badge', { defaultValue: 'Session Manager' })}
              </div>
            </div>
          ) : <h1 className="text-4xl font-black tracking-tight text-white sm:text-5xl">{t('sessionManagementUi.title', { defaultValue: 'Session Management' })}</h1>}
          <p className="g3-subtitle mt-0.5 text-sm font-medium text-blue-200/60">{t('sessionManagementUi.subtitle', { defaultValue: 'Monitor vehicle entry/exit and security images.' })}</p>
        </div>

        <div className={isAdminPage ? 'admin-session-header-actions' : 'staff-session-header-actions'}>
        {isAdminPage && <button type="button" onClick={() => {
          if (loading) return;
          if (adminDeepLink) {
            setLoading(true);
            setVerificationAttempt((attempt) => attempt + 1);
          } else {
            fetchSessions();
          }
        }} disabled={loading} title={t('sessionManagementUi.refresh', { defaultValue: 'Refresh sessions' })} aria-label={t('sessionManagementUi.refresh', { defaultValue: 'Refresh sessions' })} aria-busy={loading} className="admin-session-refresh">
          <RefreshCw size={14} aria-hidden="true" className={loading ? 'animate-spin motion-reduce:animate-none' : ''} />
        </button>}
        {!isAdminPage && <button type="button" onClick={fetchSessions} disabled={loading} title={t('sessionManagementUi.refresh', { defaultValue: 'Refresh sessions' })} aria-label={t('sessionManagementUi.refresh', { defaultValue: 'Refresh sessions' })} className="staff-session-refresh">
          <RefreshCw size={17} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
        </button>}
        </div>
      </div>

      {isAdminPage && (
        <section aria-label={t('sessionManagementUi.adminSummary', { defaultValue: 'Admin session summary' })} aria-busy={loading} className="admin-session-metrics">
          {[
            { label: t('sessionManagementUi.totalSessions', { defaultValue: 'Total Sessions' }), value: metrics.total, Icon: MonitorCheck, note: t('sessionManagementUi.allRecorded', { defaultValue: 'All recorded sessions' }), tone: 'text-blue-300' },
            { label: t('sessionManagementUi.currentlyParked', { defaultValue: 'Currently Parked' }), value: metrics.parked, Icon: Car, note: t('sessionManagementUi.activeSessions', { defaultValue: 'Active sessions' }), tone: 'text-cyan-300' },
            { label: t('sessionManagementUi.completedToday', { defaultValue: 'Completed Today' }), value: metrics.completedToday, Icon: CheckCircle2, note: t('sessionManagementUi.checkoutsVietnam', { defaultValue: 'Checkouts in Vietnam time' }), tone: 'text-emerald-300' },
            { label: t('sessionManagementUi.completedSessions', { defaultValue: 'Completed Sessions' }), value: sessions.filter((session) => session.status === 'completed').length, Icon: CheckCircle2, note: t('sessionManagementUi.finishedSessions', { defaultValue: 'Finished parking sessions' }), tone: 'text-emerald-300' },
          ].map(({ label, value, Icon, note, tone }) => (
            <div key={label} className="admin-session-metric" title={loading ? t('sessionManagementUi.loadingShort', { defaultValue: 'Loading sessions' }) : error ? t('sessionManagementUi.apiUnavailable', { defaultValue: 'Session API unavailable' }) : note}>
              <Icon size={18} className={`shrink-0 ${tone}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-blue-200/55">{label}</p>
                {loading ? <div className="mt-1.5 h-6 w-16 animate-pulse rounded bg-white/10" aria-label={t('sessionManagementUi.loadingShort', { defaultValue: 'Loading' })} /> : (
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <p className="font-mono text-2xl font-black leading-none text-white">{error || value == null ? t('sessionManagementUi.unavailable', { defaultValue: 'N/A' }) : <AnimatedNumber value={value.toLocaleString(language === 'vi' ? 'vi-VN' : 'en-US')} />}</p>
                    <span className="truncate text-xs text-emerald-300">{error ? t('sessionManagementUi.unavailable', { defaultValue: 'Unavailable' }) : note}</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      {!isAdminPage && <section aria-label={t('sessionManagementUi.summary', { defaultValue: 'Session summary' })} className="g3-management-content staff-session-metrics">
        {[
          { label: t('sessionManagementUi.totalSessions', { defaultValue: 'Total Sessions' }), value: metrics.total, Icon: MonitorCheck, note: t('sessionManagementUi.staffTotalNote', { defaultValue: 'All sessions returned by the authorized session API; independent of table filters.' }) },
          { label: t('sessionManagementUi.currentlyParked', { defaultValue: 'Currently Parked' }), value: metrics.parked, Icon: Car, note: t('sessionManagementUi.activeSessions', { defaultValue: 'All sessions with active status.' }) },
          { label: t('sessionManagementUi.completedToday', { defaultValue: 'Completed Today' }), value: metrics.completedToday, Icon: CheckCircle2, note: t('sessionManagementUi.completedTodayNote', { defaultValue: 'Completed sessions checked out today in Vietnam time.' }) },
          { label: t('sessionManagementUi.needsAttention', { defaultValue: 'Needs Attention' }), value: metrics.needsAttention, Icon: Clock, note: metrics.needsAttention == null ? t('sessionManagementUi.unavailableTiming', { defaultValue: 'Unavailable: an active session has missing or invalid expected timing.' }) : t('sessionManagementUi.attentionNote', { defaultValue: 'Active sessions past their recorded expected duration.' }) },
        ].map(({ label, value, Icon, note }) => <article key={label} aria-label={label} title={loading ? t('sessionManagementUi.loadingData', { defaultValue: 'Loading session data' }) : error ? t('sessionManagementUi.unavailable', { defaultValue: 'Session data unavailable' }) : note} className="staff-session-metric">
          <Icon size={19} aria-hidden="true" />
          <div><p className="staff-session-metric-label">{label}</p><p className="staff-session-metric-value">{loading ? '...' : error ? '\u2014' : value == null ? <span className="staff-session-unavailable">{t('sessionManagementUi.unavailable', { defaultValue: 'Unavailable' })}</span> : <AnimatedNumber value={value} />}</p></div>
        </article>)}
      </section>}

      <section className="g3-management-content g3-session-panel overflow-hidden rounded-2xl border border-white/[0.07] bg-[#0b0b0b] shadow-[0_24px_80px_rgba(0,0,0,0.35)]">
        {!loading && !error && (
          <div className="g3-toolbar session-filters" data-invalid={invalidTimeRange || undefined} role="search" aria-label={t('sessionManagementUi.sessionFilters', { defaultValue: 'Parking session filters' })}>
            <div className="session-filter-grid">
              <div className="session-filter-field session-filter-search">
                <label className="sr-only" htmlFor="session-search">{t('sessionManagementUi.searchSessions', { defaultValue: 'Search sessions' })}</label>
                <div className="g3-search relative">
                  <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    id="session-search" type="search" value={searchQuery}
                    onChange={event => { setSearchQuery(event.target.value); setCurrentPage(1); }}
                    placeholder={`${t('sessionManagementUi.searchSessions', { defaultValue: 'Search sessions' })}...`}
                    className="h-11 w-full rounded-xl border border-white/10 bg-[#080808] pl-10 pr-4 text-sm text-white outline-none transition-colors placeholder:text-slate-500 focus:border-[#ffd555]/40 focus:ring-2 focus:ring-[#ffd555]/10"
                  />
                </div>
              </div>
              <div className="session-filter-field">
                <label className="sr-only" htmlFor="session-activity-period">{t('sessionManagementUi.activityPeriod', { defaultValue: 'Activity period' })}</label>
                <StaffDropdown id="session-activity-period" value={dateScope}
                  onChange={value => { setDateScope(value); setCurrentPage(1); }}
                  options={[
                    ['today', t('sessionManagementUi.todayOnly', { defaultValue: 'Today Only' })],
                    ['7d', t('sessionManagementUi.last7Days', { defaultValue: 'Last 7 Days' })],
                    ['30d', t('sessionManagementUi.last30Days', { defaultValue: 'Last 30 Days' })],
                    ['all', t('sessionManagementUi.allHistory', { defaultValue: 'All History' })],
                  ]}
                  ariaLabel={t('sessionManagementUi.activityPeriod', { defaultValue: 'Activity period' })}
                  className="w-full" menuClassName="min-w-max"
                />
              </div>
              <div className="session-filter-field">
                <label className="sr-only" htmlFor="session-status">{t('sessionManagementUi.status', { defaultValue: 'Status' })}</label>
                <StaffDropdown id="session-status" value={statusFilter}
                  onChange={value => { setStatusFilter(value); setCurrentPage(1); }}
                  options={[
                    ['all', t('sessionManagementUi.allStatuses', { defaultValue: 'All Statuses' })],
                    ['active', t('sessionManagementUi.active', { defaultValue: 'Active' })],
                    ['completed', t('sessionManagementUi.completed', { defaultValue: 'Completed' })],
                    ['cancelled', t('sessionManagementUi.cancelled', { defaultValue: 'Cancelled' })],
                  ]}
                  ariaLabel={t('sessionManagementUi.filterStatus', { defaultValue: 'Filter sessions by status' })}
                  className="w-full" menuClassName="min-w-max"
                />
              </div>
              <div className="session-filter-field session-filter-sort">
                <label className="sr-only" htmlFor="session-sort">{t('sessionManagementUi.sortLabel', { defaultValue: 'Sort by' })}</label>
                <StaffDropdown id="session-sort" value={sortBy}
                  onChange={value => { setSortBy(value); setCurrentPage(1); }}
                  options={[
                    ['newest', t('sessionManagementUi.newest', { defaultValue: 'Newest first' })],
                    ['oldest', t('sessionManagementUi.oldest', { defaultValue: 'Oldest first' })],
                    ['price-high', t('sessionManagementUi.priceHigh', { defaultValue: 'Price: high to low' })],
                    ['price-low', t('sessionManagementUi.priceLow', { defaultValue: 'Price: low to high' })],
                  ]}
                  ariaLabel={t('sessionManagementUi.sortSessions', { defaultValue: 'Sort sessions' })}
                  align="right" className="w-full" menuClassName="min-w-max"
                />
              </div>
            </div>
            {isAdminPage && (
              <section className="session-checkin-filter" aria-label={t('sessionManagementUi.filterByTime', { defaultValue: 'Filter by check-in time' })}>
                <div className="session-checkin-grid">
                  <div className="session-filter-field">
                    <label className="sr-only" htmlFor="session-checkin-mode">{t('sessionManagementUi.checkInFilter', { defaultValue: 'Check-in time' })}</label>
                    <StaffDropdown id="session-checkin-mode" value={timeFilter.mode}
                      onChange={mode => updateTimeFilter({ mode, value: '', from: '', to: '' })}
                      options={[
                        ['all', t('sessionManagementUi.anyCheckIn', { defaultValue: 'Any check-in time' })],
                        ['day', t('sessionManagementUi.byDay', { defaultValue: 'By day' })],
                        ['month', t('sessionManagementUi.byMonth', { defaultValue: 'By month' })],
                        ['year', t('sessionManagementUi.byYear', { defaultValue: 'By year' })],
                        ['range', t('sessionManagementUi.dateRange', { defaultValue: 'Date & Time Range' })],
                      ]}
                      ariaLabel={t('sessionManagementUi.timeFilter', { defaultValue: 'Time filter mode' })}
                      className="w-full" menuClassName="min-w-max"
                    />
                  </div>
                  {timeFilter.mode === 'range' ? (
                    <>
                      <div className="session-filter-field session-filter-range">
                        <label className="sr-only" htmlFor="session-checkin-from">{t('sessionManagementUi.from', { defaultValue: 'From' })}</label>
                        <AdminDateTimePicker id="session-checkin-from" language={language}
                          placeholder={t('sessionManagementUi.from', { defaultValue: 'From' })}
                          label={t('sessionManagementUi.checkInFrom', { defaultValue: 'Check-in from (Vietnam time)' })}
                          value={timeFilter.from} onChange={from => updateTimeFilter({ from })} />
                      </div>
                      <div className="session-filter-field session-filter-range">
                        <label className="sr-only" htmlFor="session-checkin-to">{t('sessionManagementUi.to', { defaultValue: 'To' })}</label>
                        <AdminDateTimePicker id="session-checkin-to" language={language}
                          placeholder={t('sessionManagementUi.to', { defaultValue: 'To' })}
                          label={t('sessionManagementUi.checkInTo', { defaultValue: 'Check-in to (Vietnam time)' })}
                          value={timeFilter.to} onChange={to => updateTimeFilter({ to })} />
                      </div>
                    </>
                  ) : timeFilter.mode !== 'all' && (
                    <div className="session-filter-field session-filter-date">
                      <label className="sr-only" htmlFor="session-checkin-value">{timeFilter.mode === 'day'
                        ? t('sessionManagementUi.date', { defaultValue: 'Date' })
                        : timeFilter.mode === 'month' ? t('sessionManagementUi.month', { defaultValue: 'Month' })
                          : t('sessionManagementUi.year', { defaultValue: 'Year' })}</label>
                      {timeFilter.mode === 'day' ? (
                        <AdminDateTimePicker id="session-checkin-value" mode="date" language={language}
                          panelClassName="session-date-picker-panel"
                          label={t('sessionManagementUi.date', { defaultValue: 'Date' })}
                          value={timeFilter.value ? `${timeFilter.value}T00:00` : ''}
                          onChange={value => updateTimeFilter({ value: value.slice(0, 10) })} />
                      ) : (
                        <input id="session-checkin-value"
                          type={timeFilter.mode === 'month' ? 'month' : 'number'}
                          min={timeFilter.mode === 'year' ? '1000' : undefined}
                          max={timeFilter.mode === 'year' ? '9999' : undefined}
                          placeholder={t('sessionManagementUi.yearPlaceholder', { defaultValue: 'YYYY' })}
                          value={timeFilter.value} onChange={event => updateTimeFilter({ value: event.target.value })}
                          className="h-11 w-full rounded-xl border border-white/10 bg-[#111] px-3 text-sm text-white outline-none focus:border-yellow-300/50 [color-scheme:dark]"
                        />
                      )}
                    </div>
                  )}
                  {timeFilter.mode !== 'all' && <button type="button" className="session-clear-time"
                    aria-label={t('sessionManagementUi.clearTime', { defaultValue: 'Clear time filter' })}
                    title={t('sessionManagementUi.clearTime', { defaultValue: 'Clear time filter' })}
                    onClick={() => updateTimeFilter({ mode: 'all', value: '', from: '', to: '' })}>
                    <X size={15} aria-hidden="true" />
                  </button>}
                </div>
                {invalidTimeRange && <p role="alert" className="sr-only">{t('sessionManagementUi.invalidTimeRange', { defaultValue: 'End time must be on or after start time.' })}</p>}
              </section>
            )}
          </div>
        )}



        {loading ? (
          <div className="flex min-h-64 flex-col items-center justify-center gap-3 px-6 py-14 text-center text-slate-500">
            <Loader2 size={24} className="animate-spin text-[#d7b94a]" />
            <p className="text-sm font-semibold">{t('sessionManagementUi.loading', { defaultValue: 'Loading sessions...' })}</p>
          </div>
        ) : error ? (
          <div className="flex min-h-64 flex-col items-center justify-center gap-3 border border-red-500/10 bg-red-500/[0.04] px-6 py-14 text-center" role="alert">
            <div className="grid h-11 w-11 place-items-center rounded-xl border border-red-400/20 bg-red-500/10 text-red-300">
              <AlertTriangle size={20} />
            </div>
            <div>
              <p className="text-sm font-black text-red-200">{t('sessionManagementUi.unavailable', { defaultValue: 'Session data unavailable' })}</p>
              <p className="mt-1 text-xs font-medium text-red-300/65">{error}</p>
            </div>
          </div>
        ) : (
          <>
            <div className="g3-table-scroll overflow-x-auto [scrollbar-color:rgba(255,213,85,.24)_transparent] [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[#d7b94a]/25">
              <table className="admin-responsive-table w-full border-collapse text-left text-sm whitespace-nowrap">
              <thead className="bg-[#14120c]">
                <tr>
                  <th className="border-b border-[#ffd555]/20 px-4 py-3 text-[10px] font-black uppercase tracking-[0.1em] text-[#d7b94a]">{t('sessionManagementUi.licensePlate', { defaultValue: 'License Plate' })}</th>
                  <th className="border-b border-[#ffd555]/20 px-4 py-3 text-[10px] font-black uppercase tracking-[0.1em] text-[#d7b94a]">{t('sessionManagementUi.phone', { defaultValue: 'Phone' })}</th>
                  <th className="border-b border-[#ffd555]/20 px-4 py-3 text-[10px] font-black uppercase tracking-[0.1em] text-[#d7b94a]">{t('sessionManagementUi.status', { defaultValue: 'Status' })}</th>
                  <th className="border-b border-[#ffd555]/20 px-4 py-3 text-[10px] font-black uppercase tracking-[0.1em] text-[#d7b94a]">{t('sessionManagementUi.checkIn', { defaultValue: 'Check In' })}</th>
                  <th className="border-b border-[#ffd555]/20 px-4 py-3 text-[10px] font-black uppercase tracking-[0.1em] text-[#d7b94a]">{t('sessionManagementUi.checkOut', { defaultValue: 'Check Out' })}</th>
                  <th className="border-b border-[#ffd555]/20 px-4 py-3 text-[10px] font-black uppercase tracking-[0.1em] text-[#d7b94a]">{t('sessionManagementUi.price', { defaultValue: 'Price' })}</th>
                  <th className="border-b border-[#ffd555]/20 px-4 py-3 text-right text-[10px] font-black uppercase tracking-[0.1em] text-[#d7b94a]">{t('sessionManagementUi.actions', { defaultValue: 'Actions' })}</th>
                </tr>
              </thead>
                <tbody>
                {pagination.items.map(session => (
                  <tr key={session._id} id={`session-row-${String(session._id).toLowerCase()}`} className="g3-data-row border-b border-white/[0.06] transition-colors duration-200 last:border-b-0 hover:bg-white/[0.025]">
                    <td data-label={t('sessionManagementUi.licensePlate', { defaultValue: 'License Plate' })} className="g3-plate px-4 py-3 font-black tracking-[0.02em] text-white">{session.licensePlate}</td>
                    <td data-label={t('sessionManagementUi.phone', { defaultValue: 'Phone' })} className="px-4 py-3 font-medium text-slate-400">{session.phone || '-'}</td>
                    <td data-label={t('sessionManagementUi.status', { defaultValue: 'Status' })} className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.08em] ${
                        session.status === 'active' ? 'border-blue-400/20 bg-blue-500/10 text-blue-300' :
                        session.status === 'completed' ? 'border-emerald-400/20 bg-emerald-500/10 text-emerald-300' :
                        'border-white/10 bg-white/5 text-slate-400'
                      }`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${session.status === 'active' ? 'bg-blue-400' : session.status === 'completed' ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                        {t(`sessionManagementUi.${session.status}`, { defaultValue: session.status })}
                      </span>
                    </td>
                    <td data-label={t('sessionManagementUi.checkIn', { defaultValue: 'Check In' })} className="px-4 py-3 font-medium tabular-nums text-slate-400">{formatDate(session.checkInTime)}</td>
                    <td data-label={t('sessionManagementUi.checkOut', { defaultValue: 'Check Out' })} className="px-4 py-3 font-medium tabular-nums text-slate-400">{formatDate(session.checkOutTime)}</td>
                    <td data-label={t('sessionManagementUi.price', { defaultValue: 'Price' })} className="g3-price px-4 py-3 font-black tabular-nums text-[#d7b94a]">{formatPrice(session.totalPrice)}</td>
                    <td data-label={t('sessionManagementUi.actions', { defaultValue: 'Actions' })} className="px-4 py-3 text-right">
                      <button
                        onClick={() => selectManualSession(session)}
                        className="g3-action inline-flex items-center gap-1.5 rounded-lg border border-[#ffd555]/15 bg-[#ffd555]/[0.04] px-3 py-1.5 text-xs font-black text-[#e4c957] transition-all duration-200 hover:border-[#ffd555]/35 hover:bg-[#ffd555]/10 hover:text-[#ffe58a] focus:outline-none focus:ring-2 focus:ring-[#ffd555]/30 active:scale-[0.98]"
                      >
                        <ShieldCheck size={14} /> {t('sessionManagementUi.viewDetails', { defaultValue: 'View Details' })}
                      </button>
                    </td>
                  </tr>
                ))}
                {pagination.totalItems === 0 && (
                  <tr>
                    <td colSpan="7" className="px-6 py-16 text-center">
                      <Camera size={28} className="mx-auto text-slate-700" />
                      <p className="mt-3 text-sm font-bold text-slate-400">
                        {sessions.length === 0 ? t('sessionManagementUi.noSessions', { defaultValue: 'No sessions found.' }) : t('sessionManagementUi.noMatching', { defaultValue: 'No matching sessions.' })}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        {sessions.length === 0
                          ? t('sessionManagementUi.noSessionsHint', { defaultValue: 'Vehicle entry and exit records will appear here.' })
                          : t('sessionManagementUi.noMatchingHint', { defaultValue: 'Try changing your search or filters.' })}
                      </p>
                    </td>
                  </tr>
                )}
                </tbody>
              </table>
            </div>

            {(!isAdminPage || pagination.totalItems > 0) && (
              <div className="g3-pagination flex flex-col gap-4 border-t border-white/[0.07] bg-[#0d0d0d] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <p className="text-xs font-semibold text-slate-500">
                  {!isAdminPage ? t('sessionManagementUi.pageOf', { defaultValue: 'Page {{page}} of {{totalPages}} · {{results}} results', page: pagination.currentPage, totalPages: pagination.totalPages, results: pagination.totalItems }) : <>{t('sessionManagementUi.showing', { defaultValue: 'Showing' })}{' '}
                  <span className="text-slate-300">{pagination.startIndex + 1}-{pagination.endIndex}</span>
                  {' '}{t('sessionManagementUi.of', { defaultValue: 'of' })} <span className="text-slate-300">{pagination.totalItems}</span> {t('sessionManagementUi.sessions', { defaultValue: 'sessions' })}
                  {pagination.totalItems !== sessions.length && (
                    <span className="ml-1 text-slate-600">({sessions.length} {t('sessionManagementUi.total', { defaultValue: 'total' })})</span>
                  )}
                  <span className="ml-2 text-[#d7b94a]/70">{t('sessionManagementUi.perPage', { defaultValue: '15 per page' })}</span></>}
                </p>

                <nav className="flex items-center gap-1.5" aria-label={t('sessionManagementUi.pagination', { defaultValue: 'Session pagination' })}>
                  <button
                    type="button"
                    onClick={() => setCurrentPage(pagination.currentPage - 1)}
                    disabled={pagination.currentPage === 1}
                    className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 text-slate-400 transition-colors hover:border-[#ffd555]/30 hover:bg-[#ffd555]/10 hover:text-[#ffe58a] focus:outline-none focus:ring-2 focus:ring-[#ffd555]/30 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-white/10 disabled:hover:bg-transparent disabled:hover:text-slate-400"
                    aria-label={t('sessionManagementUi.previousPage', { defaultValue: 'Previous page' })}
                  >
                    <ChevronLeft size={16} />
                  </button>

                  {pageControls.map(page => (
                    typeof page === 'number' ? (
                      <button
                        key={page}
                        type="button"
                        onClick={() => setCurrentPage(page)}
                        className={`h-9 min-w-9 rounded-lg border px-2 text-xs font-black transition-colors focus:outline-none focus:ring-2 focus:ring-[#ffd555]/30 ${
                          page === pagination.currentPage
                            ? 'border-[#ffd555]/60 bg-[#d7b94a] text-[#080808]'
                            : 'border-white/10 text-slate-400 hover:border-[#ffd555]/30 hover:bg-[#ffd555]/10 hover:text-[#ffe58a]'
                        }`}
                        aria-current={page === pagination.currentPage ? 'page' : undefined}
                        aria-label={t('sessionManagementUi.pageLabel', { defaultValue: 'Page {{page}}', page })}
                      >
                        {page}
                      </button>
                    ) : (
                      <span key={page} className="grid h-9 min-w-7 place-items-center text-xs font-bold text-slate-600" aria-hidden="true">
                        ...
                      </span>
                    )
                  ))}

                  <button
                    type="button"
                    onClick={() => setCurrentPage(pagination.currentPage + 1)}
                    disabled={pagination.currentPage === pagination.totalPages}
                    className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 text-slate-400 transition-colors hover:border-[#ffd555]/30 hover:bg-[#ffd555]/10 hover:text-[#ffe58a] focus:outline-none focus:ring-2 focus:ring-[#ffd555]/30 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-white/10 disabled:hover:bg-transparent disabled:hover:text-slate-400"
                    aria-label={t('sessionManagementUi.nextPage', { defaultValue: 'Next page' })}
                  >
                    <ChevronRight size={16} />
                  </button>
                </nav>
              </div>
            )}
          </>
        )}
      </section>

      {/* Detail Modal */}
      {selectedSession && renderSessionLayer(
        <div className={`g4-session-details ${(selectedSession.packageContext || selectedSession.pricingBreakdown?.appliedEntitlement) ? (isAdminPage ? 'admin-session-details--coverage' : 'g4-session-details--coverage') : ''} fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm`}>
          <div
            className="g4-session-dialog flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden rounded-2xl border border-[#ffd555]/15 bg-[#111111] text-white shadow-2xl"
            style={{
              maxWidth: isAdminPage
                ? ((selectedSession.packageContext || selectedSession.pricingBreakdown?.appliedEntitlement) ? '1000px' : '850px')
                : ((selectedSession.packageContext || selectedSession.pricingBreakdown?.appliedEntitlement) ? '1040px' : '760px'),
            }}
          >
            <div className="g4-session-header flex shrink-0 items-center justify-between border-b border-[#ffd555]/15 bg-[#14120c] p-6">
              <div>
                <h3 className="g4-session-title text-xl font-bold text-[#ffd555]">{!isAdminPage && <Car size={21} aria-hidden="true" />}{t('sessionManagementUi.sessionDetails', { defaultValue: 'Session Details' })}</h3>
                <p className="g4-session-subtitle text-sm text-white/40">{t('sessionManagementUi.vehicleLabel', { defaultValue: 'Vehicle {{plate}}', plate: selectedSession.licensePlate })}</p>
              </div>
              <button 
                onClick={() => selectManualSession(null)}
                aria-label={t('sessionManagementUi.close', { defaultValue: 'Close' })}
                className="g4-session-dismiss flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/50 transition-colors hover:border-[#ffd555]/30 hover:bg-[#ffd555]/10 hover:text-[#ffd555]"
              >
                <X size={18} />
              </button>
            </div>
            
            <div className="g4-session-body grid min-h-0 grid-cols-2 gap-8 overflow-y-auto overscroll-contain p-6">
              {isAdminPage && selectedSession.packageContext && (
                <div className="admin-session-package-summary col-span-full">
                  <p className="admin-session-package-name">{selectedSession.packageContext.terms?.name || 'Purchased package'} / Space {selectedSession.packageContext.slotCode}</p>
                  <p>{selectedSession.packageContext.terms?.service === 'RESERVED_PAID' ? 'Standard parking fees apply' : 'Base parking covered until expiration'}</p>
                  <p className="admin-session-package-expiry">Expires {formatDate(selectedSession.packageContext.expireAt)}</p>
                  {new Date(selectedSession.packageContext.expireAt) <= new Date() && (
                    <p className="admin-session-package-warning text-amber-200">Package coverage has ended. Review additional fees before checkout.</p>
                  )}
                </div>
              )}
              {!isAdminPage && (
                <div className="g4-session-vehicle col-span-full">
                  <div>
                    <p className="g4-session-vehicle-label">{t('sessionManagementUi.licensePlate', { defaultValue: 'License Plate' })}</p>
                    <p className="g4-session-plate">{selectedSession.licensePlate}</p>
                  </div>
                  <span className="g4-session-status" data-status={selectedSession.status}>
                    {t(`sessionManagementUi.${selectedSession.status}`, { defaultValue: selectedSession.status })}
                  </span>
                </div>
              )}
              <div className="g4-session-pricing col-span-full" data-payment-status={isAdminPage ? selectedSession.paymentStatus : undefined}>
                {!isAdminPage && selectedSession.packageContext && (
                  <div className="g4-session-package-context text-xs">
                    <p>{selectedSession.packageContext.terms?.name || 'Purchased package'} / Space {selectedSession.packageContext.slotCode}</p>
                    <p>{selectedSession.packageContext.terms?.service === 'RESERVED_PAID' ? 'Standard parking fees apply' : 'Base parking covered until expiration'}</p>
                    <p>Expires {formatDate(selectedSession.packageContext.expireAt)}</p>
                    {new Date(selectedSession.packageContext.expireAt) <= new Date() && (
                      <p className="mt-1 text-amber-200">Package coverage has ended. Review additional fees before checkout.</p>
                    )}
                  </div>
                )}
                <PackageParkingBreakdown pricing={selectedSession.pricingBreakdown} paymentStatus={selectedSession.paymentStatus} />
              </div>
              {/* Entry Info */}
              <div className="g4-session-record space-y-4">
                <div className="flex items-center gap-2">
                  <div className="g4-session-icon flex h-8 w-8 items-center justify-center rounded-full bg-[#ffd555]/15 text-[#ffd555]">
                    <Camera size={16} />
                  </div>
                  <h4 className="font-bold text-lg">{t('sessionManagementUi.entryRecord', { defaultValue: 'Entry Record' })}</h4>
                </div>
                <div className="g4-session-time rounded-xl border border-white/[0.08] bg-[#0b0b0b] p-4">
                  <p className="mb-1 text-sm text-white/40">{t('sessionManagementUi.checkInTime', { defaultValue: 'Check In Time' })}</p>
                  <p className="font-bold text-white">{formatDate(selectedSession.checkInTime)}</p>
                </div>
                <div className="g4-session-image group relative flex min-h-[200px] max-h-[280px] w-full items-center justify-center overflow-hidden rounded-xl border border-white/[0.08] bg-black/95">
                  {selectedSession.entryImage_url ? (
                    <button
                      type="button"
                      onClick={() => setPreviewImage({ url: selectedSession.entryImage_url, title: `${t('sessionManagementUi.entryRecord', { defaultValue: 'Entry Record' })} — ${selectedSession.licensePlate}` })}
                      className="relative flex h-full w-full items-center justify-center cursor-zoom-in"
                      title={t('sessionManagementUi.viewImage', { defaultValue: 'Click to view full-size image' })}
                    >
                      <img src={selectedSession.entryImage_url} alt={t('sessionManagementUi.entryImageAlt', { defaultValue: 'Entry' })} className="max-h-[280px] w-full object-contain" />
                      <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-lg bg-black/75 px-2 py-1 text-[11px] font-semibold text-white/90 opacity-0 transition group-hover:opacity-100 border border-white/15">
                        <ZoomIn size={12} /> {t('sessionManagementUi.fullView', { defaultValue: 'Full View' })}
                      </span>
                    </button>
                  ) : (
                    <div className="flex flex-col items-center text-white/30">
                      <Camera size={32} className="mb-2 opacity-50" />
                      <span className="text-sm font-medium">{t('sessionManagementUi.noEntryImage', { defaultValue: 'No Entry Image' })}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Exit Info */}
              <div className="g4-session-record space-y-4">
                <div className="flex items-center gap-2">
                  <div className="g4-session-icon flex h-8 w-8 items-center justify-center rounded-full bg-[#ffd555]/15 text-[#ffd555]">
                    <Camera size={16} />
                  </div>
                  <h4 className="font-bold text-lg">{t('sessionManagementUi.exitRecord', { defaultValue: 'Exit Record' })}</h4>
                </div>
                <div className="g4-session-time rounded-xl border border-white/[0.08] bg-[#0b0b0b] p-4">
                  <p className="mb-1 text-sm text-white/40">{t('sessionManagementUi.checkOutTime', { defaultValue: 'Check Out Time' })}</p>
                  <p className="font-bold text-white">{formatDate(selectedSession.checkOutTime)}</p>
                </div>
                <div className="g4-session-image group relative flex min-h-[200px] max-h-[280px] w-full items-center justify-center overflow-hidden rounded-xl border border-white/[0.08] bg-black/95">
                  {selectedSession.exitImage_url ? (
                    <button
                      type="button"
                      onClick={() => setPreviewImage({ url: selectedSession.exitImage_url, title: `${t('sessionManagementUi.exitRecord', { defaultValue: 'Exit Record' })} — ${selectedSession.licensePlate}` })}
                      className="relative flex h-full w-full items-center justify-center cursor-zoom-in"
                      title={t('sessionManagementUi.viewImage', { defaultValue: 'Click to view full-size image' })}
                    >
                      <img src={selectedSession.exitImage_url} alt={t('sessionManagementUi.exitImageAlt', { defaultValue: 'Exit' })} className="max-h-[280px] w-full object-contain" />
                      <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-lg bg-black/75 px-2 py-1 text-[11px] font-semibold text-white/90 opacity-0 transition group-hover:opacity-100 border border-white/15">
                        <ZoomIn size={12} /> {t('sessionManagementUi.fullView', { defaultValue: 'Full View' })}
                      </span>
                    </button>
                  ) : (
                    <div className="flex flex-col items-center text-white/30">
                      <Camera size={32} className="mb-2 opacity-50" />
                      <span className="text-sm font-medium">{t('sessionManagementUi.noExitImage', { defaultValue: 'No Exit Image' })}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {!isAdminPage && !(selectedSession.packageContext || selectedSession.pricingBreakdown?.appliedEntitlement) && (
              <div className="g4-session-fee">
                <span>{t('sessionManagementUi.price', { defaultValue: 'Price' })}</span>
                <strong>{formatPrice(selectedSession.totalPrice)}</strong>
              </div>
            )}

            <div className="g4-session-footer flex shrink-0 justify-end border-t border-white/[0.07] bg-[#0d0d0d] p-6">
              {!isAdminPage && (selectedSession.packageContext || selectedSession.pricingBreakdown?.appliedEntitlement) && (
                <div className="g4-session-fee">
                  <span>{t('sessionManagementUi.price', { defaultValue: 'Price' })}</span>
                  <strong>{formatPrice(selectedSession.totalPrice)}</strong>
                </div>
              )}
              <button 
                onClick={() => selectManualSession(null)}
                className="g4-session-close rounded-xl bg-[#ffd555] px-6 py-2.5 font-bold text-[#080808] transition-colors hover:bg-[#ffe58a]"
              >
                {t('sessionManagementUi.close', { defaultValue: 'Close' })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Size Image Lightbox */}
      {previewImage && renderSessionLayer(
        <div
          className={`${isAdminPage ? 'admin-session-image-preview' : ''} fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm`}
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative flex max-h-[92vh] max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0c0d10] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
              <span className="text-sm font-bold text-[#ffd555]">{previewImage.title}</span>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/70 hover:bg-white/20 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex items-center justify-center overflow-auto bg-black p-3">
              <img
                src={previewImage.url}
                alt={previewImage.title}
                className="max-h-[80vh] w-auto max-w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
