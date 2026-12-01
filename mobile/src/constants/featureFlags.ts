// Temporary UI switch; membership-service APIs and data remain intact.
export const MEMBERSHIP_SERVICES_ENABLED = false;

// Unstructured copy can embed bundled services under arbitrary names.
// Keep it hidden until membership services are available again.
export const showMembershipCopy = (_text?: string | null) =>
  MEMBERSHIP_SERVICES_ENABLED;
