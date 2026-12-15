import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import Navbar from '../../components/Navbar';
import ParkingMapGrid from '../../components/ParkingMapGrid';
import { getLiveMapData, getAllFloors } from '../../services/parkingFloorService';
import { Car, ChevronDown, X, LayoutDashboard, Sparkles } from 'lucide-react';
import AIBusynessForecast from '../../components/AIBusynessForecast';
import { useLanguage } from '../../i18n/hooks/useLanguage';

const MapFloorPicker = ({ floors, value, onChange }) => {
  const { t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);
  const selectedFloor = floors.find((floor) => floor._id === value);

  useEffect(() => {
    const handlePointerDown = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const selectFloor = (floorId) => {
    onChange(floorId);
    setIsOpen(false);
  };

  return (
    <div className="relative min-w-0" ref={dropdownRef}>
      <button
        type="button"
        aria-label={t('map.selectFloor')}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        onClick={() => setIsOpen((current) => !current)}
        className="flex h-10 w-full min-w-28 items-center justify-between rounded-xl border border-gray-200 bg-gray-50 px-3 text-left text-sm font-bold text-gray-800 outline-none transition hover:border-gold/40 hover:bg-white focus:border-gold focus:ring-1 focus:ring-gold"
      >
        <span className="min-w-0 truncate">{selectedFloor?.name || t('map.selectFloor')}</span>
        <ChevronDown
          size={15}
          className={`ml-3 shrink-0 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          className="absolute left-0 top-full z-50 mt-2 max-h-[min(14rem,35svh)] min-w-full max-w-[min(16rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-gray-100 bg-white py-2 shadow-xl"
        >
          {floors.map((floor) => {
            const isActive = floor._id === value;
            return (
              <button
                key={floor._id}
                type="button"
                role="option"
                aria-selected={isActive}
                onClick={() => selectFloor(floor._id)}
                className={`mx-2 flex w-[calc(100%_-_1rem)] min-w-[100px] items-center justify-between whitespace-nowrap rounded-xl px-3 py-2.5 text-left text-sm transition ${
                  isActive
                    ? 'bg-gold/10 font-bold text-gold'
                    : 'font-medium text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                <span className="min-w-0 truncate">{floor.name}</span>
                {isActive && <span className="ml-3 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default function ParkingMap() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  
  const [user, setUser] = useState(() => {
    const raw = sessionStorage.getItem("valo_user");
    return raw ? JSON.parse(raw) : null;
  });

  useEffect(() => {
    const syncUser = () => {
      const raw = sessionStorage.getItem("valo_user");
      setUser(raw ? JSON.parse(raw) : null);
    };
    window.addEventListener("valo_auth_change", syncUser);
    return () => window.removeEventListener("valo_auth_change", syncUser);
  }, []);

  const [floors, setFloors] = useState([]);
  const [currentFloorId, setCurrentFloorId] = useState(null);
  
  const [liveData, setLiveData] = useState([]);
  
  const [showGuestModal, setShowGuestModal] = useState(false);
  const [showForecastModal, setShowForecastModal] = useState(false);
  const forecastCloseRef = useRef(null);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const currentFloor = floors.find((floor) => floor._id === currentFloorId);
  const totalSlots = liveData.length;
  const availableSlotsCount = liveData.filter(s => s.availabilityReason === 'available').length;
  const maintenanceSlotsCount = liveData.filter(s => s.availabilityReason === 'maintenance').length;
  const occupiedSlotsCount = liveData.filter(s => s.availabilityReason === 'occupied').length;

  useLayoutEffect(() => {
    if (!showForecastModal) return undefined;
    const root = document.documentElement;
    const previousFocus = document.activeElement;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setShowForecastModal(false);
    };
    root.classList.add('parking-map-forecast-open');
    forecastCloseRef.current?.focus({ preventScroll: true });
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      root.classList.remove('parking-map-forecast-open');
      document.removeEventListener('keydown', closeOnEscape);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [showForecastModal]);

  useEffect(() => {
    document.title = "Live Parking Map - Valo Parking";
    
    const fetchData = async () => {
      try {
        const [floorsRes, liveRes] = await Promise.all([
          getAllFloors(),
          getLiveMapData()
        ]);
        
        if (floorsRes.ok && floorsRes.data?.data) {
          const nextFloors = floorsRes.data.data;
          setFloors(nextFloors);
          setCurrentFloorId(current => nextFloors.some(floor => floor._id === current) ? current : nextFloors[0]?._id ?? null);
        }
        
        if (liveRes.ok && liveRes.data?.data) {
          // Filter out slots without floorId to avoid rendering ghost slots
          setLiveData(liveRes.data.data.filter(s => s.floorId && !s.retired));
        }
      } catch (err) {
        console.error("Failed to fetch map data", err);
      }
    };
    
    fetchData();
    const interval = setInterval(fetchData, 15000);
    return () => clearInterval(interval);
  }, []);

  const dbSlots = useMemo(() => liveData.map(slot => ({
    floorID: slot.floorId,
    slotNumber: slot.id,
    status: slot.status,
    subscriptionType: slot.availabilityReason === 'dedicated' ? 'vip' : null,
  })), [liveData]);

  const availableSlotsList = useMemo(() => {
    return liveData.filter(s => s.availabilityReason === 'available').map(s => ({
      floorId: s.floorId,
      slotCode: s.id
    }));
  }, [liveData]);

  const handleSlotSelect = (slotData, floorId) => {
    // slotData = { id: 'A1', type: 'slot-standard' }
    const liveSlot = liveData.find(s => s.id === slotData.id && s.floorId === floorId);
    if (!liveSlot) return;

    if (liveSlot.availabilityReason !== 'available') return;

    if (!user) {
      setSelectedSlot(liveSlot);
      setShowGuestModal(true);
    } else {
      navigate('/booking', { state: { selectedSlot: liveSlot } });
    }
  };

  const handleLoginRedirect = () => {
    navigate('/login', { state: { returnUrl: '/booking' } });
  };

  return (
    <div className="bg-white font-sans">
      <div className="sticky top-0 z-[60] bg-white">
        <Navbar inFlow />
        <div className="relative z-30 border-y border-gray-200 bg-white shadow-sm">
          <div className="mx-auto grid max-w-7xl gap-3 px-4 py-3 sm:px-8 lg:grid-cols-[1fr_auto_auto] lg:items-center lg:gap-5">
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 text-lg font-black tracking-tight text-gray-900">
                <LayoutDashboard className="shrink-0 text-gold" size={22} />
                {t('map.interactive')}
              </h1>
              <p className="text-xs font-medium text-gray-500">{t('map.liveUpdates')}</p>
            </div>
            <div className="order-last grid grid-cols-4 gap-1.5 sm:gap-2 lg:order-none">
              {[
                { key: 'totalSlots', count: totalSlots, color: 'border-gray-100 bg-gray-50 text-gray-700' },
                { key: 'available', count: availableSlotsCount, color: 'border-emerald-100 bg-emerald-50 text-emerald-700' },
                { key: 'occupied', count: occupiedSlotsCount, color: 'border-rose-100 bg-rose-50 text-rose-700' },
                { key: 'maintenance', count: maintenanceSlotsCount, color: 'border-amber-100 bg-amber-50 text-amber-700' },
              ].map(({ key, count, color }) => (
                <div key={key} className={`flex min-w-0 flex-col items-center rounded-lg border px-1.5 py-1.5 text-center lg:min-w-20 ${color}`}>
                  <span className="text-sm font-black tabular-nums">{count}</span>
                  <span className="text-[10px] font-semibold leading-tight">{t(`map.${key}`)}</span>
                </div>
              ))}
            </div>
            <div className="flex min-w-0 items-center justify-between gap-2 lg:justify-end">
              {floors.length > 0 && (
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 text-xs font-bold text-gray-500">{t('map.floor')}</span>
                  <MapFloorPicker floors={floors} value={currentFloorId || ''} onChange={setCurrentFloorId} />
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowForecastModal(true)}
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-gold/40 bg-gold/10 px-3 text-xs font-bold text-gray-900 transition hover:bg-gold"
              >
                <Sparkles size={15} className="text-gold" />
                <span className="hidden sm:inline">{t('map.aiForecast')}</span>
                <span className="sm:hidden">{t('map.aiShort')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="relative isolate h-[clamp(22rem,65svh,46rem)] overflow-hidden bg-[#f8fafc]">
        {floors.length === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center text-gray-400 font-medium">
            {t('map.loading')}
          </div>
        ) : (
          <ParkingMapGrid
            floors={floors}
            currentFloorId={currentFloorId}
            onFloorSelect={setCurrentFloorId}
            onSlotClick={handleSlotSelect}
            dbSlots={dbSlots}
            availableSlots={availableSlotsList}
            is2DMode={true}
          />
        )}
      </div>
      {floors.length > 0 && (
        <div className="border-y border-gray-200 bg-white px-4 py-3">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-5 gap-y-2">
            <h2 className="text-[10px] font-black uppercase tracking-widest text-gray-500">{t('map.statusLegend')}</h2>
            {[
              { key: 'available', color: 'border-slate-300 bg-white' },
              { key: 'occupied', color: 'border-red-500 bg-red-100' },
              { key: 'selected', color: 'border-cyan-500 bg-cyan-100' },
              { key: 'vipPass', color: 'border-yellow-500 bg-yellow-100' },
              { key: 'maintenance', color: 'border-red-500 bg-red-200 bg-[repeating-linear-gradient(45deg,transparent_0_3px,#f87171_3px_5px)]' },
            ].map(({ key, color }) => (
              <span key={key} className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700">
                <span aria-hidden="true" className={`h-4 w-4 rounded border ${color}`} />
                {t(`map.${key}`)}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Guest Modal */}
      {showGuestModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-gray-900/60 backdrop-blur-sm transition-opacity" onClick={() => setShowGuestModal(false)}></div>
          
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl transform transition-all relative overflow-hidden flex flex-col">
            <div className="p-6 pb-0 flex justify-between items-start relative z-10">
              <div className="bg-gold/20 text-yellow-700 p-3 rounded-2xl">
                <Car size={32} strokeWidth={1.5} />
              </div>
              <button 
                onClick={() => setShowGuestModal(false)}
                className="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-full transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-8 pt-6 relative z-10">
              <h3 className="text-2xl font-black text-gray-900 mb-2">{t('map.loginToBook')}</h3>
              <p className="text-gray-600 mb-6 font-medium leading-relaxed">
                {t('map.slotAvailable', { slot: selectedSlot?.id })}
              </p>

              <button
                onClick={handleLoginRedirect}
                className="w-full bg-gray-900 hover:bg-black text-white font-bold py-4 px-6 rounded-xl shadow-lg hover:shadow-xl transition-all transform hover:-translate-y-0.5 flex items-center justify-center gap-2"
              >
                {t('map.goToLogin')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI 24h Forecast Modal */}
      {showForecastModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overscroll-none p-4">
          <div
            className="absolute inset-0 bg-gray-900/50 backdrop-blur-sm transition-opacity"
            onClick={() => setShowForecastModal(false)}
          />
          <div role="dialog" aria-modal="true" aria-labelledby="parking-map-forecast-title" className="relative z-10 flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-gray-200 bg-white shadow-2xl dark:border-white/10 dark:bg-charcoal animate-in fade-in zoom-in-95 duration-200">
            <div className="flex shrink-0 items-center justify-between border-b border-gray-100 bg-gray-50/70 p-4 sm:px-6 dark:border-white/10 dark:bg-transparent">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-gold/15 dark:bg-gold/20 flex items-center justify-center text-yellow-700 dark:text-gold shadow-sm">
                  <Sparkles size={18} />
                </div>
                <div>
                  <h3 id="parking-map-forecast-title" className="font-extrabold text-gray-900 dark:text-white text-base">{t('map.forecastTitle')}</h3>
                  <p className="text-[11px] font-semibold text-gray-400">
                    {t('map.forecastOverviewFloor', { floor: currentFloor?.name || t('map.selectFloor') })}
                  </p>
                </div>
              </div>
              <button
                ref={forecastCloseRef}
                type="button"
                aria-label={t('common.close')}
                onClick={() => setShowForecastModal(false)}
                className="p-2 text-gray-400 hover:text-gray-700 dark:hover:text-white rounded-full hover:bg-gray-100 dark:hover:bg-white/10 transition"
              >
                <X size={20} />
              </button>
            </div>
            <div className="scrollbar-hidden min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6" tabIndex={0}>
              <AIBusynessForecast vehicleType="car" floorId={currentFloorId} floorName={currentFloor?.name} />
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
