import ViolationIncidents from './pages/Staff/ViolationIncidents';
import { MEMBERSHIP_SERVICES_ENABLED } from './config/features.js';
import { useLayoutEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation, matchPath } from "react-router-dom";
import { SocketProvider } from "./contexts/SocketProvider";
import { StaffCameraProvider } from "./contexts/StaffCameraContext";

// Layouts
import MainLayout from "./layouts/MainLayout";
import DashboardLayout from "./layouts/DashboardLayout";

// Guard
import ProtectedRoute from "./components/ProtectedRoute";
import CrossTabAuthSync from "./components/CrossTabAuthSync";

// Pages – Guest
import GuestHome from "./pages/Guest/GuestHome";
import LoginPage from "./pages/Guest/LoginPage";
import ParkingMap from "./pages/Guest/ParkingMap";
import ServiceList from "./pages/Guest/ServiceList";
import PolicyList from "./pages/Guest/PolicyList";
import PolicyDetail from "./pages/Guest/PolicyDetail";
import OAuthCallback from "./pages/OAuthCallback";

// Pages - Kiosk
import KioskFlow from "./pages/Kiosk/KioskFlow";
import KioskOutFlow from "./pages/KioskOut/KioskOutFlow";

// Pages – Admin
import AdminDashboard from "./pages/Admin/Dashboard";
import VehicleManagement from "./pages/Admin/VehicleManagement";
import AdminProfile from "./pages/Admin/AdminProfile";
import ParkingLots from "./pages/Admin/ParkingLots";
import PricingManagement from "./pages/Admin/PricingManagement";
import AdminServiceManager from "./pages/Admin/AdminServiceManager";
import TicketPackages from "./pages/Admin/TicketPackages";
import AccountManagement from "./pages/Admin/AccountManagement";
import PolicyManagement from "./pages/Admin/PolicyManagement";
import SubscriptionManagement from "./pages/Admin/SubscriptionManagement";
import RevenueAnalytics from "./pages/Admin/RevenueAnalytics";
import VoucherManagement from "./pages/Admin/VoucherManagement";
import FeedbackManagement from "./pages/Admin/FeedbackManagement";

// Pages – Staff
import StaffDashboard from "./pages/Staff/Dashboard";
import StaffProfile from "./pages/Staff/StaffProfile";
import StaffSessionManagement from "./pages/Staff/SessionManagement";
import StaffAccountManagement from "./pages/Staff/AccountManagement";
import NotificationManagement from "./pages/Staff/NotificationManagement";
import LiveGridMonitor from "./pages/Staff/LiveGridMonitor";
import BookingManagement from "./pages/Staff/BookingManagement";
import GateControl from "./pages/Staff/GateControl";
import ServiceRequests from "./pages/Staff/ServiceRequests";

// Pages – Customer
import CustomerProfile from "./pages/Customer/CustomerProfile";
import Membership from "./pages/Customer/Membership";
import MembershipServices from './components/membership/MembershipServices';
import MembershipHub from "./pages/Customer/MembershipHub";
import MyVehicles from "./pages/Customer/MyVehicles";
import WalletPage from "./pages/Wallet/WalletPage";
import ParkingHistory from "./pages/Customer/ParkingHistory";
import CustomerNotifications from "./pages/Customer/CustomerNotifications";
import BookingPage from "./pages/Customer/BookingPage";
import CreateBookingPage from "./pages/Customer/CreateBookingPage";
import LoyaltyRewards from "./pages/Customer/LoyaltyRewards";

// Misc
import UnauthorizedPage from "./pages/UnauthorizedPage";

// Hide only the document scrollbar on Guest routes and these Customer pages.
function GuestPageScrollbar() {
  const { pathname } = useLocation();
  const isGuestPage = ["/", "/services", "/parking-map", "/policies", "/policies/:slug", "/policy", "/login", "/oauth/callback", "/booking", "/membership"]
    .some((path) => matchPath(path, pathname));

  useLayoutEffect(() => {
    if (!isGuestPage) return undefined;

    const root = document.documentElement;
    root.classList.add("guest-page-scrollbar-hidden");
    return () => root.classList.remove("guest-page-scrollbar-hidden");
  }, [isGuestPage]);

  return null;
}

function RedirectOldWalletRoutes() {
  const location = useLocation();
  return <Navigate to={`/customer/wallet${location.search}`} replace />;
}

function RedirectLegacyMembershipMarketplace() {
  const location = useLocation();
  const routeTransferId = location.pathname
    .match(/^\/customer\/membership-transfer-marketplace\/([^/]+)$/)?.[1];
  const legacyParams = new URLSearchParams(location.search);
  const transferId = routeTransferId || legacyParams.get("transferId");
  const targetParams = new URLSearchParams({ tab: "marketplace" });

  if (transferId) {
    targetParams.set("transferId", transferId);
  }

  return (
    <Navigate
      to={`/customer/membership-transfers?${targetParams.toString()}`}
      replace
    />
  );
}

