import { useState, useEffect, useRef } from 'react';
import {
  Car, Zap, Plus, Trash2, Star, ScanLine,
  Upload, X, Check, Pencil, AlertCircle, Loader2,
  ChevronLeft, ChevronRight, AlertTriangle,
} from 'lucide-react';
import {
  getMyVehicles, addVehicle, updateVehicle,
  deleteVehicle, setDefaultVehicle, scanRegistrationCard,
  MAX_VEHICLES_PER_USER,
} from '../../services/vehicleService';
import CarViewer from '../../components/CarViewer';
import CustomerPageHeader from '../../components/Customer/CustomerPageHeader';
import garageBg from '../../assets/images/garage-bg.png';
import { formatLicensePlateDisplay, normalizeLicensePlate } from '../../utils/licensePlate';
import { useLanguage } from '../../i18n/hooks/useLanguage';

// ─── Constants ────────────────────────────────────────────────────────────────
const VEHICLE_TYPES = [
  { value: 'car', label: "vehiclesPage.car", icon: <Car size={15} /> },
  { value: 'electric_car', label: "vehiclesPage.electricCar", icon: <Zap size={15} /> },
];

const EMPTY_FORM = {
  licensePlate: '',
  vehicleType: 'car',
  brand: '',
  model: '',
  color: '',
  hexColor: '#ffffff',
  nickname: '',
};

