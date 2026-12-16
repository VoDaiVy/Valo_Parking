import CustomerPageHeader from '../../components/Customer/CustomerPageHeader';
import "./WalletPage.css";
import AnimatedNumber from '../../components/AnimatedNumber';
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Menu, Transition } from "@headlessui/react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  CalendarCheck,
  Car,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  TrendingUp,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { useLanguage } from "../../i18n/hooks/useLanguage";
import {
  createTopUpUrl,
  getTopUpStatus,
  getTransactionsHistory,
  getWalletInfo,
} from "../../services/walletService";
import { clearAuthSession } from "../../services/authStorage";
import PolicyAcceptancePrompt from "../../components/policies/PolicyAcceptancePrompt";
import { extractMissingPolicies, isPolicyAcceptanceRequired } from "../../utils/policyErrors";
import { getCustomerBookingStatistics } from "../../services/statisticsService";

const DEFAULT_TRANSACTION_LIMIT = 4;
const MIN_TOP_UP = 10000;
const QUICK_AMOUNTS = [50000, 100000, 200000, 500000];
const INSIGHT_RANGE_OPTIONS = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "month", label: "This month" },
  { value: "all", label: "All time" },
];

const formatMoney = (value = 0) =>
  `${Number(value || 0).toLocaleString("vi-VN")} VND`;

