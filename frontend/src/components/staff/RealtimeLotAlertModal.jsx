import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, AlertTriangle, Clock, X, MonitorCheck, Camera } from 'lucide-react';
import { useStaffCamera, useStaffLotState } from '../../contexts/StaffCameraContext';
import { formatLicensePlateDisplay } from '../../utils/licensePlate';
import { formatConflictSummary } from '../../utils/surveillanceSlotState';

export default function RealtimeLotAlertModal() {
  const navigate = useNavigate();
  const staffCamera = useStaffCamera();
  const lotState = useStaffLotState();
  const alertData = lotState?.lotBackgroundAlert;

  if (!alertData || !Array.isArray(alertData.violations) || alertData.violations.length === 0) {
    return null;
  }

  // Do not show background popup if the full Surveillance Modal is already open
  if (lotState?.lotModalOpen) {
    return null;
  }

  const dismiss = () => {
    staffCamera?.setLotBackgroundAlert?.(null);
  };

  const openMonitor = () => {
    const targetFloorId = alertData.floorId || lotState?.lotFloorId;
    staffCamera?.setLotBackgroundAlert?.(null);
    staffCamera?.openLotCameraModal?.(targetFloorId);
    navigate('/staff/live-grid');
  };

  return createPortal(
    <div
      style={{ zIndex: 9998 }}
      className="fixed inset-0 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#111622] border border-rose-500/50 shadow-[0_0_50px_rgba(244,63,94,0.28)] overflow-hidden text-gray-100 font-sans">
        <div className="flex items-center justify-between px-5 py-4 bg-gradient-to-r from-rose-950/90 via-red-950/80 to-[#111622] border-b border-rose-500/30">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-300 animate-pulse">
              <ShieldAlert size={20} />
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-wider text-white">
                Parking Lot AI Alert ({alertData.violations.length})
              </h3>
              <p className="text-[11px] text-rose-200/80">
                {alertData.floorName || 'Parking Floor'} • Background Auto-Scan (8s)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismiss}
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition"
            aria-label="Dismiss alert"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-4 space-y-2.5 max-h-[320px] overflow-y-auto">
          {alertData.violations.map((v, idx) => {
            const vType = v.violationType || v.status;
            const isUnauth = vType === 'UNAUTHORIZED_PARKING';
            const plate = isUnauth
              ? (v.plate || v.detectedPlate || null)
              : (v.plate || v.detectedPlate || v.expectedPlate || v.session?.licensePlate);
            const isDouble = vType === 'DOUBLE_PARKING_VIOLATION' || Boolean(v.occupiedByOverlap);
            const isBookingConflict = vType === 'BOOKING_SLOT_CONFLICT';
            const isOverdue = vType === 'OVERDUE_TRANSIT' || vType === 'OVERDUE_EXIT';
            const isAmber = isUnauth || isOverdue;
            const conflictBadge = formatConflictSummary(v.slotConflict);
            const badgeLabel =
              vType === 'WRONG_SLOT_VIOLATION'
                ? 'Wrong Slot'
                : isBookingConflict
                  ? 'Booking Conflict'
                  : isDouble
                    ? 'Double Parked'
                    : isUnauth
                      ? 'Unregistered'
                      : vType === 'OVERDUE_TRANSIT'
                        ? 'Overdue Transit'
                        : vType === 'OVERDUE_EXIT'
                          ? 'Overdue Exit'
                          : 'Violation';

            return (
              <div
                key={`${v.slotCode || idx}-${vType}`}
                className={`p-3 rounded-xl border space-y-1.5 ${
                  isDouble
                    ? 'bg-orange-950/35 border-orange-500/50'
                    : isAmber
                      ? 'bg-amber-950/35 border-amber-500/50'
                      : 'bg-rose-950/35 border-rose-500/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-sm font-black text-white">{v.slotCode}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                        isDouble
                          ? 'bg-orange-500 text-white'
                          : isAmber
                            ? 'bg-amber-500 text-black font-black'
                            : 'bg-rose-500 text-white'
                      }`}
                    >
                      {badgeLabel}
                    </span>
                    {conflictBadge && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/40">
                        {conflictBadge}
                      </span>
                    )}
                  </div>
                  {plate && (
                    <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-black/50 border border-white/15 text-white">
                      {formatLicensePlateDisplay(plate)}
                    </span>
                  )}
                </div>
                <div className="flex items-start gap-1.5 text-xs text-gray-200 leading-snug">
                  {isOverdue ? (
                    <Clock size={13} className="text-amber-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle
                      size={13}
                      className={`${isDouble ? 'text-orange-400' : isUnauth ? 'text-amber-400' : 'text-rose-400'} shrink-0 mt-0.5`}
                    />
                  )}
                  <span>{v.violationMessage || `Policy alert detected at slot ${v.slotCode}.`}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-4 py-3.5 bg-black/40 border-t border-white/10 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={dismiss}
            className="px-4 py-2 rounded-xl text-xs font-bold text-gray-300 bg-white/5 hover:bg-white/10 border border-white/10 transition"
          >
            Dismiss
          </button>
          <button
            type="button"
            onClick={openMonitor}
            className="px-4 py-2 rounded-xl text-xs font-extrabold text-black bg-amber-400 hover:bg-amber-300 transition flex items-center gap-1.5 shadow-md"
          >
            <Camera size={14} />
            <span>Open Camera AI</span>
            <MonitorCheck size={14} />
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
