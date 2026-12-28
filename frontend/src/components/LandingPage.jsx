import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Lock,
  ShieldCheck,
  Store,
  TrendingUp,
  Truck,
  X,
} from 'lucide-react';
import { api, setStoredToken } from '../api';
import { PaperBurnOverlay } from './TransitionEffects';

const USER_GROUPS = [
  {
    icon: Store,
    badge: 'A. Retail Shops',
    title: 'Kirana, Medical, Electronics & Retail Stores',
    points: [
      'Record daily shop sales or upload POS/Excel sheets in seconds',
      'See which items sell fastest and get alerts before shelves go empty',
      'Spot sudden drops in profit or unusual billing discounts',
    ],
    accent: 'border-amber-500/30 bg-amber-500/5',
  },
  {
    icon: Truck,
    badge: 'B. Distributors',
    title: 'Wholesale & Regional Distributors',
    points: [
      'Predict next 14 to 90 days of stock demand by product and region',
      'Know exact reorder quantities based on supplier delivery days',
      'Find slow-moving stock sitting in your godown tying up cash',
    ],
    accent: 'border-emerald-500/30 bg-emerald-500/5',
  },
  {
    icon: Building2,
    badge: 'C. SMEs',
    title: 'Small & Medium Businesses',
    points: [
      'Add, edit, or delete sales records anytime (full CRUD ledger)',
      'Generate clear 1-click Owner Management Reports in PDF/Markdown',
      'Ask simple business questions & export directly to Power BI',
    ],
    accent: 'border-cyan-500/30 bg-cyan-500/5',
  },
];

const SIMPLE_FEATURES = [
  {
    icon: FileSpreadsheet,
    title: '1. Add or Upload Your Sales',
    desc: 'Enter sales manually one by one or upload any Excel/CSV file from your shop or billing software.',
    color: 'text-amber-300 bg-amber-500/10 border-amber-500/25',
  },
  {
    icon: TrendingUp,
    title: '2. Predict Future Demand',
    desc: 'Automatically estimates how many units you will sell next month and when to place supplier orders.',
    color: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25',
  },
  {
    icon: AlertTriangle,
    title: '3. Catch Unusual Alerts',
    desc: 'Flags sudden sales spikes, low-stock warnings, slow-moving items, and unexpected profit drops.',
    color: 'text-rose-300 bg-rose-500/10 border-rose-500/25',
  },
  {
    icon: FileText,
    title: '4. One-Click Owner Report',
    desc: 'Get an easy-to-read business summary report you can print or save as PDF for partners and banks.',
    color: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/25',
  },
];

