'use strict';

const REQUIRED_EVIDENCE = Object.freeze({
  start: Object.freeze({ field: 'preServicePhoto', code: 'PRE_SERVICE_PHOTO_REQUIRED' }),
  complete: Object.freeze({ field: 'afterServicePhoto', code: 'AFTER_SERVICE_PHOTO_REQUIRED' }),
});

function getRequiredEvidence(action) {
  return REQUIRED_EVIDENCE[String(action || '').toLowerCase()] || null;
}

function validateServiceEvidence(action, file) {
  const requirement = getRequiredEvidence(action);
  if (!requirement) return { valid: true, requirement: null };
  if (!file || !file.buffer) {
    const error = new Error(
      requirement.field === 'preServicePhoto'
        ? 'A pre-service vehicle photo is required before starting the service.'
        : 'An after-service vehicle photo is required before completing the service.'
    );
    error.statusCode = 400;
    error.code = requirement.code;
    throw error;
  }
  return { valid: true, requirement };
}

module.exports = { REQUIRED_EVIDENCE, getRequiredEvidence, validateServiceEvidence };
