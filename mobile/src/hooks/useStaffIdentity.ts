import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';

import { fetchProfile, type Profile } from '@/api/profile.api';
import { useAuth } from '@/hooks/useAuth';

// Both staff screens resolve identity through the authenticated Profile endpoint.
export function useStaffIdentity() {
  const { user } = useAuth();
  const userId = user?.id || user?._id;
  const request = useRef(0);
  const [result, setResult] = useState<{ userId: typeof userId; profile: Profile } | null>(null);
  const [loading, setLoading] = useState(true);
  const profile = result?.userId === userId ? result?.profile : null;

  const loadProfile = useCallback(async () => {
    const version = ++request.current;
    try {
      const data = await fetchProfile();
      if (version === request.current) setResult({ userId, profile: data });
    } catch {
      // Keep the authenticated user as the fallback when profile is unavailable.
    } finally {
      if (version === request.current) setLoading(false);
    }
  }, [userId]);

  useFocusEffect(useCallback(() => {
    void loadProfile();
    return () => { request.current += 1; };
  }, [loadProfile]));

  return {
    displayName: profile?.fullName || profile?.username || user?.username || 'Staff member',
    avatar: profile?.avatar || user?.avatar,
    email: profile?.email || user?.email || '',
    loading,
    loadProfile,
  };
}
