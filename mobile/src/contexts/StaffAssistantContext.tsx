import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { StaffAssistantPopup } from '@/components/staff/StaffAssistantPopup';

const StaffAssistantContext = createContext<{
  openAssistant: () => void;
  setLauncherHidden: (hidden: boolean) => void;
} | null>(null);

export function StaffAssistantProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [launcherHidden, setLauncherHidden] = useState(false);
  const openAssistant = useCallback(() => setVisible(true), []);
  const closeAssistant = useCallback(() => setVisible(false), []);
  const value = useMemo(() => ({ openAssistant, setLauncherHidden }), [openAssistant]);

  return (
    <StaffAssistantContext.Provider value={value}>
      {children}
      <StaffAssistantPopup
        visible={visible}
        launcherHidden={launcherHidden}
        onOpen={openAssistant}
        onClose={closeAssistant}
      />
    </StaffAssistantContext.Provider>
  );
}

export function useStaffAssistantLauncherHidden(hidden: boolean) {
  const context = useContext(StaffAssistantContext);
  useEffect(() => {
    context?.setLauncherHidden(hidden);
    return () => context?.setLauncherHidden(false);
  }, [context, hidden]);
}

export function useStaffAssistant() {
  const context = useContext(StaffAssistantContext);
  if (!context) throw new Error('StaffAssistantProvider is required.');
  return context;
}
