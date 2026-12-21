import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowUpRight, CheckCheck, ChevronLeft, ChevronRight, ClipboardList, Clock3, RefreshCw, Search, ShieldAlert, SlidersHorizontal, Wallet } from 'lucide-react';
import { useLanguage } from '../../i18n/hooks/useLanguage';
import { violationRequest } from '../../services/violationIncidentService';
import { violationLabel } from '../../utils/violationPresentation';
import { formatLicensePlateDisplay } from '../../utils/licensePlate';
import AdminSelect from '../../components/Admin/AdminSelect';
import ViolationRecordDetail from './ViolationRecordDetail';
import { recordDate, recordMoney, recordTone } from './violationRecordFormat';
import './violationRecords.css';

export default function ViolationRecordsPage({ role }) {
  const { language } = useLanguage();
  const vi = language === 'vi';
  const t = (vn, en) => vi ? vn : en;
  const [params, setParams] = useSearchParams();
  const [records, setRecords] = useState([]);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [exceptions, setExceptions] = useState(false);
  const [page, setPage] = useState(1);
  const request = useRef(0);
  const load = useCallback(async () => {
    const sequence = ++request.current;
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ page: String(page), limit: '12', includeMeta: 'true', status });
      if (search) query.set('search', search);
      if (role === 'admin' && exceptions) query.set('exceptions', 'true');
      const result = await violationRequest(`?${query}`);
      if (sequence !== request.current) return;
      setRecords(Array.isArray(result) ? result : result.items || []);
      setMeta(Array.isArray(result) ? null : result);
      if (result.pages && page > result.pages) setPage(result.pages);
    } catch (err) { if (sequence === request.current) setError(err.message); }
    finally { if (sequence === request.current) setLoading(false); }
  }, [page, status, search, exceptions, role]);
  const invalidateList = useCallback(() => { request.current++; }, []);
  useEffect(() => {
    const timer = setTimeout(() => { void load(); }, 0);
    return () => { clearTimeout(timer); invalidateList(); };
  }, [load, invalidateList]);
  const closeDetail = useCallback(() => setParams(current => { const next = new URLSearchParams(current); next.delete('incidentId'); return next; }), [setParams]);
  const summary = meta?.summary;
  const stats = [
    [ClipboardList, t('Tổng vụ việc', 'Total incidents'), summary?.total],
    [Clock3, t('Đang theo dõi', 'Awaiting correction'), summary?.active],
    [Wallet, t('Chờ thanh toán', 'Outstanding charges'), summary ? recordMoney(summary.pendingAmount, language) : null],
    [CheckCheck, t('Giải trình chờ duyệt', 'Open explanations'), summary?.review],
  ];
  return <main className="pv-page">
    <header className="pv-page-header">
      <div><p className="pv-eyebrow"><ShieldAlert size={13} />{t('QUẢN LÝ VI PHẠM', 'PARKING COMPLIANCE')}</p>
        <h1>{t('Vi phạm đỗ xe', 'Parking violations')}</h1>
        <p className="pv-subtitle">{role === 'admin' ? t('Tra cứu vụ việc, kiểm tra bằng chứng và xử lý giải trình của khách hàng.', 'Review incidents, inspect evidence and manage customer explanations.') : t('Theo dõi thông báo, xem bằng chứng và quản lý các khoản thu của bạn.', 'Track parking notices, review evidence and manage your issued charges.')}</p></div>
      <button className="pv-button" onClick={load} disabled={loading}><RefreshCw size={15} className={loading ? 'pv-spin' : ''} />{t('Làm mới', 'Refresh')}</button>
    </header>
    <section className="pv-stats" aria-label={t('Tổng quan vi phạm', 'Violation overview')}>
      {stats.map(([Icon, label, value]) => <div className="pv-stat" key={label}><span className="pv-stat-icon"><Icon size={18} /></span><div><span>{label}</span><strong>{value ?? '—'}</strong></div></div>)}
    </section>
    <section className="pv-records" aria-label={t('Danh sách vụ việc', 'Incident records')}>
      <div className="pv-list-heading"><div><h2>{t('Hồ sơ vi phạm', 'Incident records')}</h2><p>{t('Thông báo dời xe và thanh toán được theo dõi riêng.', 'Parking correction and payment are tracked separately.')}</p></div>
        {role === 'admin' && <div className="pv-segment" aria-label={t('Phạm vi hiển thị', 'Record scope')}>
          <button aria-pressed={!exceptions} onClick={() => { setExceptions(false); setPage(1); }}>{t('Tất cả vụ việc', 'All incidents')}</button>
          <button aria-pressed={exceptions} onClick={() => { setExceptions(true); setPage(1); }}>{t('Chờ giải trình', 'Open exceptions')}{summary?.review > 0 && <span>{summary.review}</span>}</button>
        </div>}
      </div>
      <div className="pv-toolbar"><form className="pv-search" onSubmit={event => { event.preventDefault(); setSearch(searchInput.trim()); setPage(1); }}>
        <Search size={16} /><input aria-label={t('Tìm biển số xe', 'Search license plate')} value={searchInput} maxLength={40} onChange={event => setSearchInput(event.target.value)} placeholder={t('Tìm theo biển số xe…', 'Search license plate…')} />
        <button type="submit" aria-label={t('Tìm kiếm', 'Search')}><ArrowUpRight size={17} /></button>
      </form><AdminSelect value={status} ariaLabel={t('Lọc trạng thái vụ việc', 'Filter incident status')} icon={SlidersHorizontal}
        onChange={value => { setStatus(value); setPage(1); }} options={[
          { value: 'all', label: t('Tất cả trạng thái', 'All statuses') }, { value: 'active', label: t('Đang theo dõi', 'Awaiting correction') },
          { value: 'corrected', label: t('Đã khắc phục', 'Corrected') }, { value: 'dismissed', label: t('Đã bác bỏ', 'Dismissed') },
        ]} />{(search || status !== 'all') && <button className="pv-text-button" onClick={() => { setSearch(''); setSearchInput(''); setStatus('all'); setPage(1); }}>{t('Xóa bộ lọc', 'Clear filters')}</button>}</div>
      {error && <div className="pv-alert" role="alert"><AlertCircle size={17} /><span>{error}</span><button onClick={load}>{t('Thử lại', 'Retry')}</button></div>}
      <div className="pv-table" aria-busy={loading}>
        <div className="pv-table-head"><span>{t('Phương tiện / vi phạm', 'Vehicle / incident')}</span><span>{t('Vị trí', 'Location')}</span><span>{t('Ghi nhận lúc', 'Recorded')}</span><span>{t('Trạng thái', 'Status')}</span><span>{t('Khoản thu', 'Charge')}</span><span /></div>
        {loading ? <div className="pv-empty" role="status"><RefreshCw className="pv-spin" size={22} /><h3>{t('Đang tải hồ sơ…', 'Loading incidents…')}</h3></div>
          : error ? null : records.length === 0 ? <div className="pv-empty"><ShieldAlert size={30} /><h3>{exceptions ? t('Không có giải trình chờ xử lý', 'No open exceptions') : t('Chưa có vụ việc phù hợp', 'No matching incidents')}</h3><p>{search || status !== 'all' ? t('Thử thay đổi bộ lọc hoặc biển số tìm kiếm.', 'Try changing the filters or searching another plate.') : t('Các thông báo và biên bản sẽ hiển thị tại đây.', 'Parking notices and issued citations will appear here.')}</p></div>
            : records.map(item => <article className="pv-row" key={item._id}>
              <div className="pv-vehicle"><strong>{formatLicensePlateDisplay(item.normalizedPlate || '') || '—'}</strong><span>{violationLabel(item.type, language)}</span><small>#{String(item._id).slice(-8).toUpperCase()}</small></div>
              <div className="pv-location"><span>{t('Ô được cấp', 'Assigned')} <b>{item.expectedSlot || '—'}</b></span><span>{t('Đỗ thực tế', 'Parked at')} <b>{item.actualSlot || '—'}</b></span></div>
              <time className="pv-record-date">{recordDate(item.createdAt, language)}</time>
              <div className="pv-statuses"><span className={`pv-badge pv-${recordTone(item.status)}`}>{violationLabel(item.status, language)}</span>{item.dispute?.status === 'open' && <span className="pv-badge pv-gold">{t('Đang giải trình', 'Under review')}</span>}</div>
              <div className="pv-charge"><strong>{item.violationId ? recordMoney(item.fineAmount, language) : '—'}</strong><span className={`pv-badge pv-${recordTone(item.financialStatus || 'NONE')}`}>{violationLabel(item.financialStatus || 'NONE', language)}</span>{item.refund && <small>{t('Đã hoàn tiền', 'Refunded')}</small>}</div>
              <button className="pv-view" onClick={() => setParams(current => { const next = new URLSearchParams(current); next.set('incidentId', item._id); return next; })} aria-label={`${t('Xem chi tiết', 'View details')} ${item.normalizedPlate}`}><span>{t('Chi tiết', 'Details')}</span><ArrowUpRight size={16} /></button>
            </article>)}
      </div>
      <footer className="pv-pagination"><span>{meta ? `${meta.total} ${t('kết quả', 'results')}` : `${records.length} ${t('hồ sơ', 'records')}`}</span><nav aria-label={t('Phân trang vụ việc', 'Incident pagination')}>
        <button className="pv-button" disabled={loading || page === 1} onClick={() => setPage(value => value - 1)}><ChevronLeft size={15} />{t('Trước', 'Previous')}</button>
        <span>{t('Trang', 'Page')} <b>{page}</b>{meta?.pages ? ` / ${meta.pages}` : ''}</span>
        <button className="pv-button" disabled={loading || (meta ? page >= meta.pages : records.length < 12)} onClick={() => setPage(value => value + 1)}>{t('Sau', 'Next')}<ChevronRight size={15} /></button>
      </nav></footer>
    </section>
    {params.get('incidentId') && <ViolationRecordDetail key={params.get('incidentId')} incidentId={params.get('incidentId')} role={role} language={language} onClose={closeDetail} onChanged={load} />}
  </main>;
}
