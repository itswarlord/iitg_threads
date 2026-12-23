import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check } from 'lucide-react';
import {
  STUDENT_BRANCHES,
  STUDENT_HOSTELS,
  STUDENT_YEARS,
  onboardingSchema,
} from '@shared';
import { AvatarBadge } from '../components/common/AvatarBadge';
import { useToast } from '../components/common/Toast';
import { useAuth } from '../context/AuthContext';

export default function Onboarding() {
  const { user, suggestions, completeOnboarding, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [name, setName] = useState(user?.name ?? '');
  const [handle, setHandle] = useState(user?.handle ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [hostel, setHostel] = useState(user?.flair?.hostel ?? '');
  const [branch, setBranch] = useState(user?.flair?.branch ?? '');
  const [yearLabel, setYearLabel] = useState(user?.flair?.yearLabel ?? '');
  const [selectedFollows, setSelectedFollows] = useState<string[]>([]);
  const [preselected, setPreselected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const suggestedAccounts = suggestions.filter((candidate) => candidate.id !== user?.id).slice(0, 6);

  useEffect(() => {
    document.title = 'Set up profile / IITG Threads';
  }, []);

  useEffect(() => {
    if (preselected || suggestedAccounts.length === 0) return;
    const defaultHandles = new Set(['grok', 'campus_pulse', 'swc_iitg']);
    const defaults = suggestedAccounts
      .filter((candidate) => defaultHandles.has(candidate.handle.toLowerCase()))
      .map((candidate) => candidate.id);
    if (defaults.length > 0) {
      setSelectedFollows(defaults);
    }
    setPreselected(true);
  }, [preselected, suggestedAccounts]);

  const toggleFollowSelection = (id: string) => {
    setSelectedFollows((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsed = onboardingSchema.safeParse({
      name,
      handle: handle.replace(/^@/, ''),
      bio,
      followUserIds: selectedFollows,
      hostel,
      branch,
      yearLabel,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check your profile details');
      return;
    }

    setSubmitting(true);
    try {
      await completeOnboarding(parsed.data);
      showToast('Profile ready!', 'success');
      navigate('/home', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-white px-4 py-8 text-[#0F1419]">
      <div className="mx-auto max-w-[560px] rounded-2xl border border-[#EFF3F4] bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[24px] font-extrabold text-[#0F1419]">Set up your profile</h1>
            <p className="mt-1 text-[14px] text-[#536471]">
              Choose your display name, unique @handle, and who to follow first.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              logout();
              navigate('/auth', { replace: true });
            }}
            className="text-[13px] font-semibold text-[#536471] hover:text-[#0F1419]"
          >
            Sign out
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {user?.rollNumber && (
            <div className="flex items-center justify-between rounded-xl border border-[#EFF3F4] bg-[#F7F9F9] px-3.5 py-2.5">
              <div>
                <div className="text-[12px] font-semibold text-[#536471]">Roll Number</div>
                <div className="text-[15px] font-bold text-[#0F1419]">{user.rollNumber}</div>
              </div>
              <span className="text-[12px] text-[#536471]">Only visible to you</span>
            </div>
          )}

          <div>
            <label htmlFor="onboarding-name" className="block text-[13px] font-semibold text-[#536471]">
              Display name
            </label>
            <input
              id="onboarding-name"
              type="text"
              maxLength={50}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              className="mt-1 w-full rounded-xl border border-[#CFD9DE] px-3.5 py-2.5 text-[15px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="onboarding-handle" className="block text-[13px] font-semibold text-[#536471]">
              Handle
            </label>
            <div className="relative mt-1">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[15px] text-[#536471]">
                @
              </span>
              <input
                id="onboarding-handle"
                type="text"
                maxLength={20}
                value={handle}
                onChange={(e) => setHandle(e.target.value.toLowerCase())}
                placeholder="your_handle"
                className="w-full rounded-xl border border-[#CFD9DE] py-2.5 pl-8 pr-3.5 text-[15px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
              />
            </div>
            <p className="mt-1 text-[12px] text-[#536471]">
              3–20 lowercase letters, numbers, or underscores. System & AI handles are reserved.
            </p>
          </div>

          <div>
            <label htmlFor="onboarding-bio" className="block text-[13px] font-semibold text-[#536471]">
              Bio
            </label>
            <textarea
              id="onboarding-bio"
              rows={2}
              maxLength={160}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="What are you building or following?"
              className="mt-1 w-full resize-none rounded-xl border border-[#CFD9DE] px-3.5 py-2.5 text-[15px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="onboarding-hostel" className="block text-[13px] font-semibold text-[#536471]">
                Hostel
              </label>
              <select
                id="onboarding-hostel"
                value={hostel}
                onChange={(e) => setHostel(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#CFD9DE] bg-white px-3 py-2.5 text-[14px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
              >
                <option value="">Select…</option>
                {STUDENT_HOSTELS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="onboarding-branch" className="block text-[13px] font-semibold text-[#536471]">
                Branch
              </label>
              <select
                id="onboarding-branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#CFD9DE] bg-white px-3 py-2.5 text-[14px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
              >
                <option value="">Select…</option>
                {STUDENT_BRANCHES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="onboarding-year" className="block text-[13px] font-semibold text-[#536471]">
                Year
              </label>
              <select
                id="onboarding-year"
                value={yearLabel}
                onChange={(e) => setYearLabel(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#CFD9DE] bg-white px-3 py-2.5 text-[14px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
              >
                <option value="">Select…</option>
                {STUDENT_YEARS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="mb-2 text-[13px] font-semibold text-[#536471]">Suggested accounts</div>
            <div className="divide-y divide-[#EFF3F4] rounded-2xl border border-[#EFF3F4]">
              {suggestedAccounts.map((candidate) => {
                const selected = selectedFollows.includes(candidate.id);
                return (
                  <div key={candidate.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <AvatarBadge
                        name={candidate.name}
                        handle={candidate.handle}
                        isAI={candidate.isAI}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[14px] font-bold text-[#0F1419]">
                          <span className="truncate">{candidate.name}</span>
                          {candidate.isAI && (
                            <span className="rounded-full bg-[#1D9BF0]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#1D9BF0]">
                              AI
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[12px] text-[#536471]">@{candidate.handle}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleFollowSelection(candidate.id)}
                      className={`inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-[13px] font-bold transition-colors ${
                        selected
                          ? 'border border-[#CFD9DE] bg-white text-[#0F1419]'
                          : 'bg-[#0F1419] text-white hover:bg-[#272C30]'
                      }`}
                    >
                      {selected && <Check className="h-3.5 w-3.5" />}
                      {selected ? 'Following' : 'Follow'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-xl bg-[#F4212E]/10 px-3.5 py-2.5 text-[13px] font-medium text-[#F4212E]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-full bg-[#1D9BF0] py-3 text-[15px] font-bold text-white transition-colors hover:bg-[#1A8CD8] disabled:opacity-50"
          >
            {submitting ? 'Saving…' : 'Finish setup'}
          </button>
        </form>
      </div>
    </div>
  );
}
