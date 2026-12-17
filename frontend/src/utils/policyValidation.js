export const POLICY_SLUG_PATTERN = '[a-z0-9]+(?:-[a-z0-9]+)*';
const slugPattern = new RegExp(`^${POLICY_SLUG_PATTERN}$`);

export const isValidPolicySlug = (slug) => {
  const value = String(slug ?? '').trim();
  return value === '' || slugPattern.test(value);
};

export const policyResponseMessage = (response, fallback) => {
  const errors = response?.data?.errors;
  if (Array.isArray(errors)) {
    const messages = errors
      .filter(error => typeof error?.msg === 'string' && error.msg.trim())
      .map(error => typeof error.path === 'string' && error.path
        ? `${error.path}: ${error.msg.trim()}`
        : error.msg.trim());
    if (messages.length) return [...new Set(messages)].join('; ');
  }
  const message = response?.data?.message;
  return typeof message === 'string' && message.trim() ? message : fallback;
};
