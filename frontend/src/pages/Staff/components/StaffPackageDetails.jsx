import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import { Clock3, FileText, RefreshCw, Tag, Ticket, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export default function StaffPackageDetails({ pkg, onClose, typeMeta, formatCurrency, formatDate }) {
  const { t, i18n } = useTranslation();
  const unavailable = t('staffPackageDetails.unavailable');
  const Icon = typeMeta.Icon;
  const duration = pkg.durationMinutes != null
    ? t('staffPackageDetails.minutes', { count: pkg.durationMinutes })
    : pkg.durationDays != null ? t('staffPackageDetails.days', { count: pkg.durationDays }) : unavailable;
  const fields = [
    [Tag, t('staffPackageDetails.type'), pkg.type ? t(`adminPages.ticketUi.types.${pkg.type}`, { defaultValue: pkg.type }) : unavailable],
    [Ticket, t('adminPages.ticketUi.price'), pkg.price != null ? formatCurrency(pkg.price, i18n.language) : unavailable],
    [Clock3, t('staffPackageDetails.duration'), duration],
    [RefreshCw, t('staffPackageDetails.updated'), formatDate(pkg.updatedAt, unavailable, i18n.language)],
  ];
  return (
    <Dialog open onClose={onClose} className="stp-details-layer">
      <div className="stp-details-backdrop" aria-hidden="true" />
      <div className="stp-details-position">
        <DialogPanel className="stp-details">
          <header className="stp-details-header">
            <Ticket size={30} className="stp-details-ticket" aria-hidden="true" />
            <div><DialogTitle>{t('staffPackageDetails.title')}</DialogTitle><p>{t('staffPackageDetails.subtitle')}</p></div>
            <button type="button" onClick={onClose} aria-label={t('adminPages.ticketUi.close')}><X size={20} /></button>
          </header>
          <div className="stp-details-body">
            <div className="stp-details-identity">
              <Icon size={32} className={typeMeta.icon.split(' ').find((token) => token.startsWith('text-'))} aria-hidden="true" />
              <h3>{pkg.name || t('adminPages.ticketUi.untitled')}</h3>
              <span className={`stp-details-status ${pkg.isActive ? 'is-active' : ''}`}><span aria-hidden="true" />{pkg.isActive ? t('adminPages.ticketUi.active') : t('adminPages.ticketUi.inactive')}</span>
            </div>
            <div className="stp-details-columns">
              <dl>{fields.map(([FieldIcon, label, value]) => <div key={label}><dt><FieldIcon size={18} aria-hidden="true" />{label}</dt><dd>{value}</dd></div>)}</dl>
              <section className="stp-details-description"><h3><FileText size={20} aria-hidden="true" />{t('adminPages.ticketUi.description')}</h3><p>{pkg.description || unavailable}</p></section>
            </div>
          </div>
          <footer><button type="button" onClick={onClose}>{t('adminPages.ticketUi.close')}</button></footer>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
