import { staffCustomer, staffVehicleText, staffVehicles } from './staffMembershipDisplay';
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import { Car, Crown, UserRound, X } from 'lucide-react';
import { useLanguage } from '../../../i18n/hooks/useLanguage';

export default function StaffMembershipDetails({ sub, user, onClose, formatDate, formatCurrency, remaining, StatusBadge }) {
  const { t, language } = useLanguage();
  const customer = staffCustomer(user, t);
  const unavailable = t('subscriptionUi.unavailable');
  const vehicles = staffVehicles(user) || [];
  const fields = [
    [t('staffMembershipDetails.packageType'), sub.ticketPackage?.type ? t(`adminPages.ticketUi.types.${sub.ticketPackage.type}`, { defaultValue: sub.ticketPackage.type }) : unavailable],
    [t('staffMembershipDetails.reservedSpace'), sub.slots?.map(slot => [slot.floorId?.name, slot.slotCode].filter(Boolean).join(' ')).filter(Boolean).join(', ') || t('subscriptionUi.notAssigned')],
    [t('subscriptionDetails.validFrom'), formatDate(sub.validFrom, unavailable, language)],
    [t('subscriptionDetails.expiresAt'), formatDate(sub.expireAt, unavailable, language)],
    ...(!['cancelled', 'expired'].includes(sub.status) ? [[t('staffMembershipDetails.remaining'), remaining == null ? unavailable : remaining === 0 ? t('subscriptionUi.expiresToday') : t('subscriptionUi.daysLeft', { count: remaining })]] : []),
    [t('staffMembershipDetails.paymentStatus'), sub.paymentStatus ? t(`walletPage.statuses.${sub.paymentStatus}`, { defaultValue: sub.paymentStatus }) : unavailable],
  ];
  return <Dialog open onClose={onClose} className="staff-vip-detail-layer">
    <div className="staff-vip-detail-backdrop" aria-hidden="true" />
    <div className="staff-vip-detail-position">
      <DialogPanel className="staff-vip-detail">
        <header><Crown size={30} aria-hidden="true" /><DialogTitle>{t('staffMembershipDetails.title')}</DialogTitle><button type="button" onClick={onClose} aria-label={t('subscriptionUi.close')}><X size={20} /></button></header>
        <div className="staff-vip-detail-body">
          <div className="staff-vip-detail-identity"><h3>{sub.ticketPackage?.name || t('subscriptionUi.unknownPackage')}</h3><StatusBadge status={sub.status} /></div>
          <div className="staff-vip-detail-columns">
            <div>
              <section><h3><UserRound size={19} aria-hidden="true" />{t('staffMembershipDetails.customerInformation')}</h3><p className="staff-vip-customer-name">{customer.name}</p>{customer.email && <p className="staff-vip-muted">{customer.email}</p>}</section>
              <section className="staff-vip-detail-vehicles"><h3><Car size={19} aria-hidden="true" />{t('staffMembershipDetails.registeredVehicles')}</h3><p className={vehicles.length ? 'staff-vip-emerald' : 'staff-vip-muted'}>{staffVehicleText(user, t)}</p>{vehicles.length > 0 && <ul>{vehicles.map((plate, index) => <li key={`${plate}-${index}`}><Car size={17} aria-hidden="true" />{plate}</li>)}</ul>}
                {sub.currentOwners?.length > 1 && <div className="staff-vip-owner-list">{sub.currentOwners.map((owner, index) => <p key={owner._id || index}>{staffCustomer(owner, t).name}: {staffVehicles(owner)?.length ? staffVehicles(owner).join(', ') : staffVehicleText(owner, t)}</p>)}</div>}
              </section>
            </div>
            <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          </div>
        </div>
        <footer><div><span>{t('staffMembershipDetails.amount')}</span><strong>{sub.amount != null ? formatCurrency(sub.amount, language) : unavailable}</strong></div><button type="button" onClick={onClose}>{t('subscriptionUi.close')}</button></footer>
      </DialogPanel>
    </div>
  </Dialog>;
}