// ─── Vehicle Card ─────────────────────────────────────────────────────────────
export function VehicleCard({ vehicle, onDelete, onSetDefault, onEdit }) {
  const { t } = useLanguage();
  const [loading, setLoading] = useState(false);
  const typeObj = VEHICLE_TYPES.find((type) => type.value === vehicle.vehicleType);

  const handleDelete = async () => {
    setLoading(true);
    await onDelete(vehicle._id);
    setLoading(false);
  };

  const handleDefault = async () => {
    if (vehicle.isDefault) return;
    setLoading(true);
    await onSetDefault(vehicle._id);
    setLoading(false);
  };

  return (
    <div
      className={`relative rounded-2xl p-5 border transition-all duration-300
        bg-white dark:bg-white/[0.04] backdrop-blur-md
        ${vehicle.isDefault
          ? 'border-yellow-500/40 shadow-[0_0_24px_rgba(234,179,8,0.12)]'
          : 'border-gray-200 dark:border-white/10 hover:border-yellow-500/30 hover:shadow-[0_0_24px_rgba(234,179,8,0.08)]'
        }`}
    >
      {/* Default badge */}
      {vehicle.isDefault && (
        <span className="absolute top-3 right-3 text-[10px] font-bold
          bg-yellow-500/15 text-yellow-500 dark:text-yellow-400
          border border-yellow-500/30 rounded-full px-2 py-0.5 select-none">
          {t('vehiclesPage.default')}
        </span>
      )}

      {/* 3D Model Preview */}
      {vehicle.modelUrl && (
        <div className="w-full h-44 rounded-xl overflow-hidden mb-4
          bg-gray-100 dark:bg-black/30 border border-gray-200 dark:border-white/10">
          <CarViewer
            modelUrl={vehicle.modelUrl}
            carColor={vehicle.hexColor || '#ffffff'}
            height={176}
          />
        </div>
      )}

      {/* Header */}
      <div className="flex items-start gap-3 mb-4">
        <div className="w-10 h-10 rounded-xl bg-yellow-500/10 border border-yellow-500/20
          flex items-center justify-center text-yellow-500 dark:text-yellow-400 shrink-0">
          {typeObj?.icon ?? <Car size={18} />}
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-bold text-base text-gray-900 dark:text-white tracking-wide">
            {formatLicensePlateDisplay(vehicle.licensePlateDisplay || vehicle.licensePlate)}
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400 truncate flex items-center gap-1.5">
            {vehicle.hexColor && vehicle.hexColor !== '#ffffff' && (
              <span
                className="inline-block w-3 h-3 rounded-full border border-gray-300 dark:border-white/20 shrink-0"
                style={{ backgroundColor: vehicle.hexColor }}
              />
            )}
            {[vehicle.brand, vehicle.model, vehicle.color].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>

      {/* Nickname */}
      {vehicle.nickname && (
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-4 italic">
          "{vehicle.nickname}"
        </p>
      )}

      {/* Type badge */}
      <div className="flex items-center gap-1.5 mb-4">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold
          bg-yellow-500/10 text-yellow-600 dark:text-yellow-400
          border border-yellow-500/20 rounded-full px-2.5 py-0.5">
          {typeObj?.icon}
          {typeObj ? t(typeObj.label) : vehicle.vehicleType}
        </span>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2">
        {!vehicle.isDefault && (
          <button
            onClick={handleDefault}
            disabled={loading}
            className="flex items-center gap-1.5 text-[11px] font-semibold
              text-gray-500 dark:text-gray-400 hover:text-yellow-500 dark:hover:text-yellow-400
              transition-colors disabled:opacity-50"
            title={t('vehiclesPage.setAsDefaultVehicle')}
          >
            <Star size={13} />
            {t('vehiclesPage.default')}
          </button>
        )}
        <div className="flex-1" />
        <button
          onClick={() => onEdit(vehicle)}
          disabled={loading}
          className="p-1.5 rounded-lg text-gray-400 hover:text-yellow-500 dark:hover:text-yellow-400
            hover:bg-yellow-500/10 transition-all disabled:opacity-50"
          title={t('common.edit')}
        >
          <Pencil size={14} />
        </button>
        <button
          onClick={handleDelete}
          disabled={loading}
          className="p-1.5 rounded-lg text-gray-400 hover:text-red-500
            hover:bg-red-500/10 transition-all disabled:opacity-50"
          title={t('vehiclesPage.delete')}
        >
          {loading ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
        </button>
      </div>
    </div>
  );
}

// ─── Vehicle Modal (Add / Edit) ───────────────────────────────────────────────
function DeleteVehicleModal({ vehicle, deleting, onCancel, onConfirm }) {
  const { t } = useLanguage();
  if (!vehicle) return null;

  const plate = formatLicensePlateDisplay(vehicle.licensePlateDisplay || vehicle.licensePlate);
  const vehicleName = [vehicle.brand, vehicle.model].filter(Boolean).join(' ') || t('vehiclesPage.thisVehicle');

  return (
    <div className="fixed inset-0 z-[180] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md">
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl
        border border-white/10 bg-[#101010]/95 text-white shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-red-500 via-yellow-400 to-red-500" />
        <button
          type="button"
          onClick={onCancel}
          disabled={deleting}
          className="absolute right-4 top-4 rounded-xl p-2 text-white/45
            hover:bg-white/10 hover:text-white transition-all disabled:opacity-40"
          title={t('common.close')}
        >
          <X size={18} />
        </button>

        <div className="px-6 pb-6 pt-7">
          <div className="mb-5 flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl
              border border-red-500/30 bg-red-500/15 text-red-300 shadow-[0_0_28px_rgba(239,68,68,0.16)]">
              <AlertTriangle size={24} />
            </div>
            <div className="min-w-0 pr-8">
              <p className="text-lg font-black tracking-tight">{t('vehiclesPage.deleteVehicle')}</p>
              <p className="mt-1 text-sm leading-6 text-white/55">
                {t('vehiclesPage.thisVehicleWillBeRemovedFrom')}
              </p>
            </div>
          </div>

          <div className="mb-6 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-widest text-white/35">
              {t('vehiclesPage.selectedVehicle')}
            </p>
            <div className="mt-2 flex items-center gap-3">
              <div
                className="h-9 w-9 rounded-full border-2 border-white/25 shadow-lg"
                style={{ backgroundColor: vehicle.hexColor || '#ffffff' }}
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-white/80">{vehicleName}</p>
                <p className="text-xl font-black leading-tight tracking-[0.16em] text-white">
                  {plate}
                </p>
              </div>
            </div>
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={onCancel}
              disabled={deleting}
              className="flex-1 rounded-xl border border-white/12 bg-white/[0.04] px-4 py-3
                text-sm font-bold text-white/65 transition-all hover:bg-white/10 hover:text-white
                disabled:opacity-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={deleting}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl
                bg-red-500 px-4 py-3 text-sm font-black text-white shadow-lg shadow-red-500/20
                transition-all hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {deleting ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
              {t('common.delete')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function VehicleModal({ editVehicle, onClose, onSaved }) {
  const { t } = useLanguage();
  const [form, setForm] = useState(editVehicle
    ? {
        licensePlate: editVehicle.licensePlateDisplay || editVehicle.licensePlate,
        vehicleType: editVehicle.vehicleType,
        brand: editVehicle.brand || '',
        model: editVehicle.model || '',
        color: editVehicle.color || '',
        hexColor: editVehicle.hexColor || '#ffffff',
        nickname: editVehicle.nickname || '',
      }
    : { ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanPreview, setScanPreview] = useState(null);
  const [error, setError] = useState('');
  const fileRef = useRef();
  const isEdit = !!editVehicle;

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
  };

  // ── Image compression ──
  const compressImage = (file, maxPx = 1024, quality = 0.85) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = (ev) => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });

  // ── AI scan ──
  const handleScanFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanning(true);
    setError('');
    try {
      const base64 = await compressImage(file);
      setScanPreview(base64);
      const res = await scanRegistrationCard(base64);
      if (res.ok && res.data?.data) {
        const { nickname, brand, model, licensePlate, colorText, hexColor: aiHex } = res.data.data;
        console.log('[AI Scan] response data:', res.data.data);
        console.log('[AI Scan] hexColor from AI:', aiHex);
        const cleanPlate = normalizeLicensePlate(licensePlate);
        setForm((f) => ({
          ...f,
          nickname: nickname || f.nickname,
          brand: brand || f.brand,
          model: model || f.model,
          color: colorText || f.color,
          licensePlate: cleanPlate || f.licensePlate,
          hexColor: aiHex || f.hexColor,
        }));
      } else {
        setError(res.data?.message || t('vehiclesPage.couldNotReadTheInformationPlease'));
      }
    } catch {
      setError(t('vehiclesPage.imageProcessingError'));
    }
    setScanning(false);
  };

  // ── Submit ──
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isEdit && !scanPreview) {
      setError(t('vehiclesPage.vehicleRegistrationCardImageIsRequired'));
      return;
    }
    setSaving(true);
    setError('');
    const payload = isEdit
      ? form
      : { ...form, registrationCardImage: scanPreview };
    const res = isEdit
      ? await updateVehicle(editVehicle._id, payload)
      : await addVehicle(payload);
    setSaving(false);
    if (res.ok) {
      onSaved(res.data.data, isEdit ? 'updated' : 'added');
    } else {
      const msg = res.data?.errors?.[0]?.message || res.data?.message || t('vehiclesPage.anErrorOccurred');
      setError(msg);
    }
  };

  const inputCls = `w-full min-h-11 rounded-lg px-3 py-2 text-sm font-medium outline-none
    border transition-all duration-200
    bg-black/25 border-white/15 text-white
    focus:border-yellow-500 focus:ring-1 focus:ring-yellow-500/30
    dark:bg-black/40 dark:border-white/15 dark:text-white
    dark:focus:border-yellow-500 dark:focus:ring-yellow-500/20
    placeholder:text-gray-400 dark:placeholder:text-gray-500`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 backdrop-blur-sm">
      <div className="flex w-full max-w-[880px] max-h-[calc(100dvh-24px)] sm:max-h-[calc(100dvh-48px)] flex-col bg-[#111111] text-white
        border border-white/10 rounded-2xl shadow-2xl overflow-hidden">

        {/* Header */}
        <div className="flex items-center justify-between shrink-0 px-5 sm:px-8 py-4
          border-b border-white/10">
          <h2 className="font-semibold text-xl text-white">
            {isEdit ? t('vehiclesPage.editVehicle') : t('vehiclesPage.addNewVehicle')}
          </h2>
          <button onClick={onClose} aria-label={t('common.close')}
            className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 hover:text-white focus-visible:outline focus-visible:outline-yellow-400 transition-colors">
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-8 py-5">
          {/* AI Scan Section */}
          {!isEdit && (
            <div className="mb-5 grid grid-cols-1 items-center gap-3 rounded-xl border border-dashed border-yellow-500/30 bg-yellow-500/5 p-4 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <ScanLine size={15} className="shrink-0 text-yellow-400" />
                <span className="text-xs font-bold uppercase tracking-wide text-yellow-400">
                  {t('vehiclesPage.scanVehicleRegistrationCardWithAi')}
                </span>
                <span className="text-xs text-red-400 font-medium">{t('vehiclesPage.required')}</span>
              </div>
              <p className="text-sm leading-5 text-gray-400">
                {t('vehiclesPage.uploadTheRegistrationImageToAutomatically')}
              </p>
              </div>

              <div className="flex min-w-0 flex-col items-start justify-center gap-2 sm:items-end">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={scanning}
                  className="flex min-h-11 max-w-full whitespace-normal break-words items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold
                    bg-yellow-500 text-black hover:bg-yellow-400 [&>svg]:shrink-0
                    transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {scanning
                    ? <Loader2 size={13} className="animate-spin" />
                    : <Upload size={13} />}
                  {scanning ? t('vehiclesPage.scanning') : scanPreview ? t('vehiclesPage.scanAgain') : t('vehiclesPage.uploadVehicleRegistrationCard')}
                </button>

                {/* Auto-detected color preview */}
                {form.hexColor && form.hexColor !== '#ffffff' && (
                  <div className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                    <span
                      className="inline-block w-5 h-5 rounded-full border-2 border-white/30 shadow"
                      style={{ backgroundColor: form.hexColor }}
                    />
                    {t('vehiclesPage.autoColor')} <span className="font-mono">{form.hexColor}</span>
                  </div>
                )}
              </div>
              {scanPreview && (
                <div className="relative sm:col-span-2">
                  <img src={scanPreview} alt="preview"
                    className="w-full h-32 object-contain rounded-lg border border-gray-200 dark:border-white/10" />
                  <div className="absolute top-2 right-2 flex items-center gap-1
                    bg-green-500/20 border border-green-500/40 text-green-400
                    text-[10px] font-bold px-2 py-0.5 rounded-full backdrop-blur-sm">
                    <Check size={10} />
                    {t('vehiclesPage.scanned')}
                  </div>
                </div>
              )}

              <input ref={fileRef} type="file" accept="image/*" className="hidden"
                onChange={handleScanFile} />
            </div>
          )}

          {/* Form */}
          <form id="vehicle-modal-form" onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
            {error && (
              <div className="sm:col-span-2 flex items-start gap-2 text-xs text-red-500 dark:text-red-400
                bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
                <AlertCircle size={13} className="shrink-0 mt-0.5" />
                {error}
              </div>
            )}

            {/* License plate */}
            <div>
              <label className="text-xs text-gray-300 font-medium mb-1.5 block">
                {t('vehiclesPage.licensePlate')}
              </label>
              <input name="licensePlate" value={form.licensePlate}
                onChange={handleChange} required
                placeholder={t('vehiclesPage.vd51a12345')}
                className={inputCls} />
            </div>

            {/* Vehicle type */}
            <div>
              <label className="text-xs text-gray-300 font-medium mb-1.5 block">
                {t('vehiclesPage.vehicleType')}
              </label>
              <div role="radiogroup" aria-label={t('vehiclesPage.vehicleType')} className="flex flex-wrap gap-x-5">
                {VEHICLE_TYPES.map((type) => (
                  <button key={type.value} type="button" role="radio" aria-checked={form.vehicleType === type.value}
                    onClick={() => setForm((f) => ({ ...f, vehicleType: type.value }))}
                    className={`flex min-h-11 items-center gap-2 rounded text-sm font-medium focus-visible:outline focus-visible:outline-yellow-400 transition-colors
                      ${form.vehicleType === type.value
                        ? 'text-yellow-400'
                        : 'text-gray-400 hover:text-white'
                      }`}>
                    <span aria-hidden="true" className={`h-4 w-4 rounded-full border ${form.vehicleType === type.value ? 'border-yellow-400 bg-yellow-400 shadow-[inset_0_0_0_3px_#111111]' : 'border-gray-500'}`} />
                    {type.icon}
                    {t(type.label)}
                  </button>
                ))}
              </div>
            </div>

            {/* Brand + Model */}
            <div className="contents">
              <div>
                <label className="text-xs text-gray-300 font-medium mb-1.5 block">
                  {t('vehiclesPage.brand')}
                </label>
                <input name="brand" value={form.brand} onChange={handleChange}
                  placeholder="Toyota, Honda..."
                  className={inputCls} />
              </div>
              <div>
                <label className="text-xs text-gray-300 font-medium mb-1.5 block">
                  {t('vehiclesPage.model')}
                </label>
                <input name="model" value={form.model} onChange={handleChange}
                  placeholder="Fortuner, Civic..."
                  className={inputCls} />
              </div>
            </div>

            <div>
              <label className="text-xs text-gray-300 font-medium mb-1.5 block">
                {t('vehiclesPage.paintColorOnRegistration')}
              </label>
              <input name="color" value={form.color} onChange={handleChange}
                placeholder={t('vehiclesPage.asWrittenOnTheRegistrationCard')}
                className={inputCls} />
            </div>

            {/* Nickname */}
            <div>
              <label className="text-xs text-gray-300 font-medium mb-1.5 block">
                {t('vehiclesPage.nickname')}
              </label>
              <input name="nickname" value={form.nickname} onChange={handleChange}
                placeholder={t('vehiclesPage.familyCar')}
                className={inputCls} />
            </div>

            {/* 3D paint color - auto from AI and adjustable */}
            <div className="sm:col-span-2 border-t border-white/10 pt-4">
              <label className="text-xs text-gray-300 font-medium mb-1.5 block">
                {t('vehiclesPage.3dPaintColorHexAutoFrom')}
              </label>
              <div className="flex max-w-[260px] items-center gap-2">
                <input
                  type="color"
                  name="hexColor"
                  value={form.hexColor}
                  onChange={handleChange}
                  className="h-11 w-11 cursor-pointer rounded-lg border border-gray-300 dark:border-white/15 bg-transparent p-0.5 shrink-0"
                  title={t('vehiclesPage.adjustVehiclePaintColor')}
                />
                <input
                  name="hexColor"
                  value={form.hexColor}
                  onChange={handleChange}
                  placeholder="#ffffff"
                  className={`${inputCls} flex-1`}
                />
              </div>
            </div>

          </form>
        </div>
            {/* Actions */}
            <div className="flex shrink-0 justify-end gap-3 border-t border-white/10 px-5 sm:px-8 py-4">
              <button type="button" onClick={onClose}
                className="min-h-11 px-4 py-2.5 rounded-lg text-sm font-medium text-gray-300 hover:text-white transition-colors">
                {t('common.cancel')}
              </button>
              <button type="submit" form="vehicle-modal-form" disabled={saving}
                className="min-h-11 px-5 py-2.5 rounded-lg text-sm font-bold
                  bg-yellow-500 hover:bg-yellow-400 text-black
                  transition-colors disabled:opacity-60 disabled:cursor-not-allowed
                  flex items-center justify-center gap-2">
                {saving
                  ? <Loader2 size={14} className="animate-spin" />
                  : <Check size={14} />}
                {isEdit ? t('vehiclesPage.saveChanges') : t('vehiclesPage.add')}
              </button>
            </div>
      </div>
    </div>
  );
}

// ─── No 3D Model Placeholder ─────────────────────────────────────────────────
function NoModelPlaceholder({ hexColor }) {
  const { t } = useLanguage();
  const accent = hexColor && hexColor !== '#ffffff' ? hexColor : null;
  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-3 select-none">
      <div
        className="w-20 h-20 rounded-2xl border-2 border-dashed flex items-center justify-center"
        style={{
          borderColor: accent ? accent + '55' : 'rgba(255,255,255,0.12)',
          color:        accent ?? 'rgba(255,255,255,0.25)',
        }}
      >
        <Car size={38} />
      </div>
      <p className="text-sm font-semibold" style={{ color: 'rgba(255,255,255,0.35)' }}>
        {t('vehiclesPage.3dModelIsNotAvailableYet')}
      </p>
      <p className="text-xs" style={{ color: 'rgba(255,255,255,0.2)' }}>
        {t('vehiclesPage.adminWillAddTheVehicleModel')}
      </p>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function MyVehicles() {
  const { t } = useLanguage();
  const [vehicles, setVehicles]       = useState([]);
  const [loading, setLoading]         = useState(true);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [modalOpen, setModalOpen]     = useState(false);
  const [editVehicle, setEditVehicle] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [toast, setToast]             = useState(null);
  const [quickColor, setQuickColor]   = useState(null); // local hex while picking
  const colorInputRef = useRef(null);
  const colorDebounceRef = useRef(null); // debounce timer to avoid setting state too quickly

  const showToast = (msg, type = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 2500);
  };

  const fetchVehicles = async () => {
    setLoading(true);
    const { ok, data } = await getMyVehicles();
    if (ok) setVehicles(data.data || []);
    setLoading(false);
  };

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      fetchVehicles();
    }, 0);

    return () => window.clearTimeout(timerId);
  }, []);

  // Auto-select default vehicle whenever list reloads
  useEffect(() => {
    if (vehicles.length > 0) {
      const defIdx = vehicles.findIndex((v) => v.isDefault);
      const timerId = window.setTimeout(() => {
        setSelectedIdx(defIdx >= 0 ? defIdx : 0);
      }, 0);
      return () => window.clearTimeout(timerId);
    }
  }, [vehicles]);

  const clampedIdx = Math.min(selectedIdx, Math.max(0, vehicles.length - 1));
  const selected   = vehicles[clampedIdx] ?? null;
  const typeObj    = VEHICLE_TYPES.find((type) => type.value === selected?.vehicleType);
  const vehicleLimitReached = vehicles.length >= MAX_VEHICLES_PER_USER;

  const handleSaved = async (_v, action) => {
    setModalOpen(false);
    setEditVehicle(null);
    await fetchVehicles();
    showToast(action === 'updated' ? t('vehiclesPage.vehicleUpdatedSuccessfully') : t('vehiclesPage.vehicleAddedSuccessfully'));
  };

  const handleDelete = async () => {
    if (!selected) return;
    setDeleteTarget(selected);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setActionLoading(true);
    const { ok, data } = await deleteVehicle(deleteTarget._id);
    setActionLoading(false);
    if (ok) {
      setDeleteTarget(null);
      setSelectedIdx(0);
      await fetchVehicles();
      showToast(t('vehiclesPage.vehicleDeleted'));
    } else {
      showToast(data?.message || t('vehiclesPage.failedToDeleteVehicle'), 'error');
    }
  };

  const handleSetDefault = async () => {
    if (!selected || selected.isDefault) return;
    setActionLoading(true);
    const { ok } = await setDefaultVehicle(selected._id);
    setActionLoading(false);
    if (ok) {
      await fetchVehicles();
      showToast(t('vehiclesPage.defaultVehicleSet'));
    } else {
      showToast(t('vehiclesPage.actionFailed'), 'error');
    }
  };

  const openAdd = () => {
    if (vehicleLimitReached) {
      showToast(t('vehiclesPage.limitReached', { max: MAX_VEHICLES_PER_USER }), 'error');
      return;
    }
    setEditVehicle(null);
    setModalOpen(true);
  };
  const openEdit = () => { if (selected) { setEditVehicle(selected); setModalOpen(true); } };

  // ── Inline quick-color ──
  // Debounce 40ms: ignore continuous calls while the user drags the color picker quickly,
  // only call setQuickColor when the user stops to avoid Maximum update depth errors.
  const handleQuickColorChange = (hex) => {
    if (!selected) return;
    clearTimeout(colorDebounceRef.current);
    colorDebounceRef.current = setTimeout(() => setQuickColor(hex), 40);
  };
  const handleQuickColorCommit = async (hex) => {
    if (!selected) return;
    setActionLoading(true);
    await updateVehicle(selected._id, { hexColor: hex });
    setActionLoading(false);
    setQuickColor(null);
    await fetchVehicles();
    showToast(t('vehiclesPage.vehicleColorUpdated'));
  };
  const activeColor = quickColor ?? selected?.hexColor ?? '#ffffff';

  const prev = () => { setQuickColor(null); setSelectedIdx((i) => (i - 1 + vehicles.length) % vehicles.length); };
  const next = () => { setQuickColor(null); setSelectedIdx((i) => (i + 1) % vehicles.length); };

  // Reset quickColor whenever selected vehicle changes
  useEffect(() => {
    const timerId = window.setTimeout(() => {
      setQuickColor(null);
    }, 0);

    return () => window.clearTimeout(timerId);
  }, [clampedIdx]);

  // ── Keyboard arrow navigation ──
  useEffect(() => {
    if (vehicles.length <= 1) return;
    const handler = (e) => {
      if (e.key === 'ArrowLeft') {
        setQuickColor(null);
        setSelectedIdx((i) => (i - 1 + vehicles.length) % vehicles.length);
      }
      if (e.key === 'ArrowRight') {
        setQuickColor(null);
        setSelectedIdx((i) => (i + 1) % vehicles.length);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [vehicles.length]);

  return (
    // ── Full-screen garage ──────────────────────────────────────────────────
    <div
      className="relative w-full overflow-hidden"
      style={{ minHeight: 'calc(100vh - 64px)' }}
    >
      {/* Background */}
      <div
        className="absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: `url(${garageBg})` }}
      />
      {/* Dark overlay for readability */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/40 to-black/80" />

      {/* ── Top bar ── */}
      <CustomerPageHeader
        icon={Car}
        title={t('vehiclesPage.title')}
        description={vehicles.length > 0 ? t('vehiclesPage.count', { count: vehicles.length, max: MAX_VEHICLES_PER_USER }) : t('vehiclesPage.emptyTitle')}
        className="relative z-10 px-4 py-6 sm:px-6 sm:py-8"
        action={
          <button
            onClick={openAdd}
            disabled={vehicleLimitReached}
            title={vehicleLimitReached ? t('vehiclesPage.limitReached', { max: MAX_VEHICLES_PER_USER }) : t('vehiclesPage.add')}
            className={`flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-bold transition-colors ${
              vehicleLimitReached
                ? 'cursor-not-allowed border border-white/10 bg-white/5 text-white/40 shadow-none'
                : 'bg-yellow-500 text-black shadow-lg shadow-yellow-500/30 hover:bg-yellow-400'
            }`}
          >
            {vehicleLimitReached ? <Check size={15} /> : <Plus size={15} />}
            {vehicleLimitReached ? t('vehiclesPage.limitShort') : t('vehiclesPage.add')}
          </button>
        }
      />

      {/* ── Info sub-bar (below header) ── */}
      {!loading && selected && (
        <div className="relative z-10 mx-4 rounded-2xl
          bg-black/45 backdrop-blur-xl border border-white/10
          px-5 py-3 flex items-center gap-4">

          {/* Color swatch — click to pick */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => colorInputRef.current?.click()}
              className="w-9 h-9 rounded-full border-2 border-white/30
                shadow-lg transition-transform hover:scale-110 cursor-pointer"
              style={{ backgroundColor: activeColor }}
              title={t('vehiclesPage.changeVehicleColor')}
            />
            <input
              ref={colorInputRef}
              type="color"
              value={activeColor}
              onChange={(e) => handleQuickColorChange(e.target.value)}
              className="absolute opacity-0 w-0 h-0 pointer-events-none"
            />
            {/* Save button — only shown when color has changed */}
            {quickColor && quickColor !== selected?.hexColor && (
              <button
                onClick={() => handleQuickColorCommit(quickColor)}
                disabled={actionLoading}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold
                  bg-yellow-500 hover:bg-yellow-400 text-black transition-colors
                  disabled:opacity-50 shadow-md"
              >
                {actionLoading ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                {t('vehiclesPage.saveColor')}
              </button>
            )}
            {quickColor && quickColor !== selected?.hexColor && (
              <button
                onClick={() => setQuickColor(null)}
                className="p-1.5 rounded-lg text-white/40 hover:text-white/70
                  border border-white/10 hover:border-white/20 transition-colors"
                title={t('common.cancel')}
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Name + big plate */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold text-white/80">
                {[selected?.brand, selected?.model].filter(Boolean).join(' ') || t('vehiclesPage.myVehicle')}
              </span>
              {selected?.isDefault && (
                <span className="text-[10px] font-bold bg-yellow-500/25 text-yellow-400
                  border border-yellow-500/40 rounded-full px-2 py-0.5">
                  ★ {t('vehiclesPage.default')}
                </span>
              )}
              {selected?.status === 'pending' && (
                <span className="text-[10px] font-bold bg-orange-500/20 text-orange-400
                  border border-orange-500/40 rounded-full px-2 py-0.5">
                  ⏳ {t('vehiclesPage.pending')}
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold
                bg-white/10 text-gray-300 border border-white/15 rounded-full px-2.5 py-0.5">
                {typeObj?.icon}
                {typeObj ? t(typeObj.label) : selected?.vehicleType}
              </span>
            </div>
            {/* Big license plate */}
            <p className="text-2xl font-black text-white tracking-[0.18em] mt-0.5 leading-tight">
              {formatLicensePlateDisplay(selected?.licensePlateDisplay || selected?.licensePlate)}
            </p>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2 shrink-0">
            {!selected?.isDefault && (
              <button
                onClick={handleSetDefault}
                disabled={actionLoading}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold
                  text-white/60 hover:text-yellow-400 border border-white/15
                  hover:border-yellow-500/40 bg-white/5 hover:bg-yellow-500/10
                  transition-all disabled:opacity-50"
              >
                <Star size={13} />
                {t('vehiclesPage.default')}
              </button>
            )}
            <button
              onClick={openEdit}
              disabled={actionLoading}
              className="p-2.5 rounded-xl text-white/60 hover:text-yellow-400
                border border-white/15 hover:border-yellow-500/40
                bg-white/5 hover:bg-yellow-500/10 transition-all disabled:opacity-50"
              title={t('common.edit')}
            >
              <Pencil size={15} />
            </button>
            <button
              onClick={handleDelete}
              disabled={actionLoading}
              className="p-2.5 rounded-xl text-white/60 hover:text-red-400
                border border-white/15 hover:border-red-500/30
                bg-white/5 hover:bg-red-500/10 transition-all disabled:opacity-50"
              title={t('vehiclesPage.delete')}
            >
              {actionLoading
                ? <Loader2 size={15} className="animate-spin" />
                : <Trash2 size={15} />}
            </button>
          </div>
        </div>
      )}

      {/* ── Loading ── */}
      {loading && (
        <div className="relative z-10 flex justify-center items-center" style={{ height: 'calc(100vh - 180px)' }}>
          <Loader2 size={36} className="animate-spin text-yellow-400" />
        </div>
      )}

      {/* ── Empty ── */}
      {!loading && vehicles.length === 0 && (
        <div className="relative z-10 flex flex-col items-center justify-center gap-5 text-center px-8"
          style={{ height: 'calc(100vh - 180px)' }}>
          <div className="w-20 h-20 rounded-2xl bg-yellow-500/15 border border-yellow-500/30
            flex items-center justify-center">
            <Car size={32} className="text-yellow-400" />
          </div>
          <div>
            <p className="font-bold text-white text-lg mb-1">{t('vehiclesPage.emptyTitle')}</p>
            <p className="text-white/50 text-sm">{t('vehiclesPage.emptyDescription')}</p>
          </div>
          <button onClick={openAdd}
            className="flex items-center gap-2 px-6 py-3 rounded-xl
              bg-yellow-500 hover:bg-yellow-400 text-black font-bold transition-colors">
            <Plus size={15} />
            {t('vehiclesPage.addFirst')}
          </button>
        </div>
      )}

      {/* ── Main garage scene ── */}
      {!loading && vehicles.length > 0 && (
        <>
          {/* 3D viewer — fills remaining height below info bar */}
          <div className="relative z-10 flex items-center justify-center"
            style={{ height: 'calc(100vh - 220px)', minHeight: 300 }}>

            {/* Left arrow */}
            {vehicles.length > 1 && (
              <button
                onClick={prev}
                aria-label={t('vehiclesPage.previousVehicle')}
                className="absolute left-4 z-20 w-12 h-12 rounded-full
                  bg-black/40 hover:bg-black/70 border border-white/20
                  flex items-center justify-center text-white
                  transition-all hover:scale-110 backdrop-blur-sm shadow-xl"
              >
                <ChevronLeft size={22} />
              </button>
            )}

            {/* 3D canvas or placeholder */}
            <div className="w-full h-full">
              {selected?.modelUrl ? (
                <CarViewer
                  modelUrl={selected.modelUrl}
                  carColor={activeColor}
                  height="100%"
                  boundsMargin={0.85}
                />
              ) : (
                <NoModelPlaceholder hexColor={selected?.hexColor} />
              )}
            </div>

            {/* Right arrow */}
            {vehicles.length > 1 && (
              <button
                onClick={next}
                aria-label={t('vehiclesPage.nextVehicle')}
                className="absolute right-4 z-20 w-12 h-12 rounded-full
                  bg-black/40 hover:bg-black/70 border border-white/20
                  flex items-center justify-center text-white
                  transition-all hover:scale-110 backdrop-blur-sm shadow-xl"
              >
                <ChevronRight size={22} />
              </button>
            )}
          </div>

          {/* ── Dot indicators — absolute bottom-center ── */}
          {vehicles.length > 1 && (
            <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 flex gap-2">
              {vehicles.map((_, i) => (
                <button
                  key={i}
                  onClick={() => { setQuickColor(null); setSelectedIdx(i); }}
                  className={`rounded-full transition-all duration-300 ${
                    i === clampedIdx
                      ? 'bg-yellow-400 w-6 h-2'
                      : 'bg-white/30 hover:bg-white/50 w-2 h-2'
                  }`}
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* Delete confirmation */}
      <DeleteVehicleModal
        vehicle={deleteTarget}
        deleting={actionLoading}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />

      {/* Modal */}
      {modalOpen && (
        <VehicleModal
          editVehicle={editVehicle}
          onClose={() => { setModalOpen(false); setEditVehicle(null); }}
          onSaved={handleSaved}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className={`
          fixed bottom-6 left-1/2 -translate-x-1/2 z-[200]
          flex items-center gap-2.5 px-5 py-2.5 rounded-full text-sm font-semibold
          shadow-2xl backdrop-blur-md border transition-all duration-300
          ${toast.type === 'success'
            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30'
            : 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30'
          }
        `}>
          {toast.msg}
        </div>
      )}
    </div>
  );
}
