import AnimatedNumber from '../../components/AnimatedNumber';
import { useState, useEffect, useRef, Fragment } from 'react';
import { Menu, Transition } from '@headlessui/react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search, X, Mail, Phone, Calendar, Users, User, Shield, UserX,
  ChevronDown, Edit3, Trash2,
  AlertTriangle, Check, Clock, UserPlus,
  RefreshCw, Layers, Eye
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useLanguage } from '../../i18n/hooks/useLanguage';
import { useSearchParams } from 'react-router-dom';
import { useSocket } from '../../hooks/useSocket';
import { useViolationBadge } from '../../hooks/useViolationBadge';
import AccountBookingReview from '../../components/Admin/AccountBookingReview';
import './accountManagement.css';
import '../Staff/components/managementActions.css';

// --- Constants ---------------------------------------------------------------
const ROLES = {
  customer: {
    label: 'Customer',
    gradient: 'from-[#ffd555] to-amber-500',
    bg: 'bg-[#ffd555]/15',
    border: 'border-[#ffd555]/40',
    text: 'text-[#ffd555]',
    glow: 'rgba(255,213,85,0.4)',
    dot: 'bg-[#ffd555]',
    permissions: ['View parking spots', 'Create reservations', 'Manage own bookings', 'Payment history'],
  },
  staff: {
    label: 'Staff',
    gradient: 'from-cyan-400 to-blue-500',
    bg: 'bg-cyan-500/15',
    border: 'border-cyan-400/40',
    text: 'text-cyan-300',
    glow: 'rgba(34,211,238,0.4)',
    dot: 'bg-cyan-400',
    permissions: ['All customer permissions', 'Manage parking lots', 'Handle support tickets', 'View reports'],
  },
  admin: {
    label: 'Admin',
    gradient: 'from-rose-400 to-red-500',
    bg: 'bg-rose-500/15',
    border: 'border-rose-400/40',
    text: 'text-rose-300',
    glow: 'rgba(244,63,94,0.4)',
    dot: 'bg-rose-400',
    permissions: ['Full system access', 'Manage all accounts', 'System configuration', 'View all analytics', 'Assign roles'],
  },
};

const PAGE_SIZE = 10;
const hasBookingRestriction = (user) => user.bookingRestriction?.blocked === true || Boolean(user.bookingCreationCooldown);

// --- Animated Counter ---------------------------------------------------------

