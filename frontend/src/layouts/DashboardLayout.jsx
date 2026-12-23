import { MEMBERSHIP_SERVICES_ENABLED } from '../config/features.js';
import NotificationDropdownItem from '../components/notifications/NotificationDropdownItem';
import NotificationDetailModal from '../components/notifications/NotificationDetailModal';
import { useNotificationDetails } from '../hooks/useNotificationDetails';
import { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { Outlet, NavLink, useNavigate } from "react-router-dom";
import { apiFetch } from "../services/api";
import { getActiveSessions } from "../services/sessionService";
import { getActiveMapBookings, getActiveHolds } from "../services/bookingService";
import { getFloorSlots } from "../services/parkingFloorService";
import { logoutUser } from "../services/authService";
import { clearAuthSession, getStoredUser, notifyAuthChange, setStoredUser } from "../services/authStorage";
import logoImg from "../assets/images/logo.png";
import { useNotifications } from "../hooks/useNotifications";
import { useViolationBadge } from "../hooks/useViolationBadge";
import { sendInternalReport } from "../services/notificationService";
import { formatDistanceToNow } from "date-fns";
import { enUS } from "date-fns/locale";
import { getDashboardDensityClass } from "./staffDensity";
import { getIssueReportLink, getSafeStaffDeepLink } from "../utils/staffDeepLink";
import ValoAICopilot from "../features/valo-ai/components/ValoAICopilot";
import { getSafeCustomerNotificationLink } from "../utils/notificationLinks";
import RealtimeGateSpotlightModal from '../components/staff/RealtimeGateSpotlightModal';
import RealtimeLotAlertModal from '../components/staff/RealtimeLotAlertModal';
import SlotCameraMonitorModal from '../pages/Staff/components/SlotCameraMonitorModal';
import { StaffCameraProvider, useStaffCamera, useStaffLotState } from '../contexts/StaffCameraContext';
import { scopeAdminTypography } from './adminTypography';
import '../styles/adminTypography.css';
import '../styles/adminScrolling.css';
import '../styles/adminResponsive.css';
import '../styles/adminFilterMenus.css';
import { scopeStaffTypography } from './staffTypography';
import '../styles/staffTypography.css';
import '../styles/staffPanel.css';
import './customerDashboard.css';
import LanguageSwitch from '../i18n/components/LanguageSwitch';
import { useLanguage } from '../i18n/hooks/useLanguage';
import {
  LayoutDashboard,
  Users,
  ShieldCheck,
  ParkingCircle,
  Ticket,
  Wrench,
  BarChart2,
  DollarSign,
  Crown,
  // Customer icons
  Home,
  User,
  Wallet,
  History,
  // Manager icons
  MonitorCheck,
  Car,
  ScrollText,
  BookOpen,
  CalendarCheck,
  ArrowLeftRight,
  // Common
  Bell,
  Camera,
  Video,
  VideoOff,
  LogOut,
  Menu,
  ChevronDown,
  AlertTriangle,
  X,
  Send,
  Loader2,
  Gift,
} from "lucide-react";

// ─── Nav configs per role ─────────────────────────────────────────────────────
const NAV_CONFIG = {
  admin: [
    {
      label: "Overview",
      icon: <LayoutDashboard size={18} />,
      to: "/admin/dashboard",
    },
    {
      label: "Parking Lots",
      icon: <ParkingCircle size={18} />,
      to: "/admin/parking-lots",
    },
    {
      label: "Account Management",
      icon: <Users size={18} />,
      to: "/admin/accounts",
    },
    {
      label: "Session Management",
      icon: <MonitorCheck size={18} />,
      to: "/admin/sessions",
    },
    {
      label: "Ticket Packages",
      icon: <Ticket size={18} />,
      to: "/admin/tickets",
    },
    {
      label: "Subscriptions",
      icon: <Crown size={18} />,
      to: "/admin/subscriptions",
    },
    {
      label: "Vehicles & 3D",
      icon: <Car size={18} />,
      to: "/admin/vehicle-models",
    },
    { label: "Services", icon: <Wrench size={18} />, to: "/admin/services" },
    {
      label: "Pricing",
      icon: <DollarSign size={18} />,
      to: "/admin/pricing",
    },
    { label: "Vouchers", icon: <Gift size={18} />, to: "/admin/vouchers" },
    { label: "Customer Feedback", icon: <BookOpen size={18} />, to: "/admin/feedbacks" },
    { label: "Notifications", icon: <Bell size={18} />, to: "/admin/notifications" },
    {
      label: "Revenue Analytics",
      icon: <BarChart2 size={18} />,
      to: "/admin/revenue",
    },
    { label: "Policies", icon: <ScrollText size={18} />, to: "/admin/policies" },
    { label: "Parking violations", icon: <AlertTriangle size={18} />, to: "/admin/violation-exceptions" },
  ],
  staff: [
    {
      label: "Overview",
      icon: <LayoutDashboard size={18} />,
      to: "/staff/dashboard",
    },
    {
      label: "Customer Management",
      icon: <Users size={18} />,
      to: "/staff/accounts",
    },
    {
      label: "Session Management",
      icon: <MonitorCheck size={18} />,
      to: "/staff/sessions",
    },
    {
      label: "Live Grid Monitor",
      icon: <ParkingCircle size={18} />,
      to: "/staff/live-grid",
    },
    { label: "Gate Control", icon: <Car size={18} />, to: "/staff/gate" },
    {
      label: "Booking Management",
      icon: <BookOpen size={18} />,
      to: "/staff/bookings",
    },
    {
      label: "Ticket Packages",
      icon: <Ticket size={18} />,
      to: "/staff/tickets",
    },
    { label: "Service requests", icon: <Wrench size={18} />, to: "/staff/service-requests" },
    ...(MEMBERSHIP_SERVICES_ENABLED ? [{ label: "Membership services", icon: <Wrench size={18} />, to: "/staff/membership-services" }] : []),
    {
      label: "Subscriptions",
      icon: <Crown size={18} />,
      to: "/staff/subscriptions",
    },
    {
      label: "Notification Management",
      icon: <Bell size={18} />,
      to: "/staff/notifications",
    },
  ],
  customer: [
    { label: "Home", icon: <Home size={18} />, to: "/" },
    { label: "Profile", icon: <User size={18} />, to: "/profile" },
    {
      label: "Membership",
      icon: <ArrowLeftRight size={18} />,
      to: "/customer/membership-transfers",
    },
    { label: "My Vehicles", icon: <Car size={18} />, to: "/customer/vehicles" },
    {
      label: "My Bookings",
      icon: <CalendarCheck size={18} />,
      to: "/customer/booking",
    },
    { label: "History", icon: <History size={18} />, to: "/customer/history" },
    { label: "Wallet", icon: <Wallet size={18} />, to: "/customer/wallet" },
    { label: "Rewards", icon: <Gift size={18} />, to: "/customer/rewards" },
    { label: "Parking violations", icon: <AlertTriangle size={18} />, to: "/customer/violations" },
  ],
};

const ROLE_THEME = {
  admin: {
    accent: "from-yellow-400 to-yellow-600",
    activeBg: "bg-yellow-500/10 text-yellow-400 border-yellow-500/20",
    activeHover: "hover:text-yellow-300",
    badge: { cls: "bg-red-900/50 text-red-400", label: "Admin" },
    panelLabel: "Admin Panel",
    headerBadgeCls: "bg-red-500/10 border-red-500/20 text-red-400",
  },
  staff: {
    accent: "from-emerald-400 to-teal-600",
    activeBg: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
    activeHover: "hover:text-emerald-300",
    badge: { cls: "bg-emerald-900/50 text-emerald-400", label: "Staff" },
    panelLabel: "Staff Panel",
    headerBadgeCls: "bg-emerald-500/10 border-emerald-500/20 text-emerald-400",
  },
  customer: {
    accent: "from-yellow-400 to-yellow-600",
    activeBg: "bg-yellow-500/10 text-yellow-400 border-yellow-500/20",
    activeHover: "hover:text-yellow-300",
    badge: { cls: "bg-yellow-900/50 text-yellow-400", label: "Customer" },
    panelLabel: "My Account",
    headerBadgeCls: "bg-yellow-500/10 border-yellow-500/20 text-yellow-400",
  },
};

const getInitials = (name = "") =>
  name
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

const NAV_LABEL_KEYS = {
  Overview: 'nav.overview',
  'Parking Lots': 'nav.parkingLots',
  'Account Management': 'nav.accountManagement',
  'Customer Management': 'nav.customerManagement',
  'Session Management': 'nav.sessionManagement',
  'Live Grid Monitor': 'nav.liveGridMonitor',
  'Gate Control': 'nav.gateControl',
  'Booking Management': 'nav.bookingManagement',
  Pricing: 'nav.pricing',
  'Ticket Packages': 'nav.ticketPackages',
  Subscriptions: 'nav.subscriptions',
  Services: 'nav.services',
  'Service requests': 'staffNav.serviceRequests',
  'Membership services': 'staffNav.membershipServices',
  Policies: 'nav.policies',
  Vehicles: 'nav.vehicles',
  'Vehicles & 3D': 'nav.vehicles',
  'Revenue Analytics': 'nav.revenue',
  Vouchers: 'nav.vouchers',
  Home: 'nav.home',
  Profile: 'nav.profile',
  Membership: 'nav.membership',
  'My Vehicles': 'nav.vehicles',
  Bookings: 'nav.bookings',
  History: 'nav.history',
  Wallet: 'nav.wallet',
  Rewards: 'nav.rewards',
  'Notification Management': 'nav.notificationManagement',
};

function DashboardLayoutInner() {
  const staffCamera = useStaffCamera();
  const { t } = useLanguage();
  const copilotContentRef = useRef(null);
  const navigate = useNavigate();
  const [user, setUser] = useState(() => getStoredUser() || {});
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 768);
  const [staffDrawerOpen, setStaffDrawerOpen] = useState(false);
  const staffDrawerRef = useRef(null);
  const staffMenuRef = useRef(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef(null);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportContent, setReportContent] = useState("");
  const [reportLoading, setReportLoading] = useState(false);
  const [reportPriority, setReportPriority] = useState('WARNING');
  const [reportError, setReportError] = useState('');
  const [failedAvatarUrl, setFailedAvatarUrl] = useState("");

  // Hook for notifications
  const {
    notifications,
    unreadCount,
    loading: notificationsLoading,
    error: notificationsError,
    refresh: refreshNotifications,
    hasMore,
    fetchMore,
    markAsRead,
    markAllAsRead,
  } =
    useNotifications({ contextRole: user?.role });

  const role = user?.role;
  const { selectedNotification, openNotification, closeNotification } = useNotificationDetails(markAsRead, {
    walletCreditUserId: role === 'customer' ? user._id || user.id : undefined,
  });
  const { sidebarCount: violationSidebarCount, dismissSidebar: dismissViolationSidebar } = useViolationBadge(role);
  useEffect(() => {
    if (!staffDrawerOpen) return;
    const menuButton = staffMenuRef.current;
    const links = () => [...(staffDrawerRef.current?.querySelectorAll('nav a') || [])];
    links()[0]?.focus();
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setStaffDrawerOpen(false);
      if (event.key === 'Tab') {
        const items = links();
        const first = items[0];
        const last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    const closeOnDesktop = () => { if (window.innerWidth >= 1024) setStaffDrawerOpen(false); };
    window.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', closeOnDesktop);
    return () => {
      window.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', closeOnDesktop);
      menuButton?.focus();
    };
  }, [staffDrawerOpen]);
  useLayoutEffect(() => scopeAdminTypography(document.body, role), [role]);
  useLayoutEffect(() => scopeStaffTypography(document.body, role), [role]);
  const densityClass = getDashboardDensityClass(role);
  const navItems = NAV_CONFIG[role] || [];
  const theme = ROLE_THEME[role] || ROLE_THEME.admin;
  const displayName = user
    ? [user.profile?.firstName, user.profile?.lastName]
      .filter(Boolean)
      .join(" ") ||
    user.username ||
    "User"
    : "User";
  const avatarUrl = user?.avatar || user?.profile?.avatar || user?.avatarUrl || "";

  // Always dark mode
  useEffect(() => {
    document.documentElement.classList.add("dark");
  }, []);

  useEffect(() => {
    if (densityClass) {
      document.documentElement.classList.add(densityClass);
    }

    return () => {
      if (densityClass) {
        document.documentElement.classList.remove(densityClass);
      }
    };
  }, [densityClass]);

  // Listen for auth changes (including profile updates and cross-tab storage updates)
  useEffect(() => {
    const handleAuthChange = () => {
      setUser(getStoredUser() || {});
    };
    window.addEventListener("valo_auth_change", handleAuthChange);
    window.addEventListener("storage", handleAuthChange);
    return () => {
      window.removeEventListener("valo_auth_change", handleAuthChange);
      window.removeEventListener("storage", handleAuthChange);
    };
  }, []);

  // Fetch profile if avatar or membership metadata is missing
  useEffect(() => {
    const fetchProfileAvatar = async () => {
      if (!user || Object.keys(user).length === 0) return;
      const needsProfile = !user.profile || (user.membership?.isVip && !user.membership?.packageType);
      if (!needsProfile) return;

      const token = localStorage.getItem("accessToken");
      if (!token) return;

      try {
        const { ok, data } = await apiFetch("/profile", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (ok && data?.success) {
          const freshAvatar = data.data.profile?.avatar || "";
          const updatedUser = {
            ...user,
            ...data.data,
            avatar: freshAvatar,
            avatarUrl: freshAvatar,
          };
          setStoredUser(updatedUser, { emit: true });
          setUser(updatedUser);
        }
      } catch (err) {
        console.error("Failed fetching profile for avatar sync", err);
      }
    };

    fetchProfileAvatar();
  }, [user]);

  const handleSendReport = async () => {
    if (!reportContent.trim() || reportLoading) return;
    try {
      setReportLoading(true);
      setReportError('');
      const res = await sendInternalReport(reportContent, reportPriority);
      if (res.ok && res.data?.data?._id) {
        setReportModalOpen(false);
        setReportContent("");
        setReportPriority('WARNING');
        navigate(`/staff/notifications?incident=${encodeURIComponent(res.data.data._id)}`, { state: { adminNotified: res.data.adminNotified } });
      } else {
        setReportError(res.data?.message || 'Unable to submit the report.');
      }
    } catch {
      setReportError('Unable to submit the report. Please try again.');
    } finally {
      setReportLoading(false);
    }
  };

  // Close notif dropdown on outside click
  useEffect(() => {
    const h = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target))
        setNotifOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  const handleLogout = async () => {
    try {
      staffCamera?.stopAllCameras?.();
    } catch (_) {}
    try {
      await logoutUser();
    } catch {
      // Still clear local auth state if the server logout request fails.
    }
    clearAuthSession({ emit: false });
    navigate("/login", { replace: true });
    window.setTimeout(notifyAuthChange, 0);
  };

  return (
    <div data-customer-collapsed={role === 'customer' ? collapsed : undefined} className={`${role === 'customer' ? 'customer-dashboard-shell' : ''} ${densityClass} staff-dashboard-shell h-screen overflow-hidden bg-gray-100 dark:bg-[#0D0D0D] flex font-sans transition-colors duration-300`}>
      {role === "customer" && <NotificationDetailModal notification={selectedNotification} onClose={() => { closeNotification(); notifRef.current?.querySelector("button")?.focus(); }} contextRole="customer" />}
      {/* ══════════ SIDEBAR ══════════ */}
      {(role === 'staff' || role === 'admin') && staffDrawerOpen && <button type="button" className="staff-drawer-backdrop" aria-label="Close navigation" onClick={() => setStaffDrawerOpen(false)} />}
      {role === 'customer' && !collapsed && <button type="button" className="customer-nav-backdrop hidden" aria-label="Close navigation" onClick={() => setCollapsed(true)} />}
      <aside
        ref={staffDrawerRef}
        id="dashboard-navigation"
        data-drawer-open={role === 'staff' || role === 'admin' ? staffDrawerOpen : undefined}
        className={`
          ${collapsed ? "w-[4.5rem]" : "w-60"}
          staff-dashboard-sidebar ${role === 'staff' && !collapsed ? 'staff-sidebar-expanded' : ''}
          flex-shrink-0 bg-white dark:bg-[#111111] border-r border-gray-200 dark:border-white/5
          flex flex-col transition-all duration-300 ease-in-out relative
          z-40
        `}
      >
        {/* Logo */}
        <div className="h-[4.375rem] flex items-center px-4 border-b border-gray-200 dark:border-white/5 gap-3 shrink-0">
          {/* Icon */}
          <img
            src={logoImg}
            alt="Valo Parking"
            className="w-9 h-9 object-contain shrink-0"
          />
          {(!collapsed || staffDrawerOpen) && (
            <div className="overflow-hidden leading-none">
              <p
                className="
                  staff-shell-brand text-[13px] font-black tracking-[0.18em] whitespace-nowrap
                  bg-gradient-to-r from-yellow-500 via-yellow-300 to-yellow-600
                  bg-clip-text text-transparent
                "
              >
                VALO PARKING
              </p>
              <p className="staff-shell-caption text-[9px] font-semibold tracking-[0.25em] text-gray-400 dark:text-gray-500 uppercase whitespace-nowrap mt-0.5">
                {theme.panelLabel}
              </p>
            </div>
          )}
        </div>

        {/* Nav */}
        <nav className={`flex-1 py-4 px-2 space-y-0.5 overflow-y-auto overflow-x-hidden ${role === 'customer' ? 'scrollbar-hidden' : ''}`}>
          {navItems.map((item) => {
            const isAccountNav = item.to === '/admin/accounts';
            const label = t(NAV_LABEL_KEYS[item.label] || item.label, { defaultValue: item.label });
            return (
            <NavLink
              key={item.to}
              to={item.to}
              id={item.to === '/staff/gate' ? 'sidebar-nav-gate' : undefined}
              onClick={() => {
                setStaffDrawerOpen(false);
                if (role === 'customer' && window.innerWidth < 768) setCollapsed(true);
                if (isAccountNav) dismissViolationSidebar();
              }}
              aria-label={role === 'staff' ? label : undefined}
              end={item.to.split("/").length === 2}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold
                 transition-all duration-150 whitespace-nowrap overflow-hidden group
                 ${isActive
                  ? `${theme.activeBg} border`
                  : `text-gray-500 hover:text-gray-300 hover:bg-white/5 border border-transparent`
                }`
              }
              title={collapsed ? label : undefined}
            >
              <span className="shrink-0 relative">
                {item.icon}
                {collapsed && isAccountNav && violationSidebarCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.9)] animate-pulse" />
                )}
              </span>
              {(!collapsed || staffDrawerOpen) && (
                <span className="staff-shell-nav-label truncate flex-1">{label}</span>
              )}
              {!collapsed && isAccountNav && violationSidebarCount > 0 && (
                <span className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-black bg-rose-500 text-white shadow-[0_0_10px_rgba(244,63,94,0.7)] animate-pulse">
                  {violationSidebarCount > 9 ? '9+' : violationSidebarCount}
                </span>
              )}
            </NavLink>
          );})}
        </nav>

        {/* Collapse toggle */}
        <button
          onClick={() => setCollapsed((c) => !c)}
          aria-label={role === 'staff' ? (collapsed ? 'Expand navigation' : 'Collapse navigation') : undefined}
          aria-expanded={role === 'staff' ? !collapsed : undefined}
          className="
            staff-dashboard-collapse absolute -right-3 top-[5.125rem]
            w-6 h-6 bg-gray-100 dark:bg-[#1C1C1C] border border-gray-200 dark:border-white/10 rounded-full
            flex items-center justify-center
            text-gray-500 hover:text-gray-900 dark:hover:text-white hover:border-gray-300 dark:hover:border-white/30
            transition-all z-20
          "
        >
          {collapsed ? (
            <ChevronDown size={11} className="-rotate-90" />
          ) : (
            <ChevronDown size={11} className="rotate-90" />
          )}
        </button>
      </aside>

      {/* ══════════ MAIN AREA ══════════ */}
      <div className="staff-dashboard-main flex-1 flex flex-col overflow-hidden">
        {/* Topbar */}
        <header data-notifications-open={role === 'staff' ? notifOpen : undefined} className="staff-dashboard-topbar h-[4.375rem] bg-white dark:bg-[#111111] border-b border-gray-200 dark:border-white/5 flex items-center justify-between px-6 shrink-0 transition-colors duration-300">
          {/* Hamburger (mobile) */}
          <button
            ref={staffMenuRef}
            className="lg:hidden text-gray-500 hover:text-gray-900 dark:hover:text-white"
            onClick={() => role === 'staff' || role === 'admin' ? setStaffDrawerOpen((open) => !open) : setCollapsed((c) => !c)}
            aria-label="Toggle navigation"
            aria-controls="dashboard-navigation"
            aria-expanded={role === 'customer' ? !collapsed : staffDrawerOpen}
          >
            <Menu size={20} />
          </button>

          <div className="hidden lg:block" />

          {/* Right zone */}
          <div className="staff-shell-toolbar flex items-center gap-3">
            {role !== 'staff' && <LanguageSwitch variant="dark" size="sm" className="staff-shell-control" />}

            {/* Role badge */}
            <div
              className={`staff-shell-control staff-shell-role-badge flex items-center gap-2 px-3 py-1.5 rounded-lg border ${theme.headerBadgeCls}`}
            >
              <ShieldCheck size={13} />
              <span className="text-xs font-bold uppercase">
                {theme.badge.label}
              </span>
            </div>

            {role === 'staff' && <LanguageSwitch variant="dark" size="sm" className="staff-shell-control staff-topbar-language" showChevron />}

            {/* Gate & Parking Lot Camera Switches (Staff only) */}
            {role === 'staff' && (
              <>
                <button
                  type="button"
                  onClick={() => staffCamera?.toggleGateCameras?.()}
                  className={`staff-shell-control staff-topbar-camera flex items-center gap-1.5 px-2.5 py-1.5 h-9 rounded-xl border transition-all font-semibold text-xs ${
                    staffCamera?.hasLiveCameras
                      ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border-emerald-500/25'
                      : 'bg-gray-500/10 hover:bg-gray-500/20 text-gray-400 border-gray-500/25'
                  }`}
                  title={staffCamera?.hasLiveCameras ? "Gate Camera is Live (Auto-Scan active • Click to turn off)" : "Gate Camera is Off (Click to turn on with Auto-Scan)"}
                  aria-label="Toggle Gate Camera"
                  role="switch"
                  aria-checked={Boolean(staffCamera?.hasLiveCameras)}
                >
                  {staffCamera?.hasLiveCameras ? <Video size={15} aria-hidden="true" /> : <VideoOff size={15} aria-hidden="true" />}
                  <span>Gate</span>
                  <span aria-hidden="true" className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ${staffCamera?.hasLiveCameras ? 'bg-emerald-500' : 'bg-zinc-600'}`}>
                    <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform duration-200 ${staffCamera?.hasLiveCameras ? 'translate-x-4' : 'translate-x-0'}`} />
                  </span>
                  <span className="w-6 text-left">{staffCamera?.hasLiveCameras ? 'ON' : 'OFF'}</span>
                </button>

                <TopbarLotCameraButton />
              </>
            )}

            {/* Report Issue (Staff only) */}
            {role === 'staff' && (
              <button
                onClick={() => setReportModalOpen(true)}
                className="staff-shell-control staff-shell-report-button flex items-center gap-2 px-3 py-1.5 h-9 rounded-xl bg-orange-500/10 hover:bg-orange-500/20 text-orange-400 hover:text-orange-300 border border-orange-500/20 transition-all font-semibold text-xs"
                title="Report an Issue"
                aria-label="Report an issue"
              >
                <AlertTriangle size={15} />
                <span className="hidden sm:inline">Report Issue</span>
              </button>
            )}

            {role === 'staff' && <span className="staff-topbar-divider" aria-hidden="true" />}

            {/* Logout */}
            <button
              onClick={handleLogout}
              className="w-9 h-9 rounded-xl bg-gray-100 dark:bg-white/5 hover:bg-red-500/10 flex items-center justify-center text-gray-500 dark:text-gray-400 hover:text-red-400 transition-colors"
              title="Logout"
              aria-label={role === 'staff' ? 'Log out' : undefined}
            >
              <LogOut size={17} />
            </button>

            {/* Notifications */}
            <div className="relative" ref={notifRef} onKeyDown={(event) => {
              if ((role === 'customer' || role === 'staff') && event.key === 'Escape') { setNotifOpen(false); notifRef.current?.querySelector('button')?.focus(); }
            }}>
              <button
                onClick={() => setNotifOpen((o) => !o)}
                aria-label={role === 'staff' || role === 'customer' ? 'Notifications' : undefined}
                aria-expanded={role === 'staff' || role === 'customer' ? notifOpen : undefined}
                className="relative w-9 h-9 rounded-xl bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 flex items-center justify-center text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
              >
                <Bell size={17} />
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 w-4 h-4 bg-red-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className={`${role === "customer" ? "customer-notification-dropdown" : ""} staff-shell-notifications absolute right-0 top-[calc(100%+8px)] w-80 bg-white dark:bg-[#1A1A1A] border border-gray-200 dark:border-white/10 rounded-2xl shadow-2xl overflow-hidden z-50 flex flex-col max-h-[400px]`}>
                  <div className="px-4 py-3 border-b border-gray-100 dark:border-white/5 flex justify-between items-center bg-gray-50 dark:bg-[#111]">
                    <p className="text-gray-900 dark:text-white font-bold text-sm">
                      Notifications
                    </p>
                    {unreadCount > 0 && (
                      <button
                        onClick={markAllAsRead}
                        className="text-xs text-emerald-500 hover:text-emerald-400 font-medium"
                      >
                        Mark all as read
                      </button>
                    )}
                  </div>
                  <div className="overflow-y-auto flex-1">
                    {role === 'customer' && notificationsError ? (
                      <div className="customer-notification-state" role="alert">Unable to load notifications.<button type="button" onClick={refreshNotifications}>Try again</button></div>
                    ) : role === 'customer' && notificationsLoading && notifications.length === 0 ? (
                      <div className="customer-notification-state" role="status">Loading notifications?</div>
                    ) : notifications.length === 0 ? (
                      <div className="p-6 text-center text-gray-500 text-sm">
                        No notifications
                      </div>
                    ) : (
                      notifications.map((n) => role === "customer" ? (
                        <NotificationDropdownItem key={n.notificationId || n._id} notification={n} onRead={markAsRead} onOpen={() => { setNotifOpen(false); openNotification(n); }} />
                      ) : (
                        <div
                          key={n._id || n.notificationId}
                          onClick={() => {
                            if (!n.isRead) markAsRead(n.notificationId || n._id);

                            let dest = null;
                            if (role === 'staff') {
                              dest = getSafeStaffDeepLink(n);
                            } else if (role === 'admin') {
                              dest = getIssueReportLink(n, role);
                            }
                            
                            if (dest) {
                              setNotifOpen(false);
                              navigate(dest);
                            }

                            if (role === "customer") {
                              const destination = getSafeCustomerNotificationLink(n);
                              if (destination) {
                                setNotifOpen(false);
                                navigate(destination);
                              }
                            }
                          }}
                          className={`flex items-start gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-white/5 border-b border-gray-100 dark:border-white/5 last:border-0 cursor-pointer transition-colors ${!n.isRead ? "bg-emerald-50/50 dark:bg-emerald-500/5" : ""}`}
                        >
                          <div
                            className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${!n.isRead ? "bg-emerald-500" : "bg-transparent"}`}
                          />
                          <div className="flex-1 min-w-0">
                            <p
                              className={`text-xs font-medium ${!n.isRead ? "text-gray-900 dark:text-white" : "text-gray-600 dark:text-gray-400"}`}
                            >
                              {n.title}
                            </p>
                            <p className="text-gray-500 dark:text-gray-500 text-[11px] mt-0.5 line-clamp-2">
                              {n.content}
                            </p>
                            <p className="text-gray-400 dark:text-gray-600 text-[10px] mt-1">
                              {n.createdAt
                                ? formatDistanceToNow(new Date(n.createdAt), {
                                  addSuffix: true,
                                  locale: enUS,
                                })
                                : "Just now"}
                            </p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="p-2 border-t border-gray-100 dark:border-white/5 bg-gray-50 dark:bg-[#111]">
                    <button
                      onClick={() => {
                        if (role === "staff" || role === "admin") {
                          setNotifOpen(false);
                          navigate(`/${role}/notification-inbox`);
                        } else {
                          fetchMore();
                        }
                      }}
                      disabled={
                        role === "customer" && (notificationsLoading || !hasMore)
                      }
                      className="w-full text-center text-xs text-gray-500 hover:text-gray-900 dark:hover:text-white py-1"
                    >
                      {role === "customer"
                        ? notificationsLoading
                          ? "Loading earlier notifications..."
                          : hasMore
                            ? "View earlier notifications"
                            : "All notifications loaded"
                        : "Open notification inbox"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Avatar */}
            <div
              className={`staff-shell-avatar w-9 h-9 rounded-full bg-gradient-to-br ${theme.accent}
                flex items-center justify-center text-black font-extrabold text-sm cursor-pointer overflow-hidden shrink-0 shadow-sm select-none`}
              title={displayName}
            >
              {avatarUrl && failedAvatarUrl !== avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt="Avatar"
                  className="w-full h-full object-cover"
                  onError={() => setFailedAvatarUrl(avatarUrl)}
                />
              ) : (
                <span>{getInitials(displayName)}</span>
              )}
            </div>
          </div>
        </header>

        {/* Page content */}
        <main
          ref={copilotContentRef}
          className="dashboard-page-content scrollbar-hidden flex-1 overflow-y-auto bg-gray-100 transition-colors duration-300 dark:bg-[#0D0D0D]"
        >
          <Outlet />
        </main>
      </div>
      {(role === 'admin' || role === 'staff') && <ValoAICopilot contentRef={copilotContentRef} />}

      {/* Report Modal */}
      {reportModalOpen && (
        <div className="staff-report-overlay fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#1A1A1A] w-full max-w-md rounded-2xl shadow-2xl overflow-hidden border border-gray-200 dark:border-white/10 animate-in zoom-in-95 duration-200">
            <div className="px-6 py-4 border-b border-gray-100 dark:border-white/5 flex items-center justify-between">
              <h3 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <AlertTriangle className="text-orange-500" size={20} />
                Report an Issue
              </h3>
              <button
                onClick={() => setReportModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-white transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-6">
              <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                Include the location and what happened. Follow Admin instructions in Issue Reports.
              </p>
              <label className="mb-3 block text-sm font-semibold text-gray-700 dark:text-gray-200">
                Priority
                <select value={reportPriority} disabled={reportLoading} onChange={e => setReportPriority(e.target.value)}
                  className="ml-3 rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 dark:border-white/10 dark:bg-[#111111]">
                  <option value="INFO">Normal</option>
                  <option value="WARNING">High</option>
                  <option value="ERROR">Urgent</option>
                </select>
              </label>
              <textarea
                aria-label="Issue details"
                value={reportContent}
                onChange={(e) => setReportContent(e.target.value)}
                maxLength={2000}
                disabled={reportLoading}
                placeholder="Type your report here..."
                className="w-full h-32 px-4 py-3 bg-gray-50 dark:bg-[#111111] border border-gray-200 dark:border-white/10 rounded-xl focus:ring-2 focus:ring-orange-500/50 focus:border-orange-500 text-gray-900 dark:text-white text-sm resize-none transition-all placeholder:text-gray-400 dark:placeholder:text-gray-600"
              />
              {reportError && <p role="alert" className="mt-2 text-sm text-red-500">{reportError}</p>}
            </div>

            <div className="px-6 py-4 border-t border-gray-100 dark:border-white/5 bg-gray-50 dark:bg-[#111111] flex justify-end gap-3">
              <button
                onClick={() => setReportModalOpen(false)}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/5 transition-colors"
                disabled={reportLoading}
              >
                Cancel
              </button>
              <button
                onClick={handleSendReport}
                disabled={!reportContent.trim() || reportLoading}
                className="px-6 py-2 rounded-xl text-sm font-bold text-white bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 transition-all shadow-lg shadow-orange-500/20"
              >
                {reportLoading ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Send size={16} />
                )}
                Send Report
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Realtime Gate Spotlight Live Modal (Staff only) */}
      {role === 'staff' && <RealtimeGateSpotlightModal />}
    </div>
  );
}

// Isolated topbar toggle so lot scan updates never re-render DashboardLayoutInner
function TopbarLotCameraButton() {
  const staffCamera = useStaffCamera();
  const lotState = useStaffLotState();
  const isOn = Boolean(lotState?.lotAutoScanEnabled);

  return (
    <button
      type="button"
      onClick={() => staffCamera?.toggleLotCamera?.()}
      className={`staff-shell-control staff-topbar-lot-camera flex items-center gap-1.5 px-2.5 py-1.5 h-9 rounded-xl border transition-all font-semibold text-xs ${
        isOn
          ? 'bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border-cyan-500/30'
          : 'bg-gray-500/10 hover:bg-gray-500/20 text-gray-400 border-gray-500/25'
      }`}
      title={isOn ? "Parking Lot Camera is Live (8s Auto-Scan active • Click to turn off)" : "Parking Lot Camera is Off (Click to turn on with 8s Auto-Scan)"}
      aria-label="Toggle Parking Lot Camera"
      role="switch"
      aria-checked={isOn}
    >
      <Camera size={15} aria-hidden="true" />
      <span>Lot</span>
      <span aria-hidden="true" className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ${isOn ? 'bg-cyan-500' : 'bg-zinc-600'}`}>
        <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform duration-200 ${isOn ? 'translate-x-4' : 'translate-x-0'}`} />
      </span>
      <span className="w-6 text-left">{isOn ? 'ON' : 'OFF'}</span>
    </button>
  );
}

// Isolated host component so lot camera state changes NEVER re-render DashboardLayoutInner (Sidebar/Header/Copilot)
function GlobalLotSurveillanceHost() {
  const staffCamera = useStaffCamera();
  const lotState = useStaffLotState();
  const navigate = useNavigate();
  const storedUser = getStoredUser();
  const role = String(storedUser?.role || '').toLowerCase();
  const fetchedFloorsOnceRef = useRef(false);

  useEffect(() => {
    if (role !== 'staff' && role !== 'admin') return;
    if (fetchedFloorsOnceRef.current || (lotState?.lotFloors?.length || 0) > 0) return;
    fetchedFloorsOnceRef.current = true;
    apiFetch('/parking-floors')
      .then((res) => {
        const list = res?.data?.data || res?.data || [];
        if (Array.isArray(list) && list.length > 0) {
          staffCamera?.setLotContextData?.({ floors: list });
        }
      })
      .catch(() => {});
  }, [role, lotState?.lotFloors?.length, staffCamera]);

  // Keep live lot context (sessions, bookings, holds, slots) hydrated when Lot Camera runs in background (Staff workstation) or Admin modal is open
  const lotBgHydrateActive = Boolean(
    role === 'staff'
      ? (lotState?.lotAutoScanEnabled || lotState?.lotModalOpen)
      : lotState?.lotModalOpen
  );
  const lotFloorsRef = useRef(lotState?.lotFloors || []);
  useEffect(() => {
    lotFloorsRef.current = lotState?.lotFloors || [];
  }, [lotState?.lotFloors]);

  useEffect(() => {
    if ((role !== 'staff' && role !== 'admin') || !lotBgHydrateActive) return undefined;
    let cancelled = false;

    const hydrateLotTelemetry = async () => {
      try {
        let floorsList = lotFloorsRef.current;
        if (!Array.isArray(floorsList) || floorsList.length === 0) {
          const floorsRes = await apiFetch('/parking-floors');
          floorsList = floorsRes?.data?.data || floorsRes?.data || [];
        }
        const [sessionsRes, bookingsRes, holdsRes, ...slotResList] = await Promise.all([
          getActiveSessions().catch(() => null),
          getActiveMapBookings().catch(() => null),
          getActiveHolds().catch(() => null),
          ...(Array.isArray(floorsList) ? floorsList.map((f) => getFloorSlots(f._id).catch(() => null)) : []),
        ]);
        if (cancelled) return;
        const dbSlotsAll = slotResList.flatMap((r) => (r?.ok ? (r.data?.data || []) : []));
        staffCamera?.setLotContextData?.({
          ...(Array.isArray(floorsList) && floorsList.length > 0 ? { floors: floorsList } : {}),
          ...(sessionsRes?.ok ? { activeSessions: sessionsRes.data?.data || [] } : {}),
          ...(bookingsRes?.ok ? { activeBookings: bookingsRes.data?.data || [] } : {}),
          ...(holdsRes?.ok ? { activeHolds: holdsRes.data?.data || [] } : {}),
          ...(dbSlotsAll.length > 0 ? { dbSlots: dbSlotsAll } : {}),
        });
      } catch {
        // ignore background telemetry refresh errors
      }
    };

    hydrateLotTelemetry();
    const timer = setInterval(hydrateLotTelemetry, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [role, lotBgHydrateActive, staffCamera]);

  const handleLotAutoScanChange = useCallback((enabled) => {
    staffCamera?.setLotAutoScanEnabled?.(enabled);
  }, [staffCamera]);

  const handleLotSlotStatusUpdate = useCallback((results, floorId) => {
    staffCamera?.updateLotScanResults?.(results, floorId);
  }, [staffCamera]);

  const handleLotBackgroundViolation = useCallback((alertPayload) => {
    staffCamera?.setLotBackgroundAlert?.(alertPayload);
  }, [staffCamera]);

  const handleLotCheckoutSlot = useCallback((sessionOrSlot) => {
    staffCamera?.setLotCheckoutRequest?.(sessionOrSlot);
    staffCamera?.closeLotCameraModal?.();
    navigate('/staff/live-grid');
  }, [staffCamera, navigate]);

  const handleCloseLotModal = useCallback(() => {
    staffCamera?.closeLotCameraModal?.();
  }, [staffCamera]);

  if (role !== 'staff' && role !== 'admin') return null;

  return (
    <>
      {role === 'staff' && <RealtimeLotAlertModal />}
      {(role === 'staff' ? (lotState?.lotModalOpen || lotState?.lotAutoScanEnabled) : Boolean(lotState?.lotModalOpen)) && (
        <SlotCameraMonitorModal
          isOpen={Boolean(lotState?.lotModalOpen)}
          onClose={handleCloseLotModal}
          floors={lotState?.lotFloors || []}
          currentFloorId={lotState?.lotFloorId || lotState?.lotFloors?.[0]?._id || null}
          activeSessions={lotState?.lotActiveSessions || []}
          dbSlots={lotState?.lotDbSlots || []}
          activeBookings={lotState?.lotActiveBookings || []}
          activeHolds={lotState?.lotActiveHolds || []}
          preferRemoteCamera={role === 'admin'}
          keepAliveInBackground={role === 'staff'}
          externalAutoScan={role === 'staff' ? Boolean(lotState?.lotAutoScanEnabled) : false}
          onAutoScanChange={handleLotAutoScanChange}
          onFloorCalibrationSaved={staffCamera?.updateLotFloorCalibration}
          captureSnapshotRef={staffCamera?.lotCaptureSnapshotRef}
          onSlotStatusUpdate={handleLotSlotStatusUpdate}
          onBackgroundViolation={handleLotBackgroundViolation}
          onCheckoutSlot={handleLotCheckoutSlot}
        />
      )}
    </>
  );
}

export default function DashboardLayout() {
  return (
    <StaffCameraProvider>
      <DashboardLayoutInner />
      <GlobalLotSurveillanceHost />
    </StaffCameraProvider>
  );
}
