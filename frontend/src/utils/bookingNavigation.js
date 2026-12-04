export const buildBookingUrl = (serviceId) => {
  const normalizedServiceId = String(serviceId || '').trim();
  if (!normalizedServiceId) return '/booking';

  const params = new URLSearchParams({ serviceId: normalizedServiceId });
  return `/booking?${params.toString()}`;
};

export const buildLoginUrl = (returnUrl) => {
  const normalizedReturnUrl = String(returnUrl || '').trim();
  if (!normalizedReturnUrl) return '/login';

  const params = new URLSearchParams({ returnUrl: normalizedReturnUrl });
  return `/login?${params.toString()}`;
};

export const getSafeReturnUrl = (search = '') => {
  const returnUrl = new URLSearchParams(search).get('returnUrl');

  if (!returnUrl || !returnUrl.startsWith('/') || returnUrl.startsWith('//')) {
    return '';
  }

  return returnUrl;
};

const RESTRICTED_CUSTOMER_PREFIXES = /^\/(?:admin|staff|unauthorized|login)(?:\/|$|\?|#)/i;

export const isCustomerAllowedReturnUrl = (returnUrl = '') =>
  Boolean(returnUrl) && !RESTRICTED_CUSTOMER_PREFIXES.test(String(returnUrl).trim());

export const resolvePostLoginDestination = (role, returnUrl = '') => {
  const roleRedirect = {
    admin: '/admin/dashboard',
    staff: '/staff/dashboard',
  };

  if (roleRedirect[role]) return roleRedirect[role];
  if (role === 'customer' && isCustomerAllowedReturnUrl(returnUrl)) return returnUrl;
  return '/';
};

export const resolveCrossTabRoute = ({ role, pathname, search = '' }) => {
  if (!role || /^\/(?:kiosk|kiosk-out|kiost|kiost-out|oauth\/callback)(?:\/|$)/i.test(pathname)) {
    return null;
  }

  if (role === 'admin') {
    return /^\/admin(?:\/|$)/i.test(pathname) ? null : '/admin/dashboard';
  }

  if (role === 'staff') {
    return /^\/staff(?:\/|$)/i.test(pathname) ? null : '/staff/dashboard';
  }

  if (role === 'customer') {
    if (/^\/(?:admin|staff|unauthorized|login)(?:\/|$)/i.test(pathname)) {
      const returnUrl = pathname === '/login' ? getSafeReturnUrl(search) : '';
      return resolvePostLoginDestination('customer', returnUrl);
    }
    return null;
  }

  return null;
};

export const findRequestedService = (services = [], serviceId = '') =>
  services.find((service) => String(service?._id) === String(serviceId)) || null;