// --- Role Badge --------------------------------------------------
function RoleBadge({ role }) {
  const { t } = useLanguage();
  const cfg = ROLES[role] || ROLES.customer;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${cfg.bg} ${cfg.border} ${cfg.text} select-none`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {t(`accountManagement.roles.${role}`, { defaultValue: cfg.label })}
    </span>
  );
}

// --- Status Badge -------------------------------------------------------------
function StatusBadge({ status }) {
  const { t } = useLanguage();
  if (status === true || status === 'active')
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />{t('accountManagement.status.active', { defaultValue: 'Active' })}
      </span>
    );
  if (status === 'pending')
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 border border-amber-400/30 text-amber-300">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />{t('accountManagement.status.pending', { defaultValue: 'Pending' })}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-red-500/15 border border-red-500/30 text-red-300">
      <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse" />{t('accountManagement.status.blocked', { defaultValue: 'Blocked' })}
    </span>
  );
}

// --- Skeleton Row -------------------------------------------------------------
function SkeletonRow() {
  return (
    <tr className="border-b border-white/5">
      {[40, 180, 140, 90, 80, 80, 90, 60].map((w, i) => (
        <td key={i} className="px-4 py-3">
          <div className="h-4 rounded-lg bg-white/5 animate-skeleton" style={{ width: w }} />
        </td>
      ))}
    </tr>
  );
}

// --- Overview Card ------------------------------------------------------------
function StatCard({ icon: Icon, label, value, sub, toneClass, subTone = 'text-emerald-300', loading, index }) {
  const dividerClass = [
    index > 0 ? 'border-t border-white/10' : '',
    index % 2 === 1 ? 'sm:border-l sm:border-white/10' : '',
    index > 1 ? 'sm:border-t sm:border-white/10' : 'sm:border-t-0',
    index > 0 ? 'xl:border-l xl:border-white/10' : '',
    'xl:border-t-0',
  ].join(' ');

  return (
    <div className={dividerClass}>
      <div className="account-metric group min-w-0 px-0 py-3 transition hover:bg-white/[0.018] sm:px-4">
        <div className="flex items-center gap-3">
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition group-hover:brightness-125 ${toneClass}`}>
            <Icon size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-wide text-blue-200/55 leading-none">{label}</p>
            {loading ? (
              <div className="mt-1.5 h-6 w-16 animate-pulse rounded bg-white/10" />
            ) : (
              <div className="mt-1.5 flex items-baseline gap-2">
                <p className="truncate font-mono text-2xl font-black leading-none text-white">
                  <AnimatedNumber value={value} />
                </p>
                <p className={`truncate text-[10px] font-bold ${subTone}`}>
                  {sub}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AccountManagement() {
  const { t, language } = useLanguage();
  const authHeader = { Authorization: `Bearer ${localStorage.getItem('accessToken')}` };

  // -- State --
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterRole, setFilterRole] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [reviewOnly, setReviewOnly] = useState(false);
  const [bookingReviews, setBookingReviews] = useState(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const reviewRequest = useRef(false);
  const [page, setPage] = useState(1);
  const [panelUser, setPanelUser] = useState(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState({});
  const [saveState, setSaveState] = useState('idle'); // idle | saving | success | error
  const [blockConfirm, setBlockConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [sortOrder, setSortOrder] = useState('newest');
  const [toast, setToast] = useState(null);
  const socket = useSocket();
  const [realtimeAlert, setRealtimeAlert] = useState(null);
  const { reviewCount: violationReviewCount, dismissReview: dismissViolationReview } = useViolationBadge('admin');

  const showToast = (msg, type = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 2500);
  };
  
  const [searchParams, setSearchParams] = useSearchParams();
  const userIdQuery = searchParams.get('userId');

  // ── Data ──
  const userRequest = useRef(0);
  const fetchUsers = async () => {
    const generation = ++userRequest.current;
    try {
      setLoading(true);
      // Booking review applies and expires automatic restrictions before returning.
      const resReviews = await apiFetch('/admin/users/booking-review', { cache: 'no-store', headers: authHeader }).catch(() => null);
      if (generation !== userRequest.current) return;
      const resUsers = await apiFetch('/admin/users', { cache: 'no-store', headers: authHeader });
      if (generation !== userRequest.current) return;
      if (resUsers.ok && resUsers.data?.success) {
        setUsers(resUsers.data.data);
        setPanelUser(previous => previous ? resUsers.data.data.find(user => user._id === previous._id) || null : null);
      }
      if (resReviews?.ok && Array.isArray(resReviews.data?.data)) {
        setBookingReviews(new Map(resReviews.data.data.map(row => [row.userId, row])));
        return Boolean(resUsers.ok && resUsers.data?.success);
      }
      return false;
    } catch (e) {
      console.error(e);
      if (generation === userRequest.current) return false;
    }
    finally { if (generation === userRequest.current) setLoading(false); }
  };

  useEffect(() => {
    if (!socket) return;
    const handleAbuseAlert = (alertData) => {
      setRealtimeAlert(alertData);
      fetchUsers();
    };
    socket.on('admin:abuseAlert', handleAbuseAlert);
    return () => {
      socket.off('admin:abuseAlert', handleAbuseAlert);
    };
  }, [socket]);

  const showBookingReviews = async () => {
    if (reviewRequest.current) return;
    if (reviewOnly) {
      setReviewOnly(false);
      setFilterRole('all');
      setPage(1);
      return;
    }

    reviewRequest.current = true;
    setReviewLoading(true);
    setFilterRole('customer');
    setFilterStatus('all');
    setSearchTerm('');
    setReviewOnly(true);
    setPage(1);
    try {
      if (await fetchUsers() === false) {
        showToast(t('accountManagementExtra.bookingReviewUnavailable', { defaultValue: 'Booking review is unavailable.' }), 'error');
      }
    } finally {
      reviewRequest.current = false;
      setReviewLoading(false);
    }
  };

  const aiUserLoader = useRef(null);
  useEffect(() => { aiUserLoader.current = fetchUsers; });
  useEffect(() => {
    const timerId = window.setTimeout(() => {
      aiUserLoader.current?.();
    }, 0);

    const onChange = ({ detail }) => { if (['CHANGE_USER_ROLE', 'UPDATE_USER_STATUS', 'UPDATE_USER_PROFILE'].includes(detail?.type)) aiUserLoader.current?.(); };
    window.addEventListener('valo:admin-data-changed', onChange);
    return () => { window.clearTimeout(timerId); userRequest.current += 1; window.removeEventListener('valo:admin-data-changed', onChange); };
  }, []);

  useEffect(() => {
    if (loading || !userIdQuery) return;
    const timer = setTimeout(() => {
      const target = /^[a-f\d]{24}$/i.test(userIdQuery) && users.find(user => user._id.toLowerCase() === userIdQuery.toLowerCase());
      if (target) {
        setPanelUser(target); setIsEditing(false); setBlockConfirm(false); setDeleteConfirm(false); setSaveState('idle');
      } else {
        setPanelUser(null);
        setToast({ msg: 'Account not found or unavailable.', type: 'error' });
      }
      const params = new URLSearchParams(searchParams); params.delete('userId');
      setSearchParams(params, { replace: true });
    }, 0);
    return () => clearTimeout(timer);
  }, [users, loading, userIdQuery, searchParams, setSearchParams]);

  const handleBlockToggle = async (userId, currentStatus) => {
    try {
      const newStatus = !currentStatus;
      const res = await apiFetch(`/admin/users/${userId}/status`, {
        method: 'PUT', headers: authHeader, body: JSON.stringify({ status: newStatus })
      });
      if (res.ok && res.data?.success) {
        setUsers(prev => prev.map(u => u._id === userId ? { ...u, status: newStatus } : u));
        if (panelUser?._id === userId) setPanelUser(p => ({ ...p, status: newStatus }));
        showToast(newStatus ? 'Account unblocked successfully' : 'Account blocked successfully', 'success');
      } else {
        showToast('Failed to update account status', 'error');
      }
    } catch (e) {
      console.error(e);
      showToast('An error occurred', 'error');
    }
  };

  const openPanel = (u) => { setPanelUser(u); setIsEditing(false); setBlockConfirm(false); setDeleteConfirm(false); setSaveState('idle'); };
  const closePanel = () => { setPanelUser(null); setIsEditing(false); setBlockConfirm(false); setDeleteConfirm(false); };

  const handleDeleteUser = async (userId) => {
    try {
      const res = await apiFetch(`/admin/users/${userId}`, {
        method: 'DELETE', headers: authHeader
      });
      if (res.ok && res.data?.success) {
        setUsers(prev => prev.filter(u => u._id !== userId));
        if (panelUser?._id === userId) closePanel();
        showToast('User deleted successfully', 'success');
      } else {
        showToast(res.data?.message || 'Failed to delete user', 'error');
      }
    } catch (e) {
      console.error(e);
      showToast('An error occurred', 'error');
    }
  };

  const startEdit = (u) => {
    // Prevent React SyntheticEvent from overwriting the user object
    const isEvent = u && u.nativeEvent;
    const passedUser = (u && !isEvent) ? u : null;
    const userToEdit = passedUser || panelUser;
    
    console.log("Current userToEdit data:", userToEdit);
    
    if (passedUser) setPanelUser(passedUser);
    
    // Combine names or fallback to username
    let fName = userToEdit?.profile?.firstName || '';
    let lName = userToEdit?.profile?.lastName || '';
    let fullName = `${fName} ${lName}`.trim();
    
    if (!fullName) {
      fullName = userToEdit?.username || '';
    }

    setEditForm({
      fullName: fullName,
      phone: userToEdit?.profile?.phone || '',
      role: userToEdit?.role || 'customer',
    });
    setIsEditing(true); setSaveState('idle');
  };

  const handleSave = async () => {
    const fn = editForm.fullName?.trim() || '';

    if (!fn) {
      showToast(t('accountManagementExtra.validationFullNameRequired', { defaultValue: 'Full Name is required' }), 'error');
      return;
    }
    
    if (fn.length > 50) {
      showToast(t('accountManagementExtra.validationNameLength', { defaultValue: 'Name cannot exceed 50 characters' }), 'error');
      return;
    }
    
    const nameRegex = /^[\p{L}\s]+$/u;
    if (!nameRegex.test(fn)) {
      showToast(t('accountManagementExtra.validationNameChars', { defaultValue: 'Name cannot contain numbers or special characters' }), 'error');
      return;
    }

    if (editForm.phone) {
      const cleanPhone = editForm.phone.replace(/[\s-]/g, '');
      if (!/^(03|05|07|08|09)\d{8}$/.test(cleanPhone)) {
        showToast(t('accountManagementExtra.validationPhone', { defaultValue: 'Please enter a valid Vietnamese phone number' }), 'error');
        return;
      }
    }

    if (!editForm.role) {
      showToast(t('accountManagementExtra.validationRole', { defaultValue: 'User Role is required' }), 'error');
      return;
    }

    if (editForm.role === 'admin' && panelUser.role !== 'admin') {
      showToast(t('accountManagementExtra.adminPromotionDisabled', { defaultValue: 'Promoting accounts to admin is disabled.' }), 'error');
      return;
    }

    setSaveState('saving');
    try {
      // Split the single full name into first and last right before API call
      const parts = fn.split(' ');
      const fName = parts[0];
      const lName = parts.slice(1).join(' ') || '';

      const payload = {
        role: editForm.role,
        phone: editForm.phone,
        firstName: fName,
        lastName: lName
      };
      
      const res = await apiFetch(`/admin/users/${panelUser._id}`, {
        method: 'PUT',
        headers: { ...authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok && res.data?.success) {
        const upd = res.data.data;
        setUsers(prev => prev.map(u => u._id === upd._id ? upd : u));
        setPanelUser(upd); setIsEditing(false); setSaveState('success');
        showToast('Account updated successfully', 'success');
        setTimeout(() => setSaveState('idle'), 2000);
        
        // Global state sync in case admin edited themselves
        const raw = sessionStorage.getItem('valo_user');
        if (raw) {
          const currentUser = JSON.parse(raw);
          if (currentUser._id === upd._id || currentUser.id === upd._id) {
            sessionStorage.setItem('valo_user', JSON.stringify({ ...currentUser, ...upd, name: `${upd.profile?.firstName || ''} ${upd.profile?.lastName || ''}`.trim() || upd.username }));
            window.dispatchEvent(new Event('valo_auth_change'));
          }
        }
      } else {
        setSaveState('error');
        showToast('Failed to update account', 'error');
        setTimeout(() => setSaveState('idle'), 2500);
      }
    } catch {
      setSaveState('error');
      showToast('An error occurred', 'error');
      setTimeout(() => setSaveState('idle'), 2500);
    }
  };

  // -- Derived Data --
  const totalAccounts = users.length;
  const newThisMonth = users.filter(u => {
    const d = new Date(u.createdAt); const now = new Date();
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  }).length;
  const blockedCount = users.filter(u => !u.status || hasBookingRestriction(u)).length;
  const pendingCount = users.filter(u => u.emailVerified === false).length;

  let filtered = users.filter(u => {
    const term = searchTerm.toLowerCase();
    const name = `${u.profile?.firstName || ''} ${u.profile?.lastName || ''}`.toLowerCase();
    const matchSearch = !term || name.includes(term) || (u.email || '').toLowerCase().includes(term) || (u.profile?.phone || '').includes(term);
    const matchRole = filterRole === 'all' || u.role === filterRole;
    const restricted = hasBookingRestriction(u);
    const matchStatus = filterStatus === 'all' || (filterStatus === 'active' && u.status === true && !restricted) || (filterStatus === 'blocked' && (!u.status || restricted));
    return matchSearch && matchRole && matchStatus && (!reviewOnly || bookingReviews?.has(u._id) || restricted);
  });

  filtered.sort((a, b) => {
    if (reviewOnly) {
      const restrictionOrder = Number(hasBookingRestriction(b)) - Number(hasBookingRestriction(a));
      if (restrictionOrder) return restrictionOrder;
    }
    const diff = new Date(b.createdAt) - new Date(a.createdAt);
    return sortOrder === 'newest' ? diff : -diff;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageUsers = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const formatDate = (d) => !d ? 'N/A' : new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const restrictionDateTime = new Intl.DateTimeFormat(language === 'vi' ? 'vi-VN' : 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
  });
  const displayName = (u) => `${u?.profile?.firstName || ''} ${u?.profile?.lastName || ''}`.trim() || u?.username || u?.email || '-';
  const initials = (u) => displayName(u).charAt(0).toUpperCase();
  const avatarGrad = (u) => (ROLES[u?.role] || ROLES.customer).gradient;

  return (
    <div className="admin-account-management flex h-full min-h-0 bg-[#080808] text-white relative overflow-hidden">
      <style>{`
        @keyframes skeletonShimmer {
          0% { background-position: -400px 0; }
          100% { background-position: 400px 0; }
        }
        .animate-skeleton {
          background: linear-gradient(90deg, rgba(255,255,255,0.04) 25%, rgba(255,255,255,0.08) 50%, rgba(255,255,255,0.04) 75%);
          background-size: 800px 100%;
          animation: skeletonShimmer 1.6s infinite linear;
        }
        @keyframes tooltipIn {
          from { opacity: 0; transform: translateX(-50%) translateY(4px) scale(0.95); }
          to   { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
        }
        .animate-tooltip-in { animation: tooltipIn 0.18s ease forwards; }
        @keyframes panelIn {
          from { transform: translateX(100%); opacity: 0; }
          to   { transform: translateX(0);    opacity: 1; }
        }
        .panel-slide-in { animation: panelIn 0.3s cubic-bezier(0.16,1,0.3,1) forwards; }
        @keyframes bulkIn {
          from { transform: translateX(-50%) translateY(20px); opacity: 0; }
          to   { transform: translateX(-50%) translateY(0);    opacity: 1; }
        }
        .bulk-slide-in { animation: bulkIn 0.25s cubic-bezier(0.16,1,0.3,1) forwards; }
        @keyframes fadeIn { from { opacity:0; } to { opacity:1; } }
        .fade-in { animation: fadeIn 0.2s ease forwards; }
        ::-webkit-scrollbar { width: 5px; height: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.12); border-radius: 8px; }
        ::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.22); }
        .row-hover { transition: background 0.18s, transform 0.18s, box-shadow 0.18s; }
        .row-hover:hover { background: rgba(255,255,255,0.035); transform: translateY(-1px); box-shadow: 0 4px 20px rgba(0,0,0,0.4); }
        .btn-glow-gold:hover { box-shadow: 0 0 20px rgba(255,213,85,0.45); }
        .btn-glow-red:hover  { box-shadow: 0 0 20px rgba(239,68,68,0.4); }
        .btn-glow-green:hover{ box-shadow: 0 0 20px rgba(16,185,129,0.4); }
        .header-sweep {
          background: linear-gradient(135deg, #0d0d0d 0%, #111 40%, #161410 70%, #0d0d0d 100%);
          position: relative; overflow: hidden;
        }
        .header-sweep::before {
          content: '';
          position: absolute; inset: 0;
          background: linear-gradient(105deg, transparent 30%, rgba(255,213,85,0.04) 50%, transparent 70%);
          animation: sweepAnim 4s ease-in-out infinite;
        }
        @keyframes sweepAnim {
          0%   { transform: translateX(-100%); }
          100% { transform: translateX(200%); }
        }
      `}</style>

      {/* Main panel */}
      <div className="pointer-events-none absolute inset-0 opacity-[0.035] [background-image:linear-gradient(rgba(255,255,255,.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.6)_1px,transparent_1px)] [background-size:46px_46px]" />
      <div className={`account-main flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden transition-all duration-300`}>

        {/* -- Header -- */}
        <div className="account-header bg-[#080808] px-8 pt-7 pb-6 border-b border-white/[0.06] flex-shrink-0">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">{t('accountManagement.title', { defaultValue: 'Account Management' })}</h1>
                <div className="inline-flex shrink-0 items-center gap-2 rounded-full border border-yellow-500/20 bg-yellow-500/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-yellow-300">
                  <Users size={12} /> {t('accountManagementExtra.badge', { defaultValue: 'User Management' })}
                </div>
              </div>
              <p className="text-gray-400 text-sm mt-1">{t('accountManagement.subtitle')}</p>
            </div>
            <button onClick={fetchUsers} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/5 border border-white/10 text-white/60 hover:text-white hover:bg-white/8 transition-all text-sm">
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> {t('accountManagementExtra.refresh', { defaultValue: 'Refresh' })}
            </button>
          </div>

          {/* -- Stat Cards -- */}
          <div className="account-metrics mt-6 border-y border-white/10 bg-[#080808]">
            <div className="grid grid-cols-2 lg:grid-cols-4">
              <StatCard index={0} icon={Users} label={t('accountManagement.stats.totalAccounts')} value={totalAccounts} sub={t('accountManagement.stats.managedUsers')} toneClass="bg-blue-500/10 text-blue-300" loading={loading} />
              <StatCard index={1} icon={UserPlus} label={t('accountManagement.stats.newThisMonth')} value={newThisMonth} sub={t('accountManagement.stats.recentlyJoined')} toneClass="bg-purple-500/10 text-purple-300" loading={loading} />
              <StatCard index={2} icon={UserX} label={t('accountBookingRestriction.blockedOrRestricted')} value={blockedCount} sub={blockedCount > 0 ? t('accountManagement.stats.requiresReview') : t('accountManagement.stats.allUsersActive')} toneClass="bg-red-500/10 text-red-300" subTone={blockedCount > 0 ? "text-red-400" : "text-emerald-300"} loading={loading} />
              <StatCard index={3} icon={Clock} label={t('accountManagement.stats.pendingVerify')} value={pendingCount} sub={pendingCount > 0 ? t('accountManagement.stats.awaitingAction') : t('accountManagement.stats.fullyVerified')} toneClass="bg-yellow-500/10 text-yellow-300" subTone={pendingCount > 0 ? "text-amber-400" : "text-emerald-300"} loading={loading} />
            </div>
          </div>

          {/* -- Realtime Abuse Alert Banner -- */}
          <AnimatePresence>
            {realtimeAlert && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="mt-4 p-4 rounded-xl bg-gradient-to-r from-rose-950/90 via-red-900/70 to-rose-950/90 border border-rose-500/70 shadow-[0_0_25px_rgba(244,63,94,0.35)] flex items-center justify-between text-white"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-10 h-10 rounded-full bg-rose-500/20 border border-rose-500/50 flex items-center justify-center shrink-0">
                    <AlertTriangle className="text-rose-400 animate-pulse" size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-rose-500 text-black">
                        INSTANT VIOLATION WARNING
                      </span>
                      <span className="text-xs text-rose-300 font-mono">
                        {realtimeAlert.timestamp ? new Date(realtimeAlert.timestamp).toLocaleTimeString() : ''}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-rose-100 mt-1">
                      {realtimeAlert.reason}
                    </p>
                    <p className="text-xs text-white/60 mt-0.5">
                      Target: <strong className="text-white">{realtimeAlert.userName}</strong>
                      {realtimeAlert.licensePlate ? ` • Plate: ${realtimeAlert.licensePlate}` : ''}
                      {realtimeAlert.slotCode ? ` • Slot: ${realtimeAlert.slotCode}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setRealtimeAlert(null)}
                  className="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-colors shrink-0"
                >
                  <X size={16} />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* -- Controls Bar -- */}
        <div className="account-toolbar flex flex-wrap items-center gap-4 px-8 py-4 flex-shrink-0 bg-[#080808]">
          <button type="button" disabled={reviewLoading} aria-pressed={reviewOnly}
            onClick={() => {
              dismissViolationReview();
              showBookingReviews();
            }}
            className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors disabled:cursor-wait disabled:opacity-60 ${reviewOnly ? 'border-amber-400/50 bg-amber-400/10 text-amber-300' : 'border-white/10 bg-[#111] text-white/70 hover:border-white/20 hover:text-white'}`}>
            <AlertTriangle size={14} className={violationReviewCount > 0 ? "text-rose-400 animate-pulse" : ""} />
            <span>
              {reviewLoading
                ? t('accountManagementExtra.loadingBookingReview', { defaultValue: 'Loading review…' })
                : reviewOnly
                  ? t('accountManagementExtra.showAllAccounts', { defaultValue: 'Show all accounts' })
                  : t('accountManagementExtra.bookingReview', { defaultValue: 'Booking review' })}
            </span>
            {violationReviewCount > 0 && (
              <span className="ml-1 inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-black bg-rose-500 text-white shadow-[0_0_10px_rgba(244,63,94,0.7)] animate-pulse">
                {violationReviewCount > 9 ? '9+' : violationReviewCount}
              </span>
            )}
          </button>
          <div className="account-search relative flex-1 min-w-0">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40 pointer-events-none" />
            <input
              value={searchTerm} onChange={e => { setSearchTerm(e.target.value); setPage(1); }}
              placeholder={t('accountManagement.searchPlaceholder')}
              className="w-full bg-[#111] border border-white/[0.08] rounded-full py-2.5 pl-10 pr-4 text-sm text-white placeholder-white/30 focus:outline-none focus:border-[#ffd555]/50 focus:ring-1 focus:ring-[#ffd555]/30 transition-all shadow-inner"
            />
          </div>

          <div className="account-filters flex items-center gap-3">
            {/* Role Filter */}
            <Menu as="div" className="relative inline-block text-left z-30">
              <Menu.Button className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#111] border border-white/[0.08] text-sm text-white/70 hover:border-white/20 hover:text-white hover:bg-white/[0.02] transition-all shadow-sm">
                <Layers size={14} className="text-white/40" />
                <span className="font-medium">{filterRole === 'all' ? t('accountManagement.filters.allRoles') : t(`accountManagement.roles.${filterRole}`, { defaultValue: ROLES[filterRole]?.label })}</span>
                <ChevronDown size={14} className="text-white/40" />
              </Menu.Button>
              <Transition as={Fragment} enter="transition ease-out duration-200" enterFrom="opacity-0 translate-y-1" enterTo="opacity-100 translate-y-0" leave="transition ease-in duration-150" leaveFrom="opacity-100 translate-y-0" leaveTo="opacity-0 translate-y-1">
                <Menu.Items portal modal={false} anchor={{ to: 'bottom start', gap: 8, padding: 8 }} className="admin-filter-menu w-40 origin-top-left rounded-xl bg-[#111] border border-white/10 shadow-2xl backdrop-blur-xl focus:outline-none overflow-hidden">
                  <div className="p-1.5">
                    {['all', 'customer', 'staff', 'admin'].map(r => (
                      <Menu.Item key={r}>
                        {({ active }) => (
                          <button onClick={() => { setFilterRole(r); setPage(1); }}
                            className={`${active ? 'bg-white/10 text-white' : 'text-white/70'} group flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors`}>
                            {filterRole === r ? <Check size={14} className="text-[#ffd555]" /> : <div className="w-3.5" />}
                            {r === 'all' ? t('accountManagement.filters.allRoles') : t(`accountManagement.roles.${r}`, { defaultValue: ROLES[r]?.label })}
                          </button>
                        )}
                      </Menu.Item>
                    ))}
                  </div>
                </Menu.Items>
              </Transition>
            </Menu>

            {/* Status Filter */}
            <Menu as="div" className="relative inline-block text-left z-30">
              <Menu.Button className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#111] border border-white/[0.08] text-sm text-white/70 hover:border-white/20 hover:text-white hover:bg-white/[0.02] transition-all shadow-sm">
                <Eye size={14} className="text-white/40" />
                <span className="font-medium">{filterStatus === 'all' ? t('accountManagement.status.all') : t(`accountManagement.status.${filterStatus}`)}</span>
                <ChevronDown size={14} className="text-white/40" />
              </Menu.Button>
              <Transition as={Fragment} enter="transition ease-out duration-200" enterFrom="opacity-0 translate-y-1" enterTo="opacity-100 translate-y-0" leave="transition ease-in duration-150" leaveFrom="opacity-100 translate-y-0" leaveTo="opacity-0 translate-y-1">
                <Menu.Items portal modal={false} anchor={{ to: 'bottom start', gap: 8, padding: 8 }} className="admin-filter-menu w-40 origin-top-left rounded-xl bg-[#111] border border-white/10 shadow-2xl backdrop-blur-xl focus:outline-none overflow-hidden">
                  <div className="p-1.5">
                    {['all', 'active', 'blocked'].map((v) => (
                      <Menu.Item key={v}>
                        {({ active }) => (
                          <button onClick={() => { setFilterStatus(v); setPage(1); }}
                            className={`${active ? 'bg-white/10 text-white' : 'text-white/70'} group flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors`}>
                            {filterStatus === v ? <Check size={14} className="text-[#ffd555]" /> : <div className="w-3.5" />}
                            {t(`accountManagement.status.${v}`)}
                          </button>
                        )}
                      </Menu.Item>
                    ))}
                  </div>
                </Menu.Items>
              </Transition>
            </Menu>

            {/* Sort Filter */}
            <Menu as="div" className="relative inline-block text-left z-30">
              <Menu.Button className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#111] border border-white/[0.08] text-sm text-white/70 hover:border-white/20 hover:text-white hover:bg-white/[0.02] transition-all shadow-sm">
                <Clock size={14} className="text-white/40" />
                <span className="font-medium"> {t(`accountManagement.sort.${sortOrder}`)}</span>
                <ChevronDown size={14} className="text-white/40" />
              </Menu.Button>
              <Transition as={Fragment} enter="transition ease-out duration-200" enterFrom="opacity-0 translate-y-1" enterTo="opacity-100 translate-y-0" leave="transition ease-in duration-150" leaveFrom="opacity-100 translate-y-0" leaveTo="opacity-0 translate-y-1">
                <Menu.Items portal modal={false} anchor={{ to: 'bottom start', gap: 8, padding: 8 }} className="admin-filter-menu w-40 origin-top-left rounded-xl bg-[#111] border border-white/10 shadow-2xl backdrop-blur-xl focus:outline-none overflow-hidden">
                  <div className="p-1.5">
                    {[['newest','newestFirst'],['oldest','oldestFirst']].map(([v,key]) => (
                      <Menu.Item key={v}>
                        {({ active }) => (
                          <button onClick={() => { setSortOrder(v); setPage(1); }}
                            className={`${active ? 'bg-white/10 text-white' : 'text-white/70'} group flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors`}>
                            {sortOrder === v ? <Check size={14} className="text-[#ffd555]" /> : <div className="w-3.5" />}
                            {t(`accountManagement.sort.${key}`)}
                          </button>
                        )}
                      </Menu.Item>
                    ))}
                  </div>
                </Menu.Items>
              </Transition>
            </Menu>
          </div>

        </div>

        {/* -- Table -- */}
        <div className="account-table-scroll flex-1 overflow-auto min-h-0" tabIndex={0} role="region" aria-label={t('accountManagementExtra.accountList', { defaultValue: 'Account list' })}>
          <table className="admin-responsive-table w-full min-w-[1040px] border-collapse">
            <thead className="sticky top-0 z-20">
              <tr className="bg-[#171717] border-b border-white/10">
                <th className="w-6"></th>
                {['account','email','phone','role','status','joinedDate'].map(key => (
                  <th key={key} className="px-4 py-2.5 text-left">
                    <span className="text-[11px] font-bold uppercase tracking-widest text-[#ffd555]/70">{t(`accountManagement.columns.${key}`)}</span>
                  </th>
                ))}
                <th className="management-actions-heading px-4 py-2.5 text-center text-[11px] font-bold uppercase tracking-widest text-[#ffd555]/70">{t('accountManagement.columns.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {loading && Array.from({ length: 6 }).map((_, i) => <SkeletonRow key={i} />)}
              {!loading && pageUsers.length === 0 && (
                <tr><td colSpan="8" className="py-20 text-center">
                  <div className="flex flex-col items-center gap-3 text-white/30">
                    <UserX size={36} />
                    <span className="text-sm" role="status">
                      {reviewOnly && !searchTerm.trim() && filterRole === 'customer' && filterStatus === 'all'
                        ? t('accountManagementExtra.noBookingReviews', { defaultValue: 'No customer accounts have a cancellation history or booking restriction.' })
                        : t('accountManagement.empty')}
                    </span>
                  </div>
                </td></tr>
              )}
              {!loading && pageUsers.map(u => {
                const isActive = panelUser?._id === u._id;
                const review = bookingReviews?.get(u._id);
                const restriction = u.bookingRestriction;
                const cooldown = u.bookingCreationCooldown;
                const isBlocked = hasBookingRestriction(u);
                const isAutomatic = restriction?.blocked && Boolean(restriction.changedAt) && !restriction.changedBy;
                const isFlagged = review?.flagged === true;
                const hasPastFlag = !isFlagged && Boolean(review?.lastFlaggedAt);

                return (
                  <tr key={u._id} className={`account-row group border-b border-white/10 cursor-pointer hover:bg-[#171717] hover:-translate-y-[1px] hover:shadow-lg transition-all duration-200 ease-out ${isBlocked ? 'border-l-4 border-l-rose-500 bg-rose-950/20 hover:bg-rose-900/30' : isFlagged ? 'border-l-4 border-l-amber-500 bg-amber-950/15' : isActive ? 'bg-[#ffd555]/[0.04]' : 'even:bg-white/[0.01]'}`}
                    onClick={() => openPanel(u)}>
                    <td className="w-4"></td>
                    <td data-label={t('accountManagement.columns.account')} className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="relative flex-shrink-0">
                          {u.profile?.avatar
                            ? <img src={u.profile.avatar} alt="" className="w-9 h-9 rounded-full object-cover ring-2 ring-white/10" />
                            : <div className={`w-9 h-9 rounded-full bg-gradient-to-br ${avatarGrad(u)} flex items-center justify-center text-white text-sm font-bold shadow-lg`}>{initials(u)}</div>
                          }
                          <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#080808] ${isBlocked ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)] animate-pulse' : u.status ? 'bg-emerald-400' : 'bg-gray-600'}`} />
                        </div>
                        <div className="min-w-0">
                          <p className={`text-[13px] font-semibold truncate ${isBlocked ? 'text-rose-200 font-bold' : 'text-white'}`}>{displayName(u)}</p>
                          <p className="text-[11px] text-white/40 truncate">{u.username || '-'}</p>
                        </div>
                      </div>
                    </td>
                    <td data-label={t('accountManagement.columns.email')} className="px-4 py-3 text-[13px] text-white/55 max-w-[180px] truncate">{u.email}</td>
                    <td data-label={t('accountManagement.columns.phone')} className="px-4 py-3 text-[13px] text-white/55">{u.profile?.phone || '-'}</td>
                    <td data-label={t('accountManagement.columns.role')} className="px-4 py-3"><RoleBadge role={u.role} /></td>
                    <td data-label={t('accountManagement.columns.status')} className="px-4 py-3">
                      {isBlocked ? (
                        <div className="flex flex-col gap-1 items-start max-w-full min-w-0 overflow-hidden">
                          {restriction?.blocked && <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/20 border border-rose-500/60 text-rose-300 shadow-[0_0_12px_rgba(244,63,94,0.35)] shrink-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                            {isAutomatic ? t('accountBookingRestriction.automatic') : t('accountBookingRestriction.restricted')}
                          </span>}
                          {restriction?.blocked && restriction.changedAt && (
                            <span className="text-[11px] text-rose-200">
                              {t('accountBookingRestriction.appliedAt', { date: restrictionDateTime.format(new Date(restriction.changedAt)) })}
                            </span>
                          )}
                          {restriction?.blocked && restriction.bannedUntil && (
                            <span className="text-[11px] text-amber-300/90">
                              {t('accountBookingRestriction.endsAt', { date: restrictionDateTime.format(new Date(restriction.bannedUntil)) })}
                            </span>
                          )}
                          {restriction?.blocked && restriction.reason && (
                            <p className="max-w-sm break-words text-[11px] font-semibold text-rose-300">
                              {t('accountBookingRestriction.reason', { reason: restriction.reason })}
                            </p>
                          )}
                          {cooldown && (
                            <>
                              <span className="inline-flex rounded-full border border-amber-500/60 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
                                {t('accountBookingRestriction.cooldown')}
                              </span>
                              <p className="text-[11px] text-amber-200">{t('accountBookingRestriction.cooldownReason')}</p>
                              {cooldown.startedAt && (
                                <span className="text-[11px] text-amber-200">
                                  {t('accountBookingRestriction.appliedAt', { date: restrictionDateTime.format(new Date(cooldown.startedAt)) })}
                                </span>
                              )}
                              <span className="text-[11px] text-amber-300">
                                {t('accountBookingRestriction.endsAt', { date: restrictionDateTime.format(new Date(cooldown.endsAt)) })}
                              </span>
                            </>
                          )}
                          {(review?.totalCancelledBookings > 0 || review?.totalCancelledOrders > 0) && (
                            <span className="text-[11px] text-white/50 truncate block max-w-full">
                              {review.totalCancelledBookings || review.totalCancelledOrders} lifetime cancellations
                            </span>
                          )}
                        </div>
                      ) : isFlagged ? (
                        <div className="flex flex-col gap-1 items-start max-w-full min-w-0 overflow-hidden">
                          <StatusBadge status={u.status} />
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 border border-amber-500/60 text-amber-300 shadow-[0_0_10px_rgba(245,158,11,0.25)] shrink-0">
                            <AlertTriangle size={11} className="shrink-0 text-amber-400" />
                            {t('accountManagementExtra.reviewSuggested', { defaultValue: 'VIOLATION WARNING' })}
                          </span>
                          {review?.totalCancelledOrders > 0 && (
                            <span className="text-[11px] text-amber-400 font-medium truncate block max-w-full">
                              {review.totalCancelledOrders} abnormal cancellations
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1 items-start max-w-full min-w-0 overflow-hidden">
                          <StatusBadge status={u.status} />
                          {hasPastFlag && (
                            <span className="text-[11px] text-amber-400/90 font-medium flex items-center gap-1 truncate block max-w-full">
                              <AlertTriangle size={11} className="shrink-0 text-amber-400" />
                              {t('accountManagementExtra.pastReviewFlag', { defaultValue: 'Past warning' })}
                            </span>
                          )}
                          {reviewOnly && review?.totalCancelledOrders > 0 && (
                            <span className="text-[11px] text-white/50 truncate block max-w-full">
                              {review.totalCancelledOrders} lifetime cancellations
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td data-label={t('accountManagement.columns.joinedDate')} className="px-4 py-3 text-[12px] text-white/40 whitespace-nowrap">{formatDate(u.createdAt)}</td>
                    <td data-label={t('accountManagement.columns.actions')} className="management-actions-cell px-4 py-4" onClick={e => e.stopPropagation()}>
                      <div className="flex items-center justify-center">
                        <button onClick={(e) => { e.stopPropagation(); startEdit(u); }}
                          title={t('accountManagement.actions.editAccount')} className="w-8 h-8 hover:text-[#ffd555] text-[#ffd555]/70 flex items-center justify-center transition-colors duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffd555]/60">
                          <Edit3 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* -- Pagination -- */}
        <div className="account-pagination flex items-center justify-between px-8 py-4 border-t border-white/[0.05] bg-[#080808] flex-shrink-0">
          <span className="text-xs text-white/30">{t('accountManagementExtra.pageOf', { defaultValue: 'Page {{page}} of {{totalPages}} · {{results}} results', page, totalPages, results: filtered.length })}</span>
          <div className="flex items-center gap-1">
            <button disabled={page === 1} onClick={() => setPage(p => p - 1)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-white/40 hover:text-white hover:bg-white/6 disabled:opacity-25 disabled:cursor-not-allowed transition-all">&larr; {t('accountManagementExtra.previous', { defaultValue: 'Prev' })}</button>
            {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
              const p = i + 1;
              return (
                <button key={p} onClick={() => setPage(p)}
                  className={`w-8 h-8 rounded-lg text-xs font-semibold transition-all ${p === page ? 'bg-[#ffd555] text-black shadow-[0_0_12px_rgba(255,213,85,0.4)]' : 'text-white/40 hover:text-white hover:bg-white/6'}`}>
                  {p}
                </button>
              );
            })}
            <button disabled={page === totalPages} onClick={() => setPage(p => p + 1)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-white/40 hover:text-white hover:bg-white/6 disabled:opacity-25 disabled:cursor-not-allowed transition-all">{t('accountManagementExtra.next', { defaultValue: 'Next' })} &rarr;</button>
          </div>
        </div>
      </div>


      {/* ════════════════════ RIGHT: DETAIL PANEL ════════════════════ */}
      <AnimatePresence>
        {panelUser && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closePanel}
              className="account-detail-backdrop fixed inset-0 z-40 touch-none bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="fixed inset-y-0 right-0 z-50 w-[440px] max-w-full flex flex-col bg-[#111111] border-l border-[#ffd555]/[0.18] shadow-2xl"
            >
              {/* Panel Header */}
              <div className="flex items-center justify-between px-6 py-5 border-b border-white/[0.05] flex-shrink-0">
                <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                  {isEditing ? t('accountManagementExtra.editUser', { defaultValue: 'Edit User' }) : t('accountManagementExtra.userDetail', { defaultValue: 'User Detail' })}
                </h3>
                <button onClick={closePanel} className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 text-white/50 hover:text-white flex items-center justify-center transition-all">
                  <X size={15} />
                </button>
              </div>

              {/* Panel Body */}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <div className="p-5 space-y-5">
                  {/* Avatar & Header Info */}
                  <div className="flex flex-col items-center text-center">
                    <div className="relative mb-3 group cursor-pointer">
                      <div className={`absolute inset-0 rounded-full bg-gradient-to-br ${avatarGrad(panelUser)} opacity-20 blur-xl scale-125 group-hover:opacity-40 transition-opacity duration-300`} />
                      {panelUser.profile?.avatar
                        ? <img src={panelUser.profile.avatar} alt="" className="relative w-20 h-20 rounded-full object-cover ring-4 ring-[#1B2027] shadow-xl" />
                        : <div className={`relative w-20 h-20 rounded-full bg-gradient-to-br ${avatarGrad(panelUser)} flex items-center justify-center text-white text-3xl font-bold shadow-xl ring-4 ring-[#1B2027]`}>{initials(panelUser)}</div>
                      }
                      <span className={`absolute bottom-1 right-1 w-4 h-4 rounded-full border-[3px] border-[#1B2027] ${panelUser.status ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.5)]' : 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.5)]'}`} />
                    </div>
                    <h2 className="text-xl font-bold text-white mb-0.5">{displayName(panelUser)}</h2>
                    <p className="text-sm text-white/40 mb-3">@{panelUser.username || (panelUser.email || '').split('@')[0]}</p>
                    <div className="flex items-center gap-2">
                      <RoleBadge role={panelUser.role} />
                      <StatusBadge status={panelUser.status} />
                    </div>
                  </div>

                  {!isEditing ? (
                    <div className="space-y-4">
                      {panelUser.role === 'customer' && (
                        <AccountBookingReview
                          key={panelUser._id}
                          userId={panelUser._id}
                          bookingCreationCooldown={panelUser.bookingCreationCooldown}
                          onCooldownCleared={() => {
                            const userId = panelUser._id;
                            setUsers(current => current.map(user => user._id === userId ? { ...user, bookingCreationCooldown: null } : user));
                            setPanelUser(current => current?._id === userId ? { ...current, bookingCreationCooldown: null } : current);
                            fetchUsers();
                          }}
                          onRestriction={bookingRestriction => {
                            const userId = panelUser._id;
                            setUsers(current => current.map(user => user._id === userId ? { ...user, bookingRestriction } : user));
                            setPanelUser(current => current?._id === userId ? { ...current, bookingRestriction } : current);
                          }}
                        />
                      )}
                      <div className="bg-[#171717] rounded-2xl p-4 border border-white/10 space-y-3">
                        <h4 className="text-xs font-bold uppercase tracking-widest text-[#ffd555]/80 mb-1">{t('accountManagementExtra.basicInfo', { defaultValue: 'Basic Info' })}</h4>
                        {[
                          { icon: Mail, label: t('accountManagementExtra.emailAddress', { defaultValue: 'Email Address' }), val: panelUser.email },
                          { icon: Phone, label: t('accountManagementExtra.phoneNumber', { defaultValue: 'Phone Number' }), val: panelUser.profile?.phone || t('accountManagementExtra.notProvided', { defaultValue: 'Not provided' }) },
                          { icon: Calendar, label: t('accountManagementExtra.joinDate', { defaultValue: 'Join Date' }), val: formatDate(panelUser.createdAt) },
                        ].map(({ icon: Ic, label, val }) => (
                          <div key={label} className="flex items-center gap-3 group">
                            <div className="w-8 h-8 rounded-lg bg-white/[0.03] flex items-center justify-center text-white/40 group-hover:bg-[#ffd555]/10 group-hover:text-[#ffd555] transition-colors">
                              <Ic size={14} />
                            </div>
                            <div>
                              <p className="text-[10px] text-white/40 uppercase tracking-wider">{label}</p>
                              <p className="text-sm text-white/90">{val}</p>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="bg-[#171717] rounded-2xl p-4 border border-white/10">
                        <h4 className="text-xs font-bold uppercase tracking-widest text-[#ffd555]/80 mb-3">{t('accountManagementExtra.accountActivity', { defaultValue: 'Account Activity' })}</h4>
                        <div className="relative pl-3 border-l border-white/10 space-y-4">
                          {[
                            { label: t('accountManagementExtra.accountCreated', { defaultValue: 'Account Created' }), date: panelUser.createdAt, color: 'text-emerald-400', bg: 'bg-emerald-400/10' },
                            { label: t('accountManagementExtra.lastUpdated', { defaultValue: 'Last Updated' }), date: panelUser.updatedAt, color: 'text-[#ffd555]', bg: 'bg-[#ffd555]/10' },
                          ].map(({ label, date, color, bg }, i) => (
                            <div key={i} className="relative">
                              <div className={`absolute -left-[21px] w-6 h-6 rounded-full border-[3px] border-[#1B2027] flex items-center justify-center ${bg}`}>
                                <div className={`w-1.5 h-1.5 rounded-full ${color.replace('text-', 'bg-')}`} />
                              </div>
                              <div className="pl-3">
                                <p className="text-sm font-medium text-white">{label}</p>
                                <p className="text-xs text-white/40 mt-0.5">{formatDate(date)}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-3">
                        <h4 className="text-xs font-bold uppercase tracking-widest text-[#ffd555]/80 mb-1">{t('accountManagementExtra.editBasicInfo', { defaultValue: 'Edit Basic Info' })}</h4>
                        <div className="grid grid-cols-1 gap-3">
                          <div>
                            <label className="block text-[10px] font-medium text-white/50 mb-1">{t('accountManagementExtra.fullName', { defaultValue: 'Full Name' })}</label>
                            <div className="relative group">
                              <User size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40 group-focus-within:text-[#ffd555] transition-colors" />
                              <input type="text" value={editForm.fullName || ''} onChange={e => setEditForm(f => ({ ...f, fullName: e.target.value }))} placeholder={t('accountManagementExtra.fullNamePlaceholder', { defaultValue: 'e.g. John Doe' })}
                                className="w-full bg-black border border-white/10 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-[#ffd555]/50 focus:ring-1 focus:ring-[#ffd555]/30 focus:shadow-[0_0_15px_rgba(255,213,85,0.15)] transition-all" />
                            </div>
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-white/50 mb-1">{t('accountManagementExtra.phoneNumber', { defaultValue: 'Phone Number' })}</label>
                          <div className="relative group">
                            <Phone size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40 group-focus-within:text-[#ffd555] transition-colors" />
                            <input type="text" value={editForm.phone || ''} onChange={e => setEditForm(f => ({ ...f, phone: e.target.value }))} placeholder={t('accountManagementExtra.phonePlaceholder', { defaultValue: 'e.g. 0901234567' })}
                              className="w-full bg-black border border-white/10 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-[#ffd555]/50 focus:ring-1 focus:ring-[#ffd555]/30 focus:shadow-[0_0_15px_rgba(255,213,85,0.15)] transition-all" />
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3 pt-3 border-t border-white/[0.05]">
                        <h4 className="text-xs font-bold uppercase tracking-widest text-[#ffd555]/80 mb-1">{t('accountManagementExtra.roleAccess', { defaultValue: 'Role & Access' })}</h4>
                        <div>
                          <label className="block text-[10px] font-medium text-white/50 mb-1">{t('accountManagementExtra.userRole', { defaultValue: 'User Role' })}</label>
                          <Menu as="div" className="relative">
                            <Menu.Button className="w-full bg-black border border-white/10 rounded-xl px-3 py-2.5 flex items-center justify-between text-sm text-white focus:outline-none focus:border-[#ffd555]/50 focus:ring-1 focus:ring-[#ffd555]/30 focus:shadow-[0_0_15px_rgba(255,213,85,0.15)] transition-all cursor-pointer">
                              <div className="flex items-center gap-2">
                                <Shield size={14} className="text-[#ffd555]" />
                                <span className="capitalize">{editForm.role || 'customer'}</span>
                              </div>
                              <ChevronDown size={14} className="text-white/40" />
                            </Menu.Button>
                            <Transition as={Fragment} enter="transition ease-out duration-100" enterFrom="transform opacity-0 scale-95" enterTo="transform opacity-100 scale-100" leave="transition ease-in duration-75" leaveFrom="transform opacity-100 scale-100" leaveTo="transform opacity-0 scale-95">
                              <Menu.Items
                                portal
                                anchor={{ to: 'bottom start', gap: 8, padding: 8 }}
                                className="z-[100] w-[var(--button-width)] max-h-60 overflow-y-auto rounded-xl bg-black/90 backdrop-blur-md shadow-2xl shadow-black/60 border border-white/10 p-1 focus:outline-none">
                                {['customer', 'staff'].map((r) => (
                                  <Menu.Item key={r}>
                                    {({ active }) => {
                                      const isSelected = editForm.role === r;
                                      return (
                                        <button onClick={() => setEditForm(f => ({ ...f, role: r }))} className={`w-full flex items-center justify-between px-4 py-2.5 rounded-lg text-sm font-medium capitalize transition-all duration-200 ${isSelected || active ? 'bg-[#ffd555]/10 text-[#ffd555]' : 'text-white/70 hover:bg-white/5'}`}>
                                          {t(`accountManagement.roles.${r}`, { defaultValue: r })}
                                          {isSelected && <Check size={16} className="text-[#ffd555]" />}
                                        </button>
                                      );
                                    }}
                                  </Menu.Item>
                                ))}
                              </Menu.Items>
                            </Transition>
                          </Menu>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Panel Footer */}
              <div className="p-4 border-t border-white/[0.05] bg-[#171B20]/50 backdrop-blur-md flex-shrink-0">
                {saveState === 'success' && (
                  <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-center gap-2 text-emerald-400 text-sm font-medium mb-3 bg-emerald-400/10 py-1.5 rounded-lg">
                    <Check size={16} /> {t('accountManagementExtra.saveSuccess', { defaultValue: 'Changes saved successfully!' })}
                  </motion.div>
                )}
                {saveState === 'error' && (
                  <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-center gap-2 text-rose-400 text-sm font-medium mb-3 bg-rose-500/10 py-1.5 rounded-lg">
                    <AlertTriangle size={16} /> {t('accountManagementExtra.saveError', { defaultValue: 'Failed to save changes.' })}
                  </motion.div>
                )}

                {(!blockConfirm && !deleteConfirm) ? (
                  <div className="flex gap-3">
                    {isEditing ? (
                      <>
                        <button onClick={() => { setIsEditing(false); setSaveState('idle'); }}
                          className="flex-1 py-2.5 rounded-xl border border-white/10 text-white/70 text-sm font-medium hover:bg-white/5 hover:text-white transition-all active:scale-95">
                          {t('accountManagementExtra.cancel', { defaultValue: 'Cancel' })}
                        </button>
                        <button onClick={handleSave} disabled={saveState === 'saving'}
                          className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-[#ffd555] to-[#f59e0b] text-black text-sm font-bold shadow-[0_0_20px_rgba(255,213,85,0.2)] hover:shadow-[0_0_25px_rgba(255,213,85,0.4)] transition-all active:scale-95 disabled:opacity-60 flex items-center justify-center gap-2 relative overflow-hidden group">
                          {saveState === 'saving' ? (
                            <><RefreshCw size={16} className="animate-spin" /> {t('accountManagementExtra.saving', { defaultValue: 'Saving...' })}</>
                          ) : (
                            <>
                              <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300 ease-out" />
                              <span className="relative z-10 flex items-center gap-2">{t('accountManagementExtra.saveChanges', { defaultValue: 'Save Changes' })} <Check size={16} className="opacity-0 group-hover:opacity-100 transition-opacity" /></span>
                            </>
                          )}
                        </button>
                      </>
                    ) : (
                      <>
                        <button onClick={startEdit}
                          className="flex-1 py-2.5 rounded-xl border border-[#ffd555]/30 text-[#ffd555] text-sm font-medium hover:bg-[#ffd555]/10 hover:shadow-[0_0_15px_rgba(255,213,85,0.15)] transition-all active:scale-95">
                          {t('accountManagementExtra.editUser', { defaultValue: 'Edit User' })}
                        </button>
                        {panelUser.status ? (
                          <button onClick={() => setBlockConfirm(true)}
                            className="flex-1 py-2.5 rounded-xl border border-rose-500/30 text-rose-400 text-sm font-medium hover:bg-rose-500/10 hover:shadow-[0_0_15px_rgba(244,63,94,0.2)] transition-all active:scale-95">
                            {t('accountManagementExtra.blockUser', { defaultValue: 'Block User' })}
                          </button>
                        ) : (
                          <button onClick={() => handleBlockToggle(panelUser._id, panelUser.status)}
                            className="flex-1 py-2.5 rounded-xl border border-emerald-500/30 text-emerald-400 text-sm font-medium hover:bg-emerald-500/10 hover:shadow-[0_0_15px_rgba(52,211,153,0.2)] transition-all active:scale-95">
                            {t('accountManagementExtra.unblockUser', { defaultValue: 'Unblock User' })}
                          </button>
                        )}
                        <button onClick={() => setDeleteConfirm(true)}
                          className="w-10 h-[42px] flex items-center justify-center text-red-500 hover:text-red-300 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-400/60 shrink-0">
                          <Trash2 size={16} />
                        </button>
                      </>
                    )}
                  </div>
                ) : blockConfirm ? (
                  <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="space-y-4">
                    <div className="flex items-start gap-3 p-3 bg-rose-500/10 rounded-xl border border-rose-500/20">
                      <AlertTriangle size={18} className="text-rose-400 mt-0.5 flex-shrink-0" />
                      <p className="text-xs text-rose-200/80 leading-relaxed">
                        {t('accountManagementExtra.blockWarning', { defaultValue: 'Are you sure you want to block {{name}}? They will lose access to their account.', name: displayName(panelUser) })}
                      </p>
                    </div>
                    <div className="flex gap-3">
                      <button onClick={() => setBlockConfirm(false)} className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/70 text-sm font-medium transition-all">{t('accountManagementExtra.cancel', { defaultValue: 'Cancel' })}</button>
                      <button onClick={() => { handleBlockToggle(panelUser._id, panelUser.status); setBlockConfirm(false); }} className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-sm font-semibold shadow-[0_0_15px_rgba(244,63,94,0.3)] transition-all">{t('accountManagementExtra.confirmBlock', { defaultValue: 'Confirm Block' })}</button>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="space-y-4">
                    <div className="flex items-start gap-3 p-3 bg-red-600/10 rounded-xl border border-red-600/20">
                      <AlertTriangle size={18} className="text-red-500 mt-0.5 flex-shrink-0" />
                      <p className="text-xs text-red-300/80 leading-relaxed">
                        {t('accountManagementExtra.deleteWarning', { defaultValue: 'Are you absolutely sure you want to permanently delete {{name}}? This will wipe all their data and cannot be undone.', name: displayName(panelUser) })}
                      </p>
                    </div>
                    <div className="flex gap-3">
                      <button onClick={() => setDeleteConfirm(false)} className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/70 text-sm font-medium transition-all">{t('accountManagementExtra.cancel', { defaultValue: 'Cancel' })}</button>
                      <button onClick={() => { handleDeleteUser(panelUser._id); setDeleteConfirm(false); }} className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold shadow-[0_0_15px_rgba(220,38,38,0.4)] transition-all flex items-center justify-center gap-2">
                        <Trash2 size={16} /> {t('accountManagementExtra.deleteUser', { defaultValue: 'Delete User' })}
                      </button>
                    </div>
                  </motion.div>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ════════════════════ TOAST ════════════════════ */}
      {toast && (
        <div
          className={`
            fixed bottom-6 left-1/2 -translate-x-1/2 z-[200]
            flex items-center gap-2.5 px-5 py-2.5 rounded-full
            text-sm font-semibold shadow-2xl backdrop-blur-md border
            transition-all duration-300
            ${
              toast.type === "saving"
                ? "bg-yellow-500/15 text-yellow-300 border-yellow-500/30"
                : toast.type === "success"
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                  : "bg-red-500/15 text-red-300 border-red-500/30"
            }
          `}
        >
          {toast.type === "saving" && (
            <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin shrink-0" />
          )}
          {toast.type === "success" && <Check size={16} className="shrink-0" />}
          {toast.type === "error" && <AlertTriangle size={16} className="shrink-0" />}
          {toast.msg}
        </div>
      )}
    </div>
  );
}
