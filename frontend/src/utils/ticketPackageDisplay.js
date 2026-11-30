import { MEMBERSHIP_SERVICES_ENABLED } from '../config/features';
import { getPackageDurationLabel, getPackageTypeLabel, localizePackageCopy } from './ticketPackageRules';

const normalize = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0111/g, 'd').toLowerCase();
const serviceCopy = /service|wash|cleaning|maintenance|detailing|redemption|redeem|dich vu|rua xe|ve sinh|bao duong|cham soc xe|doi luot/;

// Service names supplied by the package also identify bundled copy without generic keywords.
export function parkingPackageCopy(value, pkg) {
  if (!value) return '';
  if (MEMBERSHIP_SERVICES_ENABLED) return value;
  const names = (pkg.serviceBenefits || []).map((item) => normalize(item.serviceName || item.name || '')).filter(Boolean);
  const isService = (part) => serviceCopy.test(normalize(part)) || names.some((name) => normalize(part).includes(name));
  return String(value).split(/\n|[;\u2022]|(?<=[.!?])\s+/).flatMap((part) => {
    if (!isService(part)) return [part.trim()];
    // Preserve parking clauses on either side of a bundled-service clause.
    return part.split(/,|\s+(?:with|and|plus|including|includes|k\u00e8m|v\u00e0|bao g\u1ed3m)\s+/i)
      .map((clause) => clause.trim()).filter((clause) => clause && !isService(clause));
  }).filter(Boolean).join(' ');
}

export function packageDescription(pkg, t) {
  return parkingPackageCopy(pkg.description, pkg, t) || t('membershipPage.parkingDescription', {
    type: getPackageTypeLabel(pkg, t), duration: getPackageDurationLabel(pkg, t),
  });
}

export function packageParkingBenefits(pkg, t, featured = false) {
  const benefits = (pkg.displayBenefits ?? pkg.benefits ?? []).map((value) => parkingPackageCopy(value, pkg, t)).filter(Boolean).map((value) => localizePackageCopy(value, t));
  if (featured) {
    const rules = [t('membershipPage.ownSlot'), t('membershipPage.noAdvanceBooking'),
      t('membershipPage.parkingPeriod', { duration: getPackageDurationLabel(pkg, t) })];
    for (const rule of rules) {
      if (new Set(benefits).size >= 3) break;
      if (!benefits.includes(rule)) benefits.push(rule);
    }
  }
  return [...new Set(benefits)].slice(0, 4);
}
