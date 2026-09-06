import { useState } from 'react';
import { CircleDot, Mail, Lock, Loader2, Eye, EyeOff, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { Moon, Sun } from 'lucide-react';

type Mode = 'login' | 'signup' | 'forgot' | 'reset' | 'success';

export function AuthPage({ initialMode, onRecoveryDone }: { initialMode?: Mode; onRecoveryDone?: () => void }) {
  const { signIn, signUp, resetPasswordForEmail, updatePassword } = useAuth();
  const { t } = useI18n();
  const { theme, toggle } = useTheme();
  const [mode, setMode] = useState<Mode>(initialMode ?? 'signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const fn = mode === 'login' ? signIn : signUp;
    const { error: err } = await fn(email.trim(), password);
    setLoading(false);
    if (err) {
      setError(err === 'invalid' ? t('auth.invalid') : err === 'exists' ? t('auth.exists') : err);
    }
  }

  async function submitForgot(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { error: err } = await resetPasswordForEmail(email.trim());
    setLoading(false);
    if (err) {
      setError(t('auth.recoveryError'));
    } else {
      setMode('success');
    }
  }

  async function submitReset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 6) {
      setError(t('auth.passwordTooShort'));
      return;
    }
    if (password !== confirmPassword) {
      setError(t('auth.passwordMismatch'));
      return;
    }
    setLoading(true);
    const { error: err } = await updatePassword(password);
    setLoading(false);
    if (err) {
      const lower = err.toLowerCase();
      if (lower.includes('expired') || lower.includes('invalid') || lower.includes('token') || lower.includes('session') || lower.includes('not found')) {
        setError(t('auth.linkExpired'));
      } else {
        setError(t('auth.recoveryError'));
      }
    } else {
      if (window.location.hash) {
        const cleanUrl = window.location.origin + window.location.pathname;
        window.history.replaceState(null, '', cleanUrl);
      }
      setPassword('');
      setConfirmPassword('');
      setMode('success');
      if (onRecoveryDone) onRecoveryDone();
    }
  }

  const isRecovery = mode === 'forgot' || mode === 'reset' || mode === 'success';

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <button onClick={toggle} className="btn-ghost fixed right-4 top-4 p-2.5">
        {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
      </button>
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-900 text-white dark:bg-emerald-500 dark:text-slate-950">
            <CircleDot className="h-7 w-7" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">{t('app.name')}</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('app.tagline')}</p>
          </div>
        </div>

        <div className="card p-6">
          {mode === 'success' ? (
            <div className="flex flex-col items-center gap-4 py-4 text-center">
              <CheckCircle2 className="h-12 w-12 text-emerald-500" />
              <p className="text-sm text-slate-600 dark:text-slate-300">{t('auth.passwordChanged')}</p>
              <button
                className="btn-primary w-full"
                onClick={() => {
                  setMode('login');
                  setEmail('');
                  setError(null);
                }}
              >
                <ArrowLeft className="h-4 w-4" />
                {t('auth.backToLogin')}
              </button>
            </div>
          ) : isRecovery ? (
            <>
              <div className="mb-6">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {mode === 'forgot' ? t('auth.resetTitle') : t('auth.resetPassword')}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {mode === 'forgot' ? t('auth.resetSub') : t('auth.passwordRequirements')}
                </p>
              </div>

              {mode === 'forgot' ? (
                <form onSubmit={submitForgot} className="space-y-4">
                  <div>
                    <label className="label">{t('auth.email')}</label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="email"
                        required
                        className="input pl-9"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="admin@club.com"
                      />
                    </div>
                  </div>

                  {error && (
                    <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">{error}</p>
                  )}

                  <button type="submit" className="btn-primary w-full" disabled={loading}>
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : t('auth.sendLink')}
                  </button>
                </form>
              ) : (
                <form onSubmit={submitReset} className="space-y-4">
                  <div>
                    <label className="label">{t('auth.newPassword')}</label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        className="input px-9"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                        title={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="label">{t('auth.confirmPassword')}</label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        className="input pl-9"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="••••••••"
                      />
                    </div>
                  </div>

                  {error && (
                    <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">{error}</p>
                  )}

                  <button type="submit" className="btn-primary w-full" disabled={loading}>
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : t('auth.updatePassword')}
                  </button>
                </form>
              )}

              <button
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className="mt-5 w-full text-center text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
              >
                {t('auth.backToLogin')}
              </button>
            </>
          ) : (
            <>
              <div className="mb-6">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {mode === 'login' ? t('auth.loginTitle') : t('auth.signupTitle')}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {mode === 'login' ? t('auth.loginSub') : t('auth.signupSub')}
                </p>
              </div>

              <div className="mb-5 flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  className={`flex-1 rounded-lg py-2 text-sm font-medium transition-colors ${
                    mode === 'login' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'
                  }`}
                  onClick={() => setMode('login')}
                >
                  {t('auth.login')}
                </button>
                <button
                  className={`flex-1 rounded-lg py-2 text-sm font-medium transition-colors ${
                    mode === 'signup' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'
                  }`}
                  onClick={() => setMode('signup')}
                >
                  {t('auth.signup')}
                </button>
              </div>

              <form onSubmit={submit} className="space-y-4">
                <div>
                  <label className="label">{t('auth.email')}</label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="email"
                      required
                      className="input pl-9"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@club.com"
                    />
                  </div>
                </div>
                <div>
                  <label className="label">{t('auth.password')}</label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      className="input px-9"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                      title={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {mode === 'login' && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setError(null);
                      }}
                      className="text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      {t('auth.forgot')}
                    </button>
                  </div>
                )}

                {error && (
                  <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">{error}</p>
                )}

                <button type="submit" className="btn-primary w-full" disabled={loading}>
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : mode === 'login' ? t('auth.login') : t('auth.signup')}
                </button>
              </form>

              <p className="mt-5 text-center text-xs text-slate-400">{t('auth.demoHint')}</p>
            </>
          )}
        </div>

        {!isRecovery && (
          <button
            onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
            className="mt-4 w-full text-center text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
          >
            {mode === 'login' ? t('auth.noAccount') : t('auth.haveAccount')}
          </button>
        )}
      </div>
    </div>
  );
}