export default function App() {
  return (
    <SocketProvider>
      <StaffCameraProvider>
        <BrowserRouter>
          <CrossTabAuthSync />
          <GuestPageScrollbar />
          <Routes>
          {/* ── Standalone Kiosk app ── */}
          <Route path="/kiosk/*" element={<KioskFlow assignedGate="ENTRY_1" basePath="/kiosk" />} />
          <Route path="/kiosk-out/*" element={<KioskOutFlow assignedGate="EXIT_1" basePath="/kiosk-out" />} />
          {/* Typo Catchers */}
          <Route
            path="/kiost-out/*"
            element={<Navigate to="/kiosk-out" replace />}
          />
          <Route path="/kiost/*" element={<Navigate to="/kiosk" replace />} />

          {/* ── Public: Navbar + Footer ── */}
          <Route element={<MainLayout />}>
            <Route path="/" element={<GuestHome />} />
            <Route path="/parking-map" element={<ParkingMap />} />
            <Route path="/services" element={<ServiceList />} />
            <Route path="/policies" element={<PolicyList />} />
            <Route path="/policies/:slug" element={<PolicyDetail />} />
            <Route path="/policy" element={<Navigate to="/policies" replace />} />

            {/* Protected routes that use MainLayout (Light theme with top navbar) */}
            <Route
              path="/booking"
              element={
                <ProtectedRoute allowedRoles={["customer"]}>
                  <CreateBookingPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/membership"
              element={
                <ProtectedRoute allowedRoles={["customer"]}>
                  <Membership />
                </ProtectedRoute>
              }
            />
          </Route>

          {/* ── Standalone auth page ── */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/oauth/callback" element={<OAuthCallback />} />

          {/* ══════════════════════════════════════════
            ADMIN section — DashboardLayout chung
            Only the "admin" role can access this route
        ══════════════════════════════════════════ */}
          <Route
            element={
              <ProtectedRoute allowedRoles={["admin"]}>
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route path="/admin/violation-exceptions" element={<ViolationIncidents role="admin" />} />
            <Route path="/admin/dashboard" element={<AdminDashboard />} />
            <Route path="/admin/feedbacks" element={<FeedbackManagement />} />
            <Route path="/admin/accounts" element={<AccountManagement />} />
            <Route
              path="/admin/vehicle-models"
              element={<VehicleManagement />}
            />
            <Route path="/admin/services" element={<AdminServiceManager />} />
            <Route path="/admin/policies" element={<PolicyManagement />} />
            <Route path="/admin/live-grid" element={<Navigate to="/admin/parking-lots" replace />} />
            <Route path="/admin/parking-lots" element={<ParkingLots />} />
            <Route path="/admin/bookings" element={<BookingManagement />} />
            <Route path="/admin/sessions" element={<StaffSessionManagement />} />
            <Route path="/admin/pricing" element={<PricingManagement />} />
            <Route path="/admin/tickets" element={<TicketPackages />} />
            <Route path="/admin/subscriptions" element={<SubscriptionManagement />} />
            <Route path="/admin/revenue" element={<RevenueAnalytics />} />
            <Route path="/admin/vouchers" element={<VoucherManagement />} />
            <Route path="/admin/profile" element={<AdminProfile />} />
            <Route
              path="/admin/notifications"
              element={<NotificationManagement role="admin" />}
            />
            <Route
              path="/admin/notification-inbox"
              element={<CustomerNotifications contextRole="admin" />}
            />
          </Route>

          {/* ══════════════════════════════════════════
            STAFF section — DashboardLayout chung
            Only the "staff" role can access this route
        ══════════════════════════════════════════ */}
          <Route
            element={
              <ProtectedRoute allowedRoles={["staff"]}>
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route path="/staff/violations" element={<Navigate to="/staff/dashboard" replace />} />
            <Route path="/staff/dashboard" element={<StaffDashboard />} />
            <Route
              path="/staff/accounts"
              element={<StaffAccountManagement />}
            />
            <Route
              path="/staff/sessions"
              element={<StaffSessionManagement />}
            />
            <Route path="/staff/profile" element={<StaffProfile />} />
            <Route
              path="/staff/notifications"
              element={<NotificationManagement role="staff" />}
            />
            <Route
              path="/staff/notification-inbox"
              element={<CustomerNotifications contextRole="staff" />}
            />
            <Route path="/staff/live-grid" element={<LiveGridMonitor />} />
            <Route path="/staff/gate" element={<GateControl />} />
            <Route path="/staff/parking-lots" element={<LiveGridMonitor />} />
            <Route path="/staff/bookings" element={<BookingManagement />} />
            <Route path="/staff/subscriptions" element={<SubscriptionManagement />} />
            <Route path="/staff/tickets" element={<TicketPackages />} />
            <Route path="/staff/membership-services" element={<MembershipServices staff />} />
            <Route path="/staff/service-requests" element={<ServiceRequests />} />
          </Route>

          {/* ── Customer section ── */}
          <Route
            element={
              <ProtectedRoute allowedRoles={["customer"]}>
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route path="/profile" element={<CustomerProfile />} />
            <Route
              path="/customer/membership-transfers"
              element={<MembershipHub />}
            />
            <Route
              path="/customer/membership-transfer-marketplace"
              element={<RedirectLegacyMembershipMarketplace />}
            />
            <Route
              path="/customer/membership-transfer-marketplace/:transferId"
              element={<RedirectLegacyMembershipMarketplace />}
            />
            <Route path="/customer/violations" element={<ViolationIncidents role="customer" />} />
            <Route path="/customer/vehicles" element={<MyVehicles />} />
            <Route path="/customer/wallet" element={<WalletPage />} />
            <Route path="/customer/rewards" element={<LoyaltyRewards />} />
            <Route path="/customer/history" element={<ParkingHistory />} />
            <Route path="/customer/booking" element={<BookingPage />} />
            <Route
              path="/customer/notification-inbox"
              element={<CustomerNotifications />}
            />
            <Route
              path="/customer/notifications"
              element={<CustomerNotifications />}
            />
            <Route path="/wallet/*" element={<RedirectOldWalletRoutes />} />
          </Route>

          {/* ── 403 ── */}
          <Route path="/unauthorized" element={<UnauthorizedPage />} />
          </Routes>
        </BrowserRouter>
      </StaffCameraProvider>
    </SocketProvider>
  );
}
