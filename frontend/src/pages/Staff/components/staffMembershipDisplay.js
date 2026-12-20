export function staffCustomer(user, t) {
  const available = user && typeof user === 'object';
  return {
    name: available ? user.username || t('staffMembershipDetails.valoUser') : t('staffMembershipDetails.accountUnavailable'),
    email: available ? user.email || t('subscriptionUi.noEmailShort') : '',
  };
}

export function staffVehicles(user) {
  return Array.isArray(user?.vehicles) && user.vehicles.every(plate => typeof plate === 'string' && plate.trim()) ? user.vehicles : null;
}

export function staffVehicleText(user, t) {
  if (!staffVehicles(user)) return t('staffMembershipDetails.vehicleUnavailable');
  return user.vehicles.length ? t('staffMembershipDetails.vehicleCount', { count: user.vehicles.length }) : t('staffMembershipDetails.noVehicles');
}

