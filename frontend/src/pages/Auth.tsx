import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import {
  ROLL_NUMBER_REGEX,
  loginSchema,
  signupSchema,
  type RollLookupDTO,
} from '@shared';
import { useToast } from '../components/common/Toast';
import { useAuth } from '../context/AuthContext';
import { useDebounce } from '../hooks/useDebounce';
import { formatUserFlair } from '../utils/format';

const SAMPLE_ROLL_NUMBERS = ['230101042', '240121011', '220102019'] as const;

export default function Auth() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [rollNumber, setRollNumber] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rollPreview, setRollPreview] = useState<RollLookupDTO | null>(null);
  const [rollLookupLoading, setRollLookupLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { login, signup, lookupRoll } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const normalizedRoll = rollNumber.trim().toUpperCase();
  const debouncedRoll = useDebounce(normalizedRoll, 250);

  useEffect(() => {
    document.title = 'Sign in / IITG Threads';
  }, []);

  useEffect(() => {
    if (mode !== 'signup' || !ROLL_NUMBER_REGEX.test(debouncedRoll)) {
      setRollPreview(null);
      setRollLookupLoading(false);
      return;
    }

    let cancelled = false;
    setRollLookupLoading(true);
    (async () => {
      try {
        const res = await lookupRoll(debouncedRoll);
        if (!cancelled) setRollPreview(res);
      } catch {
        if (!cancelled) setRollPreview(null);
      } finally {
        if (!cancelled) setRollLookupLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [mode, debouncedRoll, lookupRoll]);

  const handleFillDemo = () => {
    setMode('login');
    setUsername('iitg_dev');
    setPassword('password123');
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'login') {
      const parsed = loginSchema.safeParse({ username, password });
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? 'Invalid input');
        return;
      }

      setSubmitting(true);
      try {
        const loggedIn = await login(parsed.data.username, parsed.data.password);
        showToast(`Signed in as @${loggedIn.handle}`, 'success');
        navigate(loggedIn.onboarded ? '/home' : '/onboarding', { replace: true });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Authentication failed');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const parsed = signupSchema.safeParse({ rollNumber, username, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid input');
      return;
    }

    setSubmitting(true);
    try {
      await signup(parsed.data.rollNumber, parsed.data.username, parsed.data.password);
      showToast('Account created — finish setting up your profile', 'success');
      navigate('/onboarding', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const previewFlair = rollPreview
    ? formatUserFlair(
        {
          branch: rollPreview.branch,
          hostel: rollPreview.hostel,
          yearLabel: rollPreview.yearLabel,
        },
        'full',
      )
    : '';

  return (
    <div className="flex min-h-screen flex-col justify-center bg-white px-4 py-10 text-[#0F1419]">
      <div className="mx-auto grid w-full max-w-[920px] items-center gap-10 md:grid-cols-2">
        <div className="flex flex-col items-start gap-5">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#F7F9F9] text-[#0F1419]">
            <svg viewBox="0 0 24 24" className="h-8 w-8 fill-current" aria-hidden="true">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
            </svg>
          </div>
          <h1 className="text-[36px] font-extrabold leading-tight tracking-tight text-[#0F1419] sm:text-[44px]">
            Happening at IITG
          </h1>
          <p className="text-[16px] leading-relaxed text-[#536471]">
            Campus conversations on <span className="font-semibold text-[#0F1419]">IITG Threads</span> with
            transparent <span className="font-semibold text-[#1D9BF0]">@grok</span> campus AI routing.
          </p>

          <div className="w-full rounded-2xl border border-[#EFF3F4] bg-[#F7F9F9] p-4 text-[14px]">
            <div className="flex items-center gap-1.5 font-bold text-[#0F1419]">
              <Sparkles className="h-4 w-4 text-[#1D9BF0]" />
              <span>Seeded Demo Credentials</span>
            </div>
            <p className="mt-1 text-[#536471]">
              Username / handle: <code className="rounded bg-[#EFF3F4] px-1.5 py-0.5 text-[#0F1419]">iitg_dev</code> ·
              Password: <code className="rounded bg-[#EFF3F4] px-1.5 py-0.5 text-[#0F1419]">password123</code>
            </p>
            <button
              type="button"
              onClick={handleFillDemo}
              className="mt-3 rounded-full border border-[#CFD9DE] bg-white px-4 py-1.5 text-[13px] font-bold text-[#1D9BF0] transition-colors hover:bg-[#EFF3F4]"
            >
              Fill Demo Account
            </button>
          </div>
        </div>

        <div className="w-full rounded-2xl border border-[#EFF3F4] bg-white p-6 shadow-sm">
          <div role="tablist" aria-label="Authentication mode" className="mb-6 grid grid-cols-2 rounded-full bg-[#EFF3F4] p-1">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`rounded-full py-2 text-[14px] font-bold transition-colors ${
                mode === 'login' ? 'bg-white text-[#0F1419] shadow-xs' : 'text-[#536471]'
              }`}
            >
              Log In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`rounded-full py-2 text-[14px] font-bold transition-colors ${
                mode === 'signup' ? 'bg-white text-[#0F1419] shadow-xs' : 'text-[#536471]'
              }`}
            >
              Sign Up
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label htmlFor="auth-roll-number" className="block text-[13px] font-semibold text-[#536471]">
                  Roll Number
                </label>
                <input
                  id="auth-roll-number"
                  type="text"
                  autoComplete="off"
                  value={rollNumber}
                  onChange={(e) => {
                    setRollNumber(e.target.value.toUpperCase());
                    setRollPreview(null);
                  }}
                  placeholder="e.g. 230101042"
                  className="mt-1 w-full rounded-xl border border-[#CFD9DE] bg-white px-3.5 py-2.5 text-[15px] uppercase text-[#0F1419] placeholder-[#536471] placeholder:normal-case focus:border-[#1D9BF0] focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[12px] text-[#536471]">Try sample:</span>
                  {SAMPLE_ROLL_NUMBERS.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => {
                        setRollNumber(sample);
                        setError(null);
                      }}
                      className="rounded-full bg-[#EFF3F4] px-2.5 py-0.5 text-[12px] font-medium text-[#0F1419] transition-colors hover:bg-[#E1E8ED]"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
                {rollLookupLoading && (
                  <p className="mt-2 text-[12px] text-[#536471]">Checking roll number…</p>
                )}
                {!rollLookupLoading && rollPreview && ROLL_NUMBER_REGEX.test(normalizedRoll) && (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-[#EFF3F4] bg-[#F7F9F9] px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-bold text-[#0F1419]">
                        {rollPreview.name}
                      </div>
                      {previewFlair && (
                        <div className="truncate text-[12px] text-[#536471]">{previewFlair}</div>
                      )}
                    </div>
                    <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-[#536471] ring-1 ring-[#EFF3F4]">
                      {rollPreview.matched ? 'Directory match' : 'Demo preview'}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div>
              <label htmlFor="auth-username" className="block text-[13px] font-semibold text-[#536471]">
                {mode === 'login' ? 'Username or @handle' : 'User ID'}
              </label>
              <input
                id="auth-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={mode === 'login' ? 'Username or @handle' : 'User ID'}
                className="mt-1 w-full rounded-xl border border-[#CFD9DE] bg-white px-3.5 py-2.5 text-[15px] text-[#0F1419] placeholder-[#536471] focus:border-[#1D9BF0] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-[13px] font-semibold text-[#536471]">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="mt-1 w-full rounded-xl border border-[#CFD9DE] bg-white px-3.5 py-2.5 text-[15px] text-[#0F1419] placeholder-[#536471] focus:border-[#1D9BF0] focus:outline-none"
              />
            </div>

            {error && (
              <div role="alert" className="rounded-xl bg-[#F4212E]/10 px-3.5 py-2.5 text-[13px] font-medium text-[#F4212E]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-full bg-[#0F1419] py-3 text-[15px] font-bold text-white transition-colors hover:bg-[#272C30] disabled:opacity-50"
            >
              {submitting ? 'Please wait…' : mode === 'login' ? 'Log In' : 'Create account'}
            </button>
          </form>

          <div className="mt-5 border-t border-[#EFF3F4] pt-4 text-center text-[13px] text-[#536471]">
            Just browsing?{' '}
            <Link to="/explore" className="font-semibold text-[#1D9BF0] hover:underline">
              Explore public posts
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
