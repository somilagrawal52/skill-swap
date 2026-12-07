import { useState, useEffect, useCallback } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  getPaymentConfig,
  getWalletHistory,
  createPaymentCheckout,
  verifyPaymentSession,
} from "../services/api";
import {
  Coins,
  CreditCard,
  ShieldCheck,
  Sparkles,
  Check,
  Crown,
  Receipt,
  ArrowUpRight,
  ArrowDownRight,
  X,
  Lock,
  Printer,
  AlertCircle,
  CheckCircle2,
  Wallet,
  Zap,
} from "lucide-react";

const Credits = () => {
  const { user, refreshUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [packages, setPackages] = useState([]);
  const [providers, setProviders] = useState({});
  const [selectedProvider, setSelectedProvider] = useState("auto");
  const [wallet, setWallet] = useState({
    credits: user?.credits ?? 0,
    isProMember: Boolean(user?.isProMember),
    badges: user?.badges || [],
    totalSpentUsd: 0,
    totalPurchasedCredits: 0,
    totalSwapCreditsEarned: 0,
  });
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [checkoutLoadingId, setCheckoutLoadingId] = useState(null);

  const [toast, setToast] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // Interactive Sandbox Hosted Checkout Modal state
  const [sandboxModal, setSandboxModal] = useState(null); // { transactionId, sessionId, package, receiptNumber }
  const [sandboxMethod, setSandboxMethod] = useState("Visa •••• 4242");
  const [processingSandbox, setProcessingSandbox] = useState(false);

  // Printable Receipt Modal state
  const [receiptModalTx, setReceiptModalTx] = useState(null);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 6000);
  };

  const loadWalletAndConfig = useCallback(async () => {
    try {
      setLoading(true);
      const [cfgRes, histRes] = await Promise.all([
        getPaymentConfig(),
        getWalletHistory(),
      ]);
      setPackages(cfgRes.data.packages || []);
      setProviders(cfgRes.data.providers || {});
      setSelectedProvider(cfgRes.data.defaultProvider || "sandbox");
      if (histRes.data.wallet) setWallet(histRes.data.wallet);
      setTransactions(histRes.data.transactions || []);
    } catch (err) {
      setErrorMsg(err.response?.data?.msg || "Failed to load wallet details.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWalletAndConfig();
  }, [loadWalletAndConfig]);

  // Handle redirect return from Stripe / LemonSqueezy checkout
  useEffect(() => {
    const status = searchParams.get("checkout");
    const transactionId = searchParams.get("transactionId");
    const sessionId = searchParams.get("session_id");

    if (!status) return;

    const cleanParams = () => {
      searchParams.delete("checkout");
      searchParams.delete("transactionId");
      searchParams.delete("session_id");
      setSearchParams(searchParams, { replace: true });
    };

    if (status === "cancelled") {
      setErrorMsg("Checkout was cancelled. No charges were made.");
      cleanParams();
      return;
    }

    if (status === "success" && (transactionId || sessionId)) {
      verifyPaymentSession({ transactionId, sessionId })
        .then(async ({ data }) => {
          await refreshUser();
          await loadWalletAndConfig();
          showToast(
            data.transaction
              ? `Payment verified! +${data.transaction.creditsDelta} Skill Credits added to your wallet.`
              : "Payment verified successfully!"
          );
        })
        .catch((err) => {
          setErrorMsg(err.response?.data?.msg || "Payment confirmation pending webhook sync.");
        })
        .finally(() => cleanParams());
    }
  }, [searchParams, setSearchParams, refreshUser, loadWalletAndConfig]);

  const handleStartPurchase = async (pkg) => {
    setErrorMsg("");
    try {
      setCheckoutLoadingId(pkg.id);
      const { data } = await createPaymentCheckout(pkg.id, selectedProvider);

      if (data.checkoutUrl) {
        // Redirect to hosted Stripe or LemonSqueezy checkout URL
        window.location.href = data.checkoutUrl;
        return;
      }

      // Open Interactive Hosted Sandbox Checkout
      setSandboxModal({
        transactionId: data.transactionId,
        sessionId: data.sessionId,
        receiptNumber: data.receiptNumber,
        package: data.package || pkg,
      });
    } catch (err) {
      setErrorMsg(err.response?.data?.msg || "Unable to initiate checkout right now.");
    } finally {
      setCheckoutLoadingId(null);
    }
  };

  const handleSandboxAuthorize = async (simulateResult = "paid") => {
    if (!sandboxModal) return;
    try {
      setProcessingSandbox(true);
      const { data } = await verifyPaymentSession({
        transactionId: sandboxModal.transactionId,
        sessionId: sandboxModal.sessionId,
        simulateResult,
        paymentMethodLabel: sandboxMethod,
      });

      setSandboxModal(null);
      await refreshUser();
      await loadWalletAndConfig();

      if (simulateResult === "cancel") {
        setErrorMsg("Sandbox checkout cancelled — order marked cancelled.");
      } else {
        showToast(
          `Payment approved! +${data.transaction?.creditsDelta} Skill Credits credited (${data.transaction?.receiptNumber}).`
        );
        if (data.transaction) {
          setReceiptModalTx(data.transaction);
        }
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.msg || "Sandbox payment failed.");
    } finally {
      setProcessingSandbox(false);
    }
  };

  const activeProvidersList = Object.entries(providers).filter(([, v]) => v?.enabled);

  return (
    <div className="min-h-screen bg-slate-50 py-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-bold uppercase tracking-wider mb-2">
              <Wallet className="w-3.5 h-3.5" />
              <span>SkillCoin Credit Wallet & Pro Pass</span>
            </div>
            <h1 className="text-3xl font-black text-slate-900 tracking-tight">
              Skill Credits & Instant Top-Ups
            </h1>
            <p className="mt-1 text-sm text-slate-600 max-w-2xl">
              Earn free credits by mentoring peers, or purchase instant Skill Credit packs via Stripe, LemonSqueezy, or Card/Wallet checkout when you want to learn right away.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              to="/explore"
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-sm transition"
            >
              Browse Mentors
            </Link>
            <Link
              to="/dashboard"
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-sm transition"
            >
              Dashboard
            </Link>
          </div>
        </div>

        {/* Feedback Banners */}
        {toast && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center gap-2.5 text-xs text-emerald-900 shadow-sm">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span className="font-bold">{toast}</span>
          </div>
        )}
        {errorMsg && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between gap-2 text-xs text-rose-800 shadow-sm">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
              <span className="font-semibold">{errorMsg}</span>
            </div>
            <button onClick={() => setErrorMsg("")} className="text-rose-500 hover:text-rose-700">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Wallet Stats Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-gradient-to-br from-slate-900 to-indigo-950 text-white p-5 rounded-3xl shadow-md">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase text-indigo-200">Available Balance</span>
              {wallet.isProMember ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black uppercase">
                  <Crown className="w-3 h-3" /> Pro
                </span>
              ) : (
                <Coins className="w-5 h-5 text-amber-400" />
              )}
            </div>
            <p className="text-3xl font-black">🪙 {wallet.credits}</p>
            <p className="text-[11px] text-indigo-200 mt-1">
              1 Credit = 1 full 1-on-1 mentorship session
            </p>
          </div>

          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-500 uppercase">Earned By Teaching</span>
              <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center">
                <Sparkles className="w-4 h-4" />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900">+{wallet.totalSwapCreditsEarned}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Logged from completed swaps</p>
          </div>

          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-500 uppercase">Purchased Credits</span>
              <div className="w-8 h-8 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
                <Zap className="w-4 h-4" />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900">{wallet.totalPurchasedCredits}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Instant credit top-ups</p>
          </div>

          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-500 uppercase">Total Billed</span>
              <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center">
                <CreditCard className="w-4 h-4" />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900">${wallet.totalSpentUsd.toFixed(2)}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Verified receipts archived</p>
          </div>
        </div>

        {/* Gateway Selector Strip */}
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-700">
            <ShieldCheck className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>
              <strong>Checkout Gateway:</strong> Server-authoritative pricing & idempotent webhook fulfillment.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeProvidersList.map(([key, info]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedProvider(key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                  selectedProvider === key
                    ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                {info.label}
              </button>
            ))}
          </div>
        </div>

        {/* Credit Packs Pricing Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {packages.map((pkg) => {
            const perCredit = (pkg.priceUsd / pkg.credits).toFixed(2);
            const isLoadingThis = checkoutLoadingId === pkg.id;

            return (
              <div
                key={pkg.id}
                className={`relative rounded-3xl p-6 flex flex-col justify-between transition ${
                  pkg.popular
                    ? "bg-white border-2 border-indigo-600 shadow-xl shadow-indigo-100"
                    : pkg.grantsPro
                    ? "bg-gradient-to-b from-amber-50/50 via-white to-white border-2 border-amber-300 shadow-md"
                    : "bg-white border border-slate-200 shadow-sm"
                }`}
              >
                {pkg.popular && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-indigo-600 text-white text-[10px] font-black uppercase tracking-wider shadow">
                    Most Popular
                  </span>
                )}
                {pkg.grantsPro && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-amber-500 text-slate-950 text-[10px] font-black uppercase tracking-wider shadow flex items-center gap-1">
                    <Crown className="w-3 h-3" /> Best Value + Pro
                  </span>
                )}

                <div>
                  <div className="flex items-center justify-between mb-3 pt-1">
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                      {pkg.name}
                    </span>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      ${perCredit} / credit
                    </span>
                  </div>

                  <div className="flex items-baseline gap-2 mb-2">
                    <span className="text-4xl font-black text-slate-900">${pkg.priceUsd}</span>
                    <span className="text-xs font-bold text-slate-400 uppercase">{pkg.currency}</span>
                  </div>

                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-black mb-4">
                    <span>🪙 {pkg.credits} Skill Credits</span>
                    {pkg.bonusCredits > 0 && (
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded-full">
                        +{pkg.bonusCredits} Bonus
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed mb-5">
                    {pkg.description}
                  </p>

                  <ul className="space-y-2.5 mb-6">
                    {pkg.features?.map((feat) => (
                      <li key={feat} className="flex items-start gap-2 text-xs text-slate-700">
                        <Check className="w-4 h-4 text-emerald-500 flex-shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => handleStartPurchase(pkg)}
                  disabled={Boolean(checkoutLoadingId)}
                  className={`w-full py-3 rounded-2xl text-xs font-black transition flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 ${
                    pkg.popular
                      ? "bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-200"
                      : pkg.grantsPro
                      ? "bg-amber-500 hover:bg-amber-600 text-slate-950"
                      : "bg-slate-900 hover:bg-slate-800 text-white"
                  }`}
                >
                  <CreditCard className="w-4 h-4" />
                  <span>
                    {isLoadingThis
                      ? "Initializing Checkout..."
                      : `Buy ${pkg.credits} Credits — $${pkg.priceUsd}`}
                  </span>
                </button>
              </div>
            );
          })}
        </div>

        {/* Transaction & Ledger History */}
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-indigo-600" />
              <h2 className="text-sm font-black text-slate-900">
                Credit Ledger & Purchase Receipts ({transactions.length})
              </h2>
            </div>
            <span className="text-[11px] text-slate-400">
              All credit movements and verified payments
            </span>
          </div>

          {loading ? (
            <div className="py-14 text-center">
              <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
              <p className="text-xs text-slate-500">Loading ledger...</p>
            </div>
          ) : transactions.length === 0 ? (
            <div className="py-14 text-center text-xs text-slate-400">
              No transactions yet. Top up credits above or complete a barter swap to build your ledger!
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                    <th className="px-6 py-3">Date</th>
                    <th className="px-6 py-3">Activity / Package</th>
                    <th className="px-6 py-3">Credits</th>
                    <th className="px-6 py-3">Amount</th>
                    <th className="px-6 py-3">Method</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3 text-right">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {transactions.map((tx) => {
                    const isPositive = tx.creditsDelta >= 0;
                    return (
                      <tr key={tx._id} className="hover:bg-slate-50/70 transition">
                        <td className="px-6 py-3.5 text-slate-500 whitespace-nowrap">
                          {new Date(tx.paidAt || tx.createdAt).toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })}
                        </td>
                        <td className="px-6 py-3.5">
                          <p className="font-bold text-slate-900">{tx.packageName}</p>
                          <p className="text-[11px] text-slate-400 font-mono">{tx.receiptNumber}</p>
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-0.5 font-black ${
                              isPositive ? "text-emerald-600" : "text-rose-600"
                            }`}
                          >
                            {isPositive ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDownRight className="w-3.5 h-3.5" />
                            )}
                            {isPositive ? `+${tx.creditsDelta}` : tx.creditsDelta}
                          </span>
                        </td>
                        <td className="px-6 py-3.5 font-semibold text-slate-800 whitespace-nowrap">
                          {tx.amountCents > 0 ? `$${(tx.amountCents / 100).toFixed(2)}` : "Karma / Free"}
                        </td>
                        <td className="px-6 py-3.5 text-slate-600 capitalize whitespace-nowrap">
                          {tx.paymentMethodLabel || tx.provider}
                        </td>
                        <td className="px-6 py-3.5 whitespace-nowrap">
                          <span
                            className={`text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full ${
                              tx.status === "paid"
                                ? "bg-emerald-100 text-emerald-800"
                                : tx.status === "pending"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {tx.status}
                          </span>
                        </td>
                        <td className="px-6 py-3.5 text-right whitespace-nowrap">
                          {tx.status === "paid" && tx.transactionType === "purchase" ? (
                            <button
                              type="button"
                              onClick={() => setReceiptModalTx(tx)}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] transition"
                            >
                              <Receipt className="w-3 h-3" />
                              <span>View</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-300">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ================= HOSTED SANDBOX CHECKOUT MODAL ================= */}
      {sandboxModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="bg-slate-900 text-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-emerald-400" />
                <div>
                  <h3 className="text-sm font-black">SkillSwap Secure Checkout (Sandbox)</h3>
                  <p className="text-[10px] text-slate-400 font-mono">
                    Order: {sandboxModal.receiptNumber}
                  </p>
                </div>
              </div>
              <button
                onClick={() => handleSandboxAuthorize("cancel")}
                disabled={processingSandbox}
                className="p-1 rounded-full hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-slate-900">
                    {sandboxModal.package?.name}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    🪙 +{sandboxModal.package?.credits} Skill Credits
                    {sandboxModal.package?.grantsPro ? " + Pro Pass" : ""}
                  </p>
                </div>
                <span className="text-xl font-black text-slate-900">
                  ${sandboxModal.package?.priceUsd}.00
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-2">
                  Choose Test Payment Method
                </label>
                <div className="space-y-2">
                  {[
                    "Visa •••• 4242 (Test Card)",
                    "Apple Pay Express (Demo)",
                    "Google Pay Wallet (Demo)",
                  ].map((method) => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => setSandboxMethod(method)}
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-left text-xs font-bold flex items-center justify-between transition ${
                        sandboxMethod === method
                          ? "border-indigo-600 bg-indigo-50 text-indigo-900"
                          : "border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <span>{method}</span>
                      {sandboxMethod === method && (
                        <Check className="w-4 h-4 text-indigo-600" />
                      )}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                <strong>Testnet Notice:</strong> Running in instant sandbox mode because live Stripe / LemonSqueezy keys are not configured. No real card is charged.
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => handleSandboxAuthorize("paid")}
                  disabled={processingSandbox}
                  className="w-full py-3 rounded-xl text-xs font-black text-white bg-emerald-600 hover:bg-emerald-700 shadow-md transition disabled:opacity-50"
                >
                  {processingSandbox
                    ? "Authorizing Payment..."
                    : `Pay $${sandboxModal.package?.priceUsd}.00 & Credit Wallet`}
                </button>
                <button
                  type="button"
                  onClick={() => handleSandboxAuthorize("cancel")}
                  disabled={processingSandbox}
                  className="w-full py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition"
                >
                  Cancel Checkout
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= PRINTABLE RECEIPT MODAL ================= */}
      {receiptModalTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-6 space-y-5">
              <div className="flex items-start justify-between border-b border-slate-200 pb-4">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-widest text-indigo-600">
                    SkillSwap Payment Receipt
                  </span>
                  <h3 className="text-lg font-black text-slate-900 mt-0.5">
                    {receiptModalTx.receiptNumber}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Paid on {new Date(receiptModalTx.paidAt || receiptModalTx.createdAt).toLocaleString()}
                  </p>
                </div>
                <button
                  onClick={() => setReceiptModalTx(null)}
                  className="p-1.5 rounded-full hover:bg-slate-100 print:hidden"
                >
                  <X className="w-4 h-4 text-slate-500" />
                </button>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Account</span>
                  <span className="font-bold text-slate-900">{user?.name} ({user?.email})</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Item</span>
                  <span className="font-bold text-slate-900">{receiptModalTx.packageName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Credits Credited</span>
                  <span className="font-bold text-emerald-700">+{receiptModalTx.creditsDelta} Credits</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Payment Method</span>
                  <span className="font-semibold text-slate-800">
                    {receiptModalTx.paymentMethodLabel || receiptModalTx.provider}
                  </span>
                </div>
                {receiptModalTx.gatewayReference && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Gateway Ref</span>
                    <span className="font-mono text-[11px] text-slate-600">
                      {receiptModalTx.gatewayReference}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-3 border-t border-slate-200 text-sm">
                  <span className="font-bold text-slate-900">Total Paid</span>
                  <span className="font-black text-slate-900">
                    ${((receiptModalTx.amountCents || 0) / 100).toFixed(2)} {receiptModalTx.currency}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 flex items-center gap-1.5 transition"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Receipt</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReceiptModalTx(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Credits;