const formatDateTime = (value) =>
  value
    ? new Intl.DateTimeFormat("vi-VN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(value))
    : "-";

const isCredit = (transaction) =>
  ["TOP_UP", "REFUND", "TRANSFER_IN"].includes(transaction?.type);

const statusStyle = (status = "") => {
  const normalized = String(status).toUpperCase();
  if (["SUCCESS", "COMPLETED", "PAID"].includes(normalized)) {
    return "bg-emerald-500/10 text-emerald-400 border-emerald-500/20";
  }
  if (normalized === "PENDING") {
    return "bg-amber-500/10 text-amber-300 border-amber-500/20";
  }
  if (["CANCELLED", "CANCELED"].includes(normalized)) {
    return "bg-white/5 text-gray-400 border-white/10";
  }
  return "bg-rose-500/10 text-rose-400 border-rose-500/20";
};

const statusLabel = (status = "") => {
  const normalized = String(status).toUpperCase();
  if (["SUCCESS", "COMPLETED", "PAID"].includes(normalized)) return "Completed";
  if (normalized === "PENDING") return "Pending";
  if (normalized === "FAILED") return "Failed";
  if (["CANCELLED", "CANCELED"].includes(normalized)) return "Cancelled";
  return normalized || "Unknown";
};

const localizedTransactionTitle = (transaction, t) => {
  const description = String(transaction?.description || "").toLowerCase();
  if (description.includes("payment for") || description.includes("parking payment")) {
    return t('walletPage.parkingPayment');
  }
  if (description.includes("settle kiosk") || description.includes("refund")) {
    return t('walletPage.walletRefund');
  }
  if (transaction?.type === "TOP_UP") return t('walletPage.walletTopUp');
  if (transaction?.type === "REFUND") return t('walletPage.walletRefund');
  if (transaction?.type === "TRANSFER_IN") return t('walletPage.transferProceeds');
  if (transaction?.type === "TRANSFER_OUT") return t('walletPage.transferPayment');
  if (transaction?.type === "TRANSFER_FEE") return t('walletPage.transferFee');
  if (transaction?.refSource === "parking") return t('walletPage.parkingPayment');
  return t('walletPage.walletPayment');
};

const transactionIcon = (transaction, className = "") => {
  if (transaction?.type === "TOP_UP") return <ArrowDownLeft className={className} />;
  if (transaction?.type === "REFUND") return <RefreshCw className={className} />;
  if (transaction?.type === "TRANSFER_IN") return <ArrowDownLeft className={className} />;
  if (transaction?.refSource === "parking") return <Car className={className} />;
  return <ArrowUpRight className={className} />;
};

export default function WalletPage() {
  const [wallet, setWallet] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const walletRequestId = useRef(0);
  const [modal, setModal] = useState(null);
  const [pollingOrderCode, setPollingOrderCode] = useState(null);
  const [pollingShowsOverlay, setPollingShowsOverlay] = useState(false);
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [toast, setToast] = useState(null);
  const [policyPrompt, setPolicyPrompt] = useState({
    open: false,
    missingPolicies: [],
  });
  const [bookingStats, setBookingStats] = useState(null);
  const [statsRange, setStatsRange] = useState("30d");
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState("");

  const showToast = useCallback((message, type = "success") => {
    setToast({ message, type });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const fetchWalletData = useCallback(
    async (transactionLimit = DEFAULT_TRANSACTION_LIMIT, silent = false) => {
      const requestId = ++walletRequestId.current;
      if (!silent) setLoading(true);
      setRefreshing(silent);
      setError("");

      try {
        const [walletRes, transactionsRes] = await Promise.all([
          getWalletInfo(),
          getTransactionsHistory({ page: 1, limit: transactionLimit }),
        ]);
        if (requestId !== walletRequestId.current) return;

        if (walletRes.status === 401 || transactionsRes.status === 401) {
          clearAuthSession();
          window.location.href = "/login";
          return;
        }

        if (!walletRes.ok) {
          throw new Error(walletRes.data?.message || "Unable to load wallet");
        }

        if (!transactionsRes.ok) {
          throw new Error(
            transactionsRes.data?.message || "Unable to load transactions",
          );
        }

        const walletData = walletRes.data?.data;
        if (!walletRes.data?.success || !walletData || !Number.isFinite(walletData.balance)) {
          throw new Error('Unable to load wallet');
        }
        setWallet(walletData);
        const txData = Array.isArray(transactionsRes.data?.data) ? transactionsRes.data.data : [];
        setTransactions(txData);
        
        // Auto-sync pending topups if webhook was missed locally
        const pendingTopUp = txData.find(tx => tx.status === 'PENDING' && tx.type === 'TOP_UP' && tx.payosOrderCode);
        if (pendingTopUp) {
          setPollingShowsOverlay(false);
          setPollingOrderCode(pendingTopUp.payosOrderCode);
        }
        window.dispatchEvent(
          new CustomEvent("valo_balance_change", {
            detail: walletData.balance,
          }),
        );
      } catch (err) {
        if (requestId !== walletRequestId.current) return;
        setWallet(null);
        setTransactions([]);
        setError(err.message || "Unable to load wallet data");
      } finally {
        if (requestId === walletRequestId.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const orderCode = params.get("orderCode");
    const payosStatus = params.get("status");
    const cancelFlag = params.get("cancel");

    if (!orderCode) {
      const timerId = window.setTimeout(() => {
        fetchWalletData();
      }, 0);
      return () => window.clearTimeout(timerId);
    }

    window.history.replaceState({}, document.title, window.location.pathname);

    if (cancelFlag === "true" || payosStatus === "CANCELLED") {
      getTopUpStatus(orderCode, true)
        .then(() => {
          showToast("Top-up was cancelled", "error");
          fetchWalletData();
        })
        .catch(() => {
          showToast("Top-up was cancelled", "error");
          fetchWalletData();
        });
      return;
    }

    const timerId = window.setTimeout(() => {
      setPollingShowsOverlay(true);
      setPollingOrderCode(orderCode);
    }, 0);
    return () => window.clearTimeout(timerId);
  }, [fetchWalletData, showToast]);

  useEffect(() => {
    if (!pollingOrderCode) return undefined;

    const verifyingTimerId = window.setTimeout(() => {
      setVerifyingPayment(pollingShowsOverlay);
    }, 0);

    const stopPolling = () => {
      clearInterval(intervalId);
      setPollingOrderCode(null);
      setPollingShowsOverlay(false);
      setVerifyingPayment(false);
    };

    const intervalId = setInterval(async () => {
      try {
        const statusRes = await getTopUpStatus(pollingOrderCode);
        if (!statusRes.ok) {
          stopPolling();
          showToast(
            statusRes.data?.message || "Unable to verify the pending top-up",
            "error",
          );
          return;
        }

        const txStatus = String(statusRes.data?.data?.status || "").toUpperCase();

        if (["COMPLETED", "SUCCESS", "PAID"].includes(txStatus)) {
          stopPolling();
          showToast("Top-up completed successfully");
          fetchWalletData();
        }

        if (["CANCELLED", "CANCELED", "FAILED"].includes(txStatus)) {
          stopPolling();
          showToast("Payment failed or was cancelled", "error");
          fetchWalletData();
        }
      } catch (err) {
        console.error("Failed to verify top-up status:", err);
        stopPolling();
        showToast("Unable to verify the pending top-up", "error");
      }
    }, 3000);

    const timeoutId = setTimeout(() => {
      stopPolling();
      showToast("Payment verification timed out", "warning");
      fetchWalletData();
    }, 300000);

    return () => {
      window.clearTimeout(verifyingTimerId);
      clearInterval(intervalId);
      clearTimeout(timeoutId);
    };
  }, [fetchWalletData, pollingOrderCode, pollingShowsOverlay, showToast]);

  useEffect(() => {
    if (!modal) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [modal]);

  useEffect(() => {
    let active = true;

    getCustomerBookingStatistics(statsRange)
      .then((response) => {
        if (!active) return;
        if (response.ok && response.data?.success) {
          setBookingStats(response.data.data);
        } else {
          setBookingStats(null);
          setStatsError(response.data?.message || "Unable to load booking insights");
        }
      })
      .catch(() => {
        if (active) setStatsError("Unable to load booking insights");
      })
      .finally(() => {
        if (active) setStatsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [statsRange]);

  const handleStatsRangeChange = (nextRange) => {
    if (nextRange === statsRange) return;
    setStatsLoading(true);
    setStatsError("");
    setStatsRange(nextRange);
  };





  return (
    <div className="wallet-page min-h-full bg-[#0D0D0D] text-white">
      {verifyingPayment && <VerificationOverlay />}

      <main className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 p-4 sm:p-6 xl:p-8">
        <section className="w-full">
          <BalancePanel
            wallet={error ? null : wallet}
            loading={loading || refreshing}
            onTopUp={() => setModal("topup")}
            onRefresh={() => fetchWalletData(DEFAULT_TRANSACTION_LIMIT, true)}
            refreshing={refreshing}
          />
        </section>

        {error && (
          <div className="rounded-2xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-200">
            {error}
          </div>
        )}

        {(statsLoading || bookingStats || statsError) && (
          <BookingInsightsPanel
            data={bookingStats}
            loading={statsLoading}
            error={statsError}
            range={statsRange}
            onRangeChange={handleStatsRangeChange}
          />
        )}

        <section className="wallet-detail-grid grid grid-cols-1 gap-6 xl:grid-cols-[1.35fr_1fr]">
          <TransactionsPanel
            transactions={transactions}
            loading={loading || refreshing}
            error={error}
          />
          <AnalyticsPanel wallet={wallet} loading={loading || refreshing} />
        </section>
      </main>

      {modal === "topup" && (
        <TopUpModal
          wallet={wallet}
          onClose={() => setModal(null)}
          onStartPolling={(orderCode) => {
            setPollingShowsOverlay(true);
            setPollingOrderCode(orderCode);
          }}
          onPolicyRequired={(missingPolicies) => {
            setModal(null);
            setPolicyPrompt({ open: true, missingPolicies });
          }}
        />
      )}

      {toast && <Toast toast={toast} onClose={() => setToast(null)} />}

      <PolicyAcceptancePrompt
        open={policyPrompt.open}
        missingPolicies={policyPrompt.missingPolicies}
        onClose={() => setPolicyPrompt({ open: false, missingPolicies: [] })}
        onAccepted={() => setPolicyPrompt({ open: false, missingPolicies: [] })}
      />
    </div>
  );
}

function BookingInsightsPanel({ data, loading, error, range, onRangeChange }) {
  const { t } = useLanguage();
  const operational = data?.operational || {};
  const money = data?.money || {};

  return (
    <section className="wallet-insights">
      <div className="wallet-insights-layout">
        <div className="wallet-insights-heading">
          <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#DCA11D] to-transparent opacity-70" />
          <div className="flex items-center justify-between gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-yellow-500/10 text-yellow-300">
              <CalendarCheck className="h-5 w-5" />
            </div>
            <InsightRangeDropdown value={range} onChange={onRangeChange} />
          </div>
          <h2 className="mt-6 text-xl font-black tracking-tight">{t('walletPage.parkingStory')}</h2>
          {money.financialCoverage === "partial" && (
            <p className="wallet-source-note text-xs leading-5 text-yellow-100/70">
              {t('walletPage.payosEstimate')}
            </p>
          )}
        </div>

        <div className="wallet-insights-metrics">
          {loading ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label={t('walletPage.loadingInsights')}>
              {[0, 1, 2, 3].map((item) => (
                <div key={item} className="h-24 animate-pulse rounded-2xl bg-white/[0.04]" />
              ))}
            </div>
          ) : error ? (
            <div className="flex min-h-24 items-center gap-3 rounded-2xl border border-rose-500/15 bg-rose-500/5 px-4 text-sm text-rose-200">
              <RotateCcw className="h-4 w-4" />
              {error}
            </div>
          ) : (
            <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
              <InsightMetric
                icon={CalendarCheck}
                label={t('walletPage.bookings')}
                value={operational.totalBookings || 0}
                note={`${operational.completedBookings || 0} ${t('walletPage.completed')}`}
              />
              <InsightMetric
                icon={CreditCard}
                label={t('walletPage.walletCharges')}
                value={formatMoney(money.walletBookingCharges)}
                note={t('walletPage.bookingSourcesOnly')}
              />
              <InsightMetric
                icon={RefreshCw}
                label={t('walletPage.refunded')}
                value={formatMoney(money.walletBookingRefunds)}
                note={`${money.walletRefundCount || 0} ${t('walletPage.refundEvents')}`}
                tone="positive"
              />
              <InsightMetric
                icon={BarChart3}
                label={t('walletPage.netWalletSpend')}
                value={formatMoney(money.walletNetBookingSpend)}
                note={`${operational.scheduledHours || 0} ${t('walletPage.scheduledHours')}`}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function InsightRangeDropdown({ value, onChange, options = INSIGHT_RANGE_OPTIONS, ariaLabel }) {
  const { t } = useLanguage();
  const selected =
    options.find((option) => option.value === value) ||
    options[1];

  return (
    <Menu as="div" className="relative z-20">
      {({ open }) => (
        <>
          <Menu.Button
            aria-label={ariaLabel || t('walletPage.insightPeriod')}
            className="flex h-11 min-w-[148px] items-center justify-between gap-3 rounded-xl border border-yellow-500/40 bg-[#0B0B0B] px-4 text-sm font-bold text-white shadow-[0_8px_24px_rgba(0,0,0,0.28)] outline-none transition hover:border-yellow-400/70 hover:bg-[#111111] focus-visible:border-yellow-400 focus-visible:ring-2 focus-visible:ring-yellow-400/20"
          >
            <span>{t(`walletPage.ranges.${selected.value}`)}</span>
            <ChevronDown
              aria-hidden="true"
              className={`h-4 w-4 text-yellow-300 transition-transform duration-200 ${
                open ? "rotate-180" : ""
              }`}
            />
          </Menu.Button>

          <Transition
            as={Fragment}
            enter="transition ease-out duration-150"
            enterFrom="translate-y-1 scale-95 opacity-0"
            enterTo="translate-y-0 scale-100 opacity-100"
            leave="transition ease-in duration-100"
            leaveFrom="translate-y-0 scale-100 opacity-100"
            leaveTo="translate-y-1 scale-95 opacity-0"
          >
            <Menu.Items className="absolute right-0 mt-2 w-44 origin-top-right overflow-hidden rounded-xl border border-yellow-500/20 bg-[#111111] p-1.5 shadow-2xl shadow-black/70 outline-none">
              {options.map((option) => (
                <Menu.Item key={option.value}>
                  {({ active }) => {
                    const isSelected = option.value === value;

                    return (
                      <button
                        type="button"
                        onClick={() => onChange(option.value)}
                        className={`flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-semibold transition ${
                          isSelected
                            ? "bg-yellow-500/15 text-yellow-200"
                            : active
                              ? "bg-white/[0.06] text-white"
                              : "text-[#AFC2D8]"
                        }`}
                      >
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                          {isSelected && <Check aria-hidden="true" className="h-4 w-4" />}
                        </span>
                        <span>{t(`walletPage.ranges.${option.value}`)}</span>
                      </button>
                    );
                  }}
                </Menu.Item>
              ))}
            </Menu.Items>
          </Transition>
        </>
      )}
    </Menu>
  );
}

function InsightMetric({ icon: Icon, label, value, note, tone = "default" }) {
  return (
    <div className="border-l border-white/10 pl-4">
      <p className="flex items-center gap-2 text-xs font-semibold text-[#AFC2D8]">
        {Icon && <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-[#DCA11D]" />}
        {label}
      </p>
      <p
        className={`mt-2 text-xl font-black tracking-tight ${
          tone === "positive" ? "text-emerald-400" : "text-white"
        }`}
      >
        <AnimatedNumber value={value} />
      </p>
      <p className="mt-1 text-xs text-white/35">{note}</p>
    </div>
  );
}

function BalancePanel({ wallet, loading, onTopUp, onRefresh, refreshing }) {
  const { t } = useLanguage();
  const balance = wallet?.balance;
  const displayMoney = value => loading ? "..." : wallet && Number.isFinite(value) ? formatMoney(value) : "\u2014";
  const overdraftLimit = wallet?.overdraftLimit;
  const overdraftUsed = Math.max(0, Math.abs(Math.min(balance, 0)));

  return (
    <div>
      <CustomerPageHeader icon={Wallet} title={t('customer.myWallet')} className="mb-6" action={
        <button type="button" onClick={onRefresh} className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 text-white/70 transition hover:bg-white/5 hover:text-white" title={t('walletPage.refresh')} aria-label={t('walletPage.refresh')}>
          <RefreshCw className={'h-4 w-4 ' + (refreshing ? 'animate-spin' : '')} />
        </button>
      } />
    <div className="wallet-balance">
      <div className="pointer-events-none absolute right-0 top-0 h-80 w-80 rounded-full bg-yellow-500/10 blur-[100px]" />
      <div className="pointer-events-none absolute bottom-0 left-0 h-72 w-72 rounded-full bg-amber-500/10 blur-[90px]" />

      <div className="wallet-balance-layout">
        <div className="wallet-balance-heading flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-white/45">
              {t('walletPage.totalBalance')}
            </p>
            <div className="wallet-balance-number mt-3 font-black tracking-tight">
              {balance == null || loading ? displayMoney(balance) : <AnimatedNumber value={formatMoney(balance)} />}
            </div>
            <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-white/70">
              <TrendingUp className="h-4 w-4 text-[#DCA11D]" />
              {wallet && !loading ? <AnimatedNumber value={displayMoney(wallet.monthlyTopUp)} /> : displayMoney(null)} {t('walletPage.topUpThisMonth')}
            </p>
          </div>
          <div aria-hidden="true" />
        </div>

        <div className="wallet-balance-actions">
          <button
            type="button"
            onClick={onTopUp}
            className="wallet-topup group flex items-center justify-between gap-4 px-5 text-left transition"
          >
            <span className="flex items-center gap-4">
              <span className="flex h-12 w-12 items-center justify-center rounded-full border border-yellow-500/30 bg-black/50 text-[#DCA11D] transition group-hover:scale-105">
                <Plus className="h-5 w-5" />
              </span>
              <span>
                <span className="block text-lg font-black">{t('walletPage.topUp')}</span>
                <span className="text-xs font-medium text-white/45">
                  {t('walletPage.topUpMethods')}
                </span>
              </span>
            </span>
            <ChevronRight className="h-5 w-5 text-[#DCA11D]" />
          </button>

          <div className="wallet-refunds px-4 py-3">
            <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-400/60">
              <Sparkles className="h-3 w-3" /> {t('walletPage.refunds')}
            </p>
            <p className="mt-1 text-sm font-bold text-emerald-300">
              {displayMoney(wallet?.monthlyRefunded)} <span className="text-[10px] font-medium text-emerald-400/40 normal-case tracking-normal">{t('walletPage.thisMonth')}</span>
            </p>
          </div>

          <div className="wallet-overdraft px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/40">
              {t('walletPage.overdraft')}
            </p>
            <p className="mt-1 text-sm font-bold text-white">
              {displayMoney(overdraftUsed)} / {displayMoney(overdraftLimit == null ? null : Math.abs(overdraftLimit))}
            </p>
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}

function TransactionsPanel({ transactions, loading, error }) {
  const { t } = useLanguage();
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState(false);

  useEffect(() => {
    let active = true;
    setHistoryLoading(true);
    setHistoryError(false);
    getTransactionsHistory({ page, limit: 5 })
      .then((response) => {
        if (!active) return;
        if (response.status === 401) {
          clearAuthSession();
          window.location.href = "/login";
          return;
        }
        if (!response.ok || !response.data?.success || !Array.isArray(response.data.data)) {
          throw new Error("Unable to load transactions");
        }
        const metadata = response.data.pagination;
        if (!metadata || !Number.isInteger(metadata.totalPages) || !Number.isInteger(metadata.total)) {
          throw new Error("Unable to load transaction pagination");
        }
        const lastPage = Math.max(1, metadata.totalPages);
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setHistory(response.data.data);
        setPagination(metadata);
      })
      .catch(() => {
        if (active) setHistoryError(true);
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => { active = false; };
  }, [page, transactions]);

  const totalPages = Math.max(1, pagination?.totalPages || 0);
  const busy = loading || historyLoading;
  const unavailable = error || historyError;
  return (
    <div className="wallet-transactions min-w-0">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black tracking-tight">
            {t('walletPage.recentTransactions')}
          </h2>
        </div>

      </div>

      <div className="mt-5 overflow-hidden border-y border-white/10">
        <div className="hidden grid-cols-[1.1fr_2fr_1fr_1fr] border-b border-white/5 bg-white/[0.02] px-4 py-3 text-[11px] font-bold uppercase tracking-[0.18em] text-[#AFC2D8] md:grid">
          <span>{t('walletPage.time')}</span>
          <span>{t('walletPage.description')}</span>
          <span className="text-right">{t('walletPage.amount')}</span>
          <span className="text-right">{t('walletPage.status')}</span>
        </div>

        {busy ? (
          <div className="flex items-center justify-center gap-3 py-14 text-sm font-semibold text-gray-400">
            <Loader2 className="h-5 w-5 animate-spin" />
            {t('walletPage.loadingTransactions')}
          </div>
        ) : unavailable ? (
          <div className="py-14 text-center text-sm font-medium text-gray-500">{t('adminDashboard.unavailable')}</div>
        ) : history.length ? (
          <div className="divide-y divide-white/5">
            {history.map((transaction) => (
              <TransactionRow
                key={transaction._id || transaction.payosOrderCode}
                transaction={transaction}
              />
            ))}
          </div>
        ) : (
          <div className="py-14 text-center text-sm font-medium text-gray-500">
            {t('walletPage.noTransactions')}
          </div>
        )}
      </div>
      {!unavailable && pagination && (
        <nav className="wallet-pagination" aria-label={t('walletPage.historyPagination')}>
          <p role="status">{t('walletPage.pageSummary', { page, pages: totalPages, total: pagination.total })}</p>
          <div className="wallet-page-links">
            <button type="button" disabled={busy || page === 1} onClick={() => setPage(page - 1)}>
              <ChevronLeft aria-hidden="true" size={14} />{t('walletPage.previousPage')}
            </button>
            {Array.from({ length: totalPages }, (_, index) => index + 1)
              .filter((number) => number === 1 || number === totalPages || Math.abs(number - page) <= 1)
              .map((number, index, numbers) => (
                <Fragment key={number}>
                  {index > 0 && number - numbers[index - 1] > 1 && <span aria-hidden="true">&hellip;</span>}
                  <button type="button" disabled={busy} aria-label={t('walletPage.pageNumber', { page: number })} aria-current={number === page ? 'page' : undefined} onClick={() => setPage(number)}>{number}</button>
                </Fragment>
              ))}
            <button type="button" disabled={busy || page === totalPages} onClick={() => setPage(page + 1)}>
              {t('walletPage.nextPage')}<ChevronRight aria-hidden="true" size={14} />
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}

function TransactionRow({ transaction }) {
  const { t } = useLanguage();
  const credit = isCredit(transaction);

  return (
    <div className="grid gap-3 px-4 py-4 transition hover:bg-white/[0.03] md:grid-cols-[1.1fr_2fr_1fr_1fr] md:items-center">
      <div className="text-xs font-medium text-gray-400">
        {formatDateTime(transaction.createdAt)}
      </div>

      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${
            credit
              ? "bg-emerald-500/10 text-emerald-400"
              : "bg-yellow-500/10 text-yellow-300"
          }`}
        >
          {transactionIcon(transaction, "h-5 w-5")}
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-white">
            {localizedTransactionTitle(transaction, t)}
          </p>
          <p className="mt-0.5 text-xs font-medium text-gray-500">
            {t('walletPage.balanceAfter')}: {formatMoney(transaction.balanceAfter)}
          </p>
        </div>
      </div>

      <div
        className={`text-sm font-black md:text-right ${
          credit ? "text-emerald-400" : "text-white"
        }`}
      >
        {credit ? "+" : "-"}
        {formatMoney(transaction.amount)}
      </div>

      <div className="md:text-right">
        <span
          className={`inline-flex rounded-full border px-3 py-1 text-[11px] font-bold ${statusStyle(
            transaction.status,
          )}`}
        >
          {t(`walletPage.statuses.${String(transaction.status || '').toLowerCase()}`, { defaultValue: statusLabel(transaction.status) })}
        </span>
      </div>
    </div>
  );
}

const ANALYTICS_DAY_MS = 24 * 60 * 60 * 1000;

function analyticsIntervals(now, range) {
  if (range === "month") {
    const today = new Date(now);
    return Array.from({ length: today.getDate() }, (_, index) => ({
      start: new Date(today.getFullYear(), today.getMonth(), index + 1).getTime(),
      end: Math.min(now, new Date(today.getFullYear(), today.getMonth(), index + 2).getTime()),
    }));
  }
  const days = range === "7d" ? 7 : 30;
  return Array.from({ length: days }, (_, index) => ({
    start: now - (days - index) * ANALYTICS_DAY_MS,
    end: now - (days - index - 1) * ANALYTICS_DAY_MS,
  }));
}

async function loadAnalyticsTransactions(request, now, cutoff, isActive = () => true) {
  const selected = [];
  const seen = new Set();
  let previousTime = Infinity;
  let expectedTotal;
  let expectedPages;
  let page = 1;
  const incomplete = () => Object.assign(new Error("Incomplete analytics data"), { incomplete: true });
  while (isActive()) {
    let response;
    try {
      response = await request({ page, limit: 50, status: "COMPLETED" });
      if (!response.ok || !response.data?.success) throw new Error("Analytics request failed");
    } catch (error) {
      if (page > 1) error.incomplete = true;
      throw error;
    }
    if (!isActive()) return null;
    const rows = response.data.data;
    const meta = response.data.pagination;
    if (!Array.isArray(rows) || !meta || meta.page !== page || meta.limit !== 50 ||
        !Number.isInteger(meta.total) || meta.total < 0 ||
        meta.totalPages !== Math.ceil(meta.total / 50)) throw incomplete();
    if (page === 1) {
      expectedTotal = meta.total;
      expectedPages = meta.totalPages;
    } else if (meta.total !== expectedTotal || meta.totalPages !== expectedPages) throw incomplete();
    if (rows.length !== Math.min(50, Math.max(0, expectedTotal - (page - 1) * 50))) throw incomplete();
    // Validate the entire page and the boundary with the previous page before stopping.
    for (const row of rows) {
      const time = new Date(row.createdAt).getTime();
      if (!row.createdAt || !Number.isFinite(time) || time > previousTime || !row._id || seen.has(row._id)) throw incomplete();
      seen.add(row._id);
      previousTime = time;
      if (row.status !== "COMPLETED" || time < cutoff || time > now) continue;
      if (!Number.isFinite(row.amount) || row.amount < 0) throw incomplete();
      selected.push(row);
    }
    if (page >= expectedPages || (rows.length && previousTime < cutoff)) return selected;
    page += 1;
  }
  return null;
}

function buildAnalyticsBars(rows, now, intervals) {
  const start = intervals[0].start;
  const bars = intervals.map((interval) => ({ ...interval, spent: 0, topUp: 0 }));
  rows.forEach((row) => {
    const time = new Date(row.createdAt).getTime();
    if (row.status !== "COMPLETED" || time < start || time > now || !Number.isFinite(time)) return;
    const index = bars.findIndex((bar, index) => time >= bar.start && (time < bar.end || (index === bars.length - 1 && time === bar.end)));
    if (index < 0) return;
    if (isCredit(row)) bars[index].topUp += row.amount || 0;
    else bars[index].spent += row.amount || 0;
  });
  const maximum = Math.max(1, ...bars.map((bar) => bar.spent + bar.topUp));
  return bars.map((bar) => ({ ...bar, height: (bar.spent + bar.topUp) / maximum * 100 }));
}

function AnalyticsPanel({ wallet, loading }) {
  const { t } = useLanguage();
  const displayMoney = value => loading ? "..." : wallet && Number.isFinite(value) ? formatMoney(value) : "\u2014";
  const [activity, setActivity] = useState({ status: "loading", bars: [] });
  const [retry, setRetry] = useState(0);
  const [activityRange, setActivityRange] = useState("30d");
  useEffect(() => {
    if (loading) return undefined;
    let active = true;
    const now = Date.now();
    setActivity({ status: "loading", bars: [] });
    const intervals = analyticsIntervals(now, activityRange);
    loadAnalyticsTransactions(getTransactionsHistory, now, intervals[0].start, () => active)
      .then((rows) => {
        if (active && rows) setActivity({ status: rows.length ? "ready" : "empty", bars: buildAnalyticsBars(rows, now, intervals) });
      })
      .catch((error) => {
        if (active) setActivity({ status: error.incomplete ? "incomplete" : "error", bars: [] });
      });
    return () => { active = false; };
  }, [loading, retry, activityRange]);
  const activityStatus = loading ? "loading" : activity.status;
  const locale = t('walletPage.activityLocale');
  const dayLabel = (time) => new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit" }).format(time);
  const intervalLabel = (item) => `${new Date(item.start).toLocaleString(locale)} - ${new Date(item.end).toLocaleString(locale)}`;
  const axisMaximum = Math.max(0, ...activity.bars.map((bar) => bar.spent + bar.topUp));
  const ticks = axisMaximum ? [1, 0.75, 0.5, 0.25, 0] : [0];
  const axisLabel = (value) => new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
  return (
    <div className="wallet-analytics min-w-0">
      <h2 className="text-lg font-black tracking-tight">{t('walletPage.analytics')}</h2>

      <div className="wallet-analytics-topup">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-[#AFC2D8]">{t('walletPage.topUpThisMonth')}</p>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-2xl font-black tracking-tight text-yellow-300 sm:text-3xl">
            <span>{wallet && !loading ? <AnimatedNumber value={displayMoney(wallet.monthlyTopUp).replace(/ VND$/, "")} /> : displayMoney(null)}</span>
            {wallet && !loading && Number.isFinite(wallet.monthlyTopUp) && <span className="text-sm font-semibold">VND</span>}
          </p>
        </div>
        <svg aria-hidden="true" viewBox="0 0 88 64" className="wallet-analytics-illustration" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 19 62 8a4 4 0 0 1 5 4v9" opacity=".55" />
          <path d="m25 19 35-8" opacity=".3" />
          <rect x="12" y="20" width="62" height="36" rx="7" fill="currentColor" fillOpacity=".04" />
          <path d="M74 31H61a7 7 0 0 0 0 14h13V31Z" fill="currentColor" fillOpacity=".08" />
          <circle cx="62" cy="38" r="1.5" fill="currentColor" stroke="none" />
          <path d="M20 28h22M20 48h12" opacity=".3" />
        </svg>
      </div>

      <section className="wallet-activity" aria-busy={activityStatus === "loading"}>
        <div className="wallet-activity-heading">
          <div className="min-w-0">
            <h3 className="text-sm font-bold">{t('walletPage.transactionActivity')}</h3>
            <p className="mt-1 text-xs text-gray-400">{t('walletPage.completedActivityRange')}</p>
          </div>
          <InsightRangeDropdown
            ariaLabel={t('walletPage.activityPeriodLabel')}
            value={activityRange}
            options={INSIGHT_RANGE_OPTIONS.filter((option) => option.value !== "all")}
            onChange={(range) => {
              if (range === activityRange) return;
              setActivity({ status: "loading", bars: [] });
              setActivityRange(range);
            }}
          />
        </div>
        {activityStatus === "ready" || activityStatus === "empty" ? (
          <div className="wallet-activity-axes">
            <div className="wallet-activity-y" aria-label="VND">
              <span className="wallet-activity-unit">VND</span>
              {ticks.map((ratio) => <span key={ratio} style={{ top: `${(1 - ratio) * 100}%` }} title={formatMoney(axisMaximum * ratio)}>{axisLabel(axisMaximum * ratio)}</span>)}
            </div>
            <div className="wallet-activity-chart relative flex h-48 items-end justify-between gap-2">
            {activityStatus === "empty" && (
              <p className="wallet-activity-empty" role="status">{t('walletPage.activityEmptyRange', { period: t(`walletPage.ranges.${activityRange}`) })}</p>
            )}
            {activity.bars.map((item, index) => (
              <div key={item.start} className="min-w-0 flex-1 text-center">
                <div className="wallet-chart-track relative flex h-40 w-full items-end" tabIndex={0} aria-label={`${intervalLabel(item)}: ${formatMoney(item.spent + item.topUp)}`}>
                  <span className="wallet-chart-tooltip" role="tooltip">{intervalLabel(item)}<br />{formatMoney(item.spent + item.topUp)}</span>
                  <div className="wallet-chart-bar w-full rounded-t bg-gradient-to-t from-[#916509] via-[#e6ad18] to-[#ffda55]" style={{ height: `${item.height}%` }} />
                </div>
                <span className="wallet-activity-date mt-2 block text-[10px] text-gray-400">{index % Math.ceil(activity.bars.length / 5) === 0 || index === activity.bars.length - 1 ? dayLabel(activityRange === "month" ? item.start : item.end) : "\u00a0"}</span>
              </div>
            ))}
            </div>
          </div>
        ) : (
          <div className="wallet-activity-state" role={activityStatus === "error" || activityStatus === "incomplete" ? "alert" : "status"}>
            {activityStatus === "loading" && <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin text-yellow-300" />}
            <p>{t(`walletPage.activityStates.${activityStatus}`)}</p>
            {(activityStatus === "error" || activityStatus === "incomplete") && (
              <button type="button" onClick={() => setRetry((value) => value + 1)} className="text-yellow-300 underline underline-offset-4">{t('walletPage.retryActivity')}</button>
            )}
          </div>
        )}
      </section>

      <div className="mt-6 grid grid-cols-2 gap-3 border-t border-white/5 pt-5">
        <AnalyticsMetric label={t("walletPage.lifetimeSpent")} value={displayMoney(wallet?.totalSpent)} />
        <AnalyticsMetric label={t("walletPage.lifetimeTopUp")} value={displayMoney(wallet?.totalTopUp)} />
      </div>
    </div>
  );
}

function AnalyticsMetric({ label, value }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-gray-500">
        {label}
      </p>
      <p className="mt-1 text-sm font-black text-white"><AnimatedNumber value={value} /></p>
    </div>
  );
}

function VerificationOverlay() {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-md">
      <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-[28px] border border-white/10 bg-[#1A1A1A] p-8 text-center shadow-2xl">
        <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-[#DCA11D] text-black shadow-lg shadow-yellow-500/20">
          <Zap className="h-8 w-8" />
        </div>
        <div>
          <h3 className="text-lg font-black">Verifying payment</h3>
          <p className="mt-1 text-sm text-gray-400">
            Please wait while payOS confirms your top-up.
          </p>
        </div>
        <Loader2 className="h-5 w-5 animate-spin text-yellow-300" />
      </div>
    </div>
  );
}

function TopUpModal({ wallet, onClose, onStartPolling, onPolicyRequired }) {
  const { t } = useLanguage();
  const [amount, setAmount] = useState(String(MIN_TOP_UP));
  const [loading, setLoading] = useState(false);
  const numericAmount = Number(amount || 0);

  const handleTopUp = async () => {
    if (!numericAmount || numericAmount < MIN_TOP_UP) {
      alert(`Minimum top-up is ${formatMoney(MIN_TOP_UP)}`);
      return;
    }

    setLoading(true);
    try {
      const res = await createTopUpUrl(numericAmount);
      if (res.status === 401) {
        clearAuthSession();
        window.location.href = "/login";
        return;
      }

      if (res.ok && res.data?.data?.checkoutUrl) {
        onStartPolling(res.data.data.orderCode);
        window.location.href = res.data.data.checkoutUrl;
        return;
      }

      if (isPolicyAcceptanceRequired(res.data)) {
        onPolicyRequired?.(extractMissingPolicies(res.data));
        return;
      }

      alert(res.data?.message || "Unable to create top-up session");
    } catch (err) {
      console.error(err);
      alert("Cannot connect to the server. Please check that the backend is running.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-lg">
      <div className="wallet-topup-modal relative w-full max-w-md overflow-hidden rounded-[28px] border border-white/10 bg-[#111111] text-white shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full text-white/45 transition hover:bg-white/5 hover:text-yellow-200"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="p-5 sm:p-7">
          <div className="flex items-center gap-3 pr-8">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-yellow-500/20 bg-yellow-500/[0.06] text-[#E5C36B]">
              <Wallet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold tracking-tight sm:text-xl">
                {t('walletPage.topUp')}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-gray-400">
                {t('walletPage.checkoutDescription')}
              </p>
            </div>
          </div>

          <div className="mt-7">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#C7AF76]">
              {t('walletPage.amount')}
            </p>
            <div className="wallet-topup-amount mt-2 flex items-baseline gap-3 border-b border-yellow-500/30 pb-3 transition-colors focus-within:border-yellow-300">
              <input
                value={amount}
                onChange={(event) =>
                  setAmount(event.target.value.replace(/[^0-9]/g, ""))
                }
                className="w-full min-w-0 flex-1 bg-transparent text-3xl font-semibold tracking-tight text-[#F5E6BC] outline-none placeholder:text-white/20 sm:text-4xl"
                placeholder="0"
                inputMode="numeric"
              />
              <span className="shrink-0 text-sm font-semibold tracking-wider text-[#C7AF76]">VND</span>
            </div>
            <p className="mt-2 text-xs font-medium text-gray-500">
              {t('walletPage.currentBalance')}: {formatMoney(wallet?.balance)}
            </p>
          </div>

          <div className="mt-4 grid grid-cols-4 gap-2">
            {QUICK_AMOUNTS.map((quickAmount) => (
              <button
                key={quickAmount}
                type="button"
                onClick={() => setAmount(String(quickAmount))}
                className={`min-w-0 rounded-lg border py-2.5 text-xs font-bold transition ${
                  numericAmount === quickAmount
                    ? "border-[#D8B652] bg-[#D8B652] text-[#17130A]"
                    : "border-white/10 bg-transparent text-white/65 hover:border-yellow-500/30 hover:text-yellow-200"
                }`}
              >
                {quickAmount / 1000}k
              </button>
            ))}
          </div>

          <div className="mt-6 border-y border-white/10 py-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center text-[#C7AF76]">
                <CreditCard className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-black">payOS checkout</p>
                <p className="mt-0.5 text-xs font-medium text-gray-400">
                  {t('walletPage.checkoutMethods')}
                </p>
              </div>
              <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-yellow-500/10 text-[#D8B652]">
                <Check className="h-4 w-4" />
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={handleTopUp}
            className="wallet-topup-confirm mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-3 py-3 text-sm font-bold text-[#211A0B] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {loading ? t("walletPage.processing") : `${t("walletPage.confirmTopUp")} - ${formatMoney(numericAmount)}`}
          </button>

          <p className="mt-4 flex items-center justify-center gap-2 text-center text-xs font-medium text-gray-500">
            <Shield className="h-4 w-4" />
            {t('walletPage.secureCheckout')}
          </p>
        </div>
      </div>
    </div>
  );
}

function Toast({ toast, onClose }) {
  const tone =
    toast.type === "success"
      ? "border-emerald-500/20 bg-emerald-500 text-white"
      : toast.type === "error"
        ? "border-rose-500/20 bg-rose-500 text-white"
        : "border-amber-500/20 bg-amber-400 text-black";

  return (
    <div
      className={`fixed bottom-6 right-6 z-[100] flex max-w-sm items-center gap-3 rounded-2xl border px-5 py-4 text-sm font-bold shadow-2xl ${tone}`}
    >
      <Zap className="h-5 w-5 shrink-0" />
      <span>{toast.message}</span>
      <button
        type="button"
        onClick={onClose}
        className="ml-2 rounded-lg p-1 transition hover:bg-black/10"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