export default function LandingPage({ onAuthSuccess, liveBg = true, onToggleLiveBg }) {
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState('signup'); // 'signup' | 'signin'
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [burningOut, setBurningOut] = useState(false);
  const [pendingUser, setPendingUser] = useState(null);

  // Form fields
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [businessType, setBusinessType] = useState('Retail Shop');
  const [currencySymbol, setCurrencySymbol] = useState('₹');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const openAuth = (mode) => {
    setAuthMode(mode);
    setError('');
    setAuthModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      let res;
      if (authMode === 'signup') {
        res = await api.signup({
          full_name: fullName,
          email,
          company_name: companyName,
          business_type: businessType,
          password,
          currency_symbol: currencySymbol,
          seed_sample: false, // Always start with a 100% fresh blank workspace
        });
      } else {
        res = await api.login({ email, password });
      }
      setStoredToken(res.token);
      setPendingUser(res.user);
      setBurningOut(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen relative z-10 text-slate-100 flex flex-col">
      <PaperBurnOverlay
        active={burningOut}
        onComplete={() => {
          if (pendingUser) {
            onAuthSuccess(pendingUser);
          }
        }}
      />
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-amber-500/20 bg-slate-950/75 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-amber-300 via-amber-400 to-yellow-600 flex items-center justify-center shadow-lg shadow-amber-500/25 text-slate-950 font-extrabold text-xl">
              ₹
            </div>
            <div>
              <div className="text-base font-bold tracking-tight text-white">Laxmi InsightFlow AI</div>
              <div className="text-[10px] font-medium text-amber-300 uppercase tracking-wider">
                For Retail Shops • Distributors • SMEs
              </div>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-slate-300">
            <a href="#who-is-it-for" className="hover:text-amber-300 transition">
              Who It&apos;s For
            </a>
            <a href="#how-it-works" className="hover:text-amber-300 transition">
              How It Works
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            {onToggleLiveBg && (
              <button
                onClick={onToggleLiveBg}
                title="Toggle Floating Golden ₹ Background"
                className={`hidden sm:inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-medium transition cursor-pointer ${
                  liveBg
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    : 'border-slate-800 bg-slate-900/70 text-slate-400'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${liveBg ? 'bg-amber-400 animate-pulse' : 'bg-slate-600'}`} />
                Live ₹ BG
              </button>
            )}
            <button
              onClick={() => openAuth('signin')}
              className="rounded-lg border border-slate-700 bg-slate-950/70 hover:border-amber-400/60 px-4 py-2 text-xs font-semibold text-slate-100 transition cursor-pointer"
            >
              Sign In
            </button>
            <button
              onClick={() => openAuth('signup')}
              className="rounded-lg bg-gradient-to-r from-amber-300 via-amber-400 to-yellow-500 hover:from-amber-200 hover:to-yellow-400 px-4 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-amber-500/20 transition cursor-pointer"
            >
              Create Account
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-slate-800/70">
        <div className="max-w-7xl mx-auto px-6 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3.5 py-1 text-xs font-medium text-amber-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              Built Simply for Indian &amp; Global Retail Shops, Distributors &amp; SMEs
            </div>

            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.15]">
              Know What Will Sell Tomorrow,{' '}
              <span className="bg-gradient-to-r from-amber-200 via-amber-400 to-yellow-300 bg-clip-text text-transparent">
                Protect Every Rupee of Profit
              </span>
            </h1>

            <p className="text-base text-slate-300 leading-relaxed max-w-2xl">
              No complicated dashboards or data-science jargon. Create your private account, add your daily sales or
              upload an Excel/CSV file, and immediately get future demand predictions, stock alerts, and simple owner
              reports.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                onClick={() => openAuth('signup')}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-yellow-500 hover:from-amber-200 hover:to-yellow-400 px-6 py-3.5 text-sm font-bold text-slate-950 shadow-xl shadow-amber-500/20 transition cursor-pointer"
              >
                New User? Create Account
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                onClick={() => openAuth('signin')}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/80 hover:border-amber-400/50 hover:bg-slate-800 px-6 py-3.5 text-sm font-semibold text-white transition cursor-pointer"
              >
                <Lock className="h-4 w-4 text-amber-300" />
                Existing User? Sign In
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-2 text-xs text-slate-300">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Starts 100% Blank &amp; Private
              </span>
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Full Add / Edit / Delete Sales (CRUD)
              </span>
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Local SQL Credential Storage
              </span>
            </div>
          </div>

          {/* Clean Interactive Onboarding Card (Zero Fake Numbers) */}
          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-amber-500/25 bg-slate-900/75 backdrop-blur-md p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <div className="text-sm font-bold text-white">Your Private Business Workspace</div>
                  <div className="text-xs text-slate-400">Everything starts clean — only your real data</div>
                </div>
                <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
                  FRESH ACCOUNT
                </span>
              </div>

              <div className="space-y-3">
                {[
                  {
                    num: '1',
                    title: 'Create Account or Sign In',
                    text: 'Your login details are saved securely in local SQL with salted password hashing.',
                  },
                  {
                    num: '2',
                    title: 'Enter or Upload Your Sales',
                    text: 'Type sales one by one, edit/delete rows anytime, or upload Excel/CSV.',
                  },
                  {
                    num: '3',
                    title: 'Predict Demand & Catch Alerts',
                    text: 'Get next-month sales estimates, low-stock warnings & printable reports.',
                  },
                ].map((step) => (
                  <div
                    key={step.num}
                    className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5"
                  >
                    <div className="h-7 w-7 shrink-0 rounded-lg bg-amber-400/20 border border-amber-400/30 text-amber-300 font-bold text-xs flex items-center justify-center">
                      {step.num}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-white">{step.title}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{step.text}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Who It's For */}
      <section id="who-is-it-for" className="max-w-7xl mx-auto px-6 py-14">
        <div className="text-center max-w-2xl mx-auto mb-10">
          <h2 className="text-2xl sm:text-3xl font-bold text-white">Designed Specifically for Your Business</h2>
          <p className="text-sm text-slate-400 mt-2">
            Simple screens and clear rupee metrics tailored to everyday retail, distribution, and SME workflows.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {USER_GROUPS.map((grp, idx) => {
            const Icon = grp.icon;
            return (
              <div
                key={idx}
                className={`rounded-2xl border p-6 space-y-4 backdrop-blur-md ${grp.accent}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300">{grp.badge}</span>
                  <Icon className="h-5 w-5 text-amber-300" />
                </div>
                <h3 className="text-base font-bold text-white">{grp.title}</h3>
                <ul className="space-y-2.5">
                  {grp.points.map((pt, pIdx) => (
                    <li key={pIdx} className="flex items-start gap-2 text-xs text-slate-300 leading-relaxed">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="border-t border-slate-800/70 bg-slate-900/30 backdrop-blur-sm py-14">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center mb-10">
            <h2 className="text-2xl font-bold text-white">4 Simple Things You Can Do Every Day</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {SIMPLE_FEATURES.map((f, idx) => {
              const Icon = f.icon;
              return (
                <div key={idx} className="rounded-xl border border-slate-800 bg-slate-950/75 p-5 space-y-3">
                  <div className={`h-10 w-10 rounded-lg border flex items-center justify-center ${f.color}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-white">{f.title}</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">{f.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto border-t border-slate-800/70 bg-slate-950/75 backdrop-blur-md py-6 px-6">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
          <div>
            <strong className="text-amber-300">Laxmi InsightFlow AI</strong> — Smart BI for Retail Shops, Distributors &amp; SMEs
          </div>
          <div className="flex items-center gap-4">
            <button onClick={() => openAuth('signin')} className="hover:text-white cursor-pointer">
              Sign In
            </button>
            <button onClick={() => openAuth('signup')} className="text-amber-300 hover:text-amber-200 font-semibold cursor-pointer">
              Create Account
            </button>
          </div>
        </div>
      </footer>

      {/* Auth Modal (Create Account / Sign In) */}
      {authModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-amber-500/30 bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-amber-400" />
                <span className="text-sm font-semibold text-white">
                  {authMode === 'signup' ? 'Create Your Business Account' : 'Sign In to Laxmi InsightFlow AI'}
                </span>
              </div>
              <button
                onClick={() => setAuthModalOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 border-b border-slate-800 bg-slate-950/60 p-1 m-4 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signup');
                  setError('');
                }}
                className={`py-2 text-xs font-bold rounded-lg transition cursor-pointer ${
                  authMode === 'signup' ? 'bg-amber-400 text-slate-950 shadow' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                New User (Sign Up)
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setError('');
                }}
                className={`py-2 text-xs font-bold rounded-lg transition cursor-pointer ${
                  authMode === 'signin' ? 'bg-slate-800 text-white shadow' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Old User (Sign In)
              </button>
            </div>

            <form onSubmit={handleSubmit} className="px-6 pb-6 space-y-3.5">
              {error && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}

              {authMode === 'signup' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Your Full Name</label>
                      <input
                        required
                        type="text"
                        placeholder="e.g. Rajesh Patel"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Shop / Business Name</label>
                      <input
                        required
                        type="text"
                        placeholder="e.g. Laxmi Traders"
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Business Type</label>
                      <select
                        value={businessType}
                        onChange={(e) => setBusinessType(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                      >
                        <option value="Retail Shop">Retail Shop</option>
                        <option value="Distributor">Distributor / Wholesaler</option>
                        <option value="SME">SME (Small &amp; Medium Business)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Currency</label>
                      <select
                        value={currencySymbol}
                        onChange={(e) => setCurrencySymbol(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                      >
                        <option value="₹">₹ INR (Rupees)</option>
                        <option value="$">$ USD</option>
                        <option value="€">€ EUR</option>
                        <option value="£">£ GBP</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Email Address</label>
                <input
                  required
                  type="email"
                  placeholder="you@yourbusiness.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Password</label>
                <div className="relative">
                  <input
                    required
                    minLength={6}
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Minimum 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 text-xs text-white focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="rounded-lg bg-slate-950/70 border border-slate-800 px-3 py-2 text-[11px] text-slate-400">
                Credentials are stored securely in your local SQL database with salted PBKDF2 encryption. Your new
                account starts completely blank for your own data.
              </div>

              <button
                type="submit"
                disabled={loading || burningOut}
                className="w-full rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-yellow-500 hover:from-amber-200 hover:to-yellow-400 disabled:opacity-50 py-2.5 text-xs font-bold text-slate-950 transition cursor-pointer"
              >
                {loading
                  ? authMode === 'signup'
                    ? 'Creating Your Clean Workspace...'
                    : 'Checking Credentials...'
                  : authMode === 'signup'
                    ? 'Create Account & Start'
                    : 'Sign In to My Business'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
