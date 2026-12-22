import { useEffect, useState } from 'react';
import { violationRequest } from '../../../services/violationIncidentService';
import ViolationIncidents from '../ViolationIncidents';
import { useLanguage } from '../../../i18n/hooks/useLanguage';

export default function StaffViolationPolicyPanel({ logId, incidentId, pending = true, onUpdated, onAllowSlot }) {
  const { language } = useLanguage();
  const vi = language === 'vi';
  const [state, setState] = useState({ id: null, error: '' });
  const [retry, setRetry] = useState(0);
  const [canCreate] = useState(pending);
  const knownId = incidentId?._id || incidentId;
  useEffect(() => {
    let active = true;
    if (!knownId && logId && canCreate) {
      violationRequest('/from-log', { logId }).then(data => {
        if (active) setState({ id: data._id, error: '' });
      }).catch(error => { if (active) setState({ id: null, error: error.message }); });
    }
    return () => { active = false; };
    // Keep this incident open when the parent refresh changes the log status.
    // A different camera log remounts this panel via its key.
  }, [logId, knownId, retry, canCreate]);
  const activeId = knownId || state.id;
  if (!activeId && !state.error && !pending) return null;
  if (state.error) return <div className="rounded-xl border border-red-500/25 p-4 text-sm text-red-300">
    <p role="alert">{state.error}</p>
    <button type="button" className="mt-2 min-h-10 underline" onClick={() => { setState({ id: null, error: '' }); setRetry(value => value + 1); }}>{vi ? 'Thử lại' : 'Retry policy actions'}</button>
  </div>;
  if (!activeId) return <p role="status" className="p-4 text-sm text-slate-400">{vi ? 'Đang tải xử lý vi phạm…' : 'Loading policy actions…'}</p>;
  return <ViolationIncidents key={activeId} role="staff" embedded incidentId={activeId} sourceLogId={logId} sourceResolved={!pending} onUpdated={onUpdated} onAllowSlot={onAllowSlot} />;
}
