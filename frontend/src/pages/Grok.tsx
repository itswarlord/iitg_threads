import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, Cpu, Gauge, RefreshCw, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import type { ProviderHealthDTO, RoutingDecisionDTO, TestRouteInput } from '@shared';
import { apiRequest } from '../api/client';
import { AppShell } from '../components/layout/AppShell';
import { useFeed } from '../context/FeedContext';
import { formatRelativeTime } from '../utils/format';

const CIRCUIT_BADGE_CLASS: Record<ProviderHealthDTO['circuitState'], string> = {
  CLOSED: 'bg-[#00BA7C]/15 text-[#008A5C]',
  OPEN: 'bg-[#F4212E]/15 text-[#F4212E]',
  HALF_OPEN: 'bg-[#F59E0B]/15 text-[#B45309]',
};

const PRESET_PROMPTS = [
  {
    label: 'CS lab debug',
    prompt: 'Fix TypeError in async fetch for CS241 lab ```const res = await fetch()```',
  },
  {
    label: 'Campus Q&A',
    prompt: 'What is the shortest walk from Kapili hostel to Core 2 in one line?',
  },
  {
    label: 'Alcheringa tagline',
    prompt: 'Write a punchy Alcheringa tagline for IITG Threads with @grok',
  },
];

export default function Grok() {
  const navigate = useNavigate();
  const { telemetry, refreshTelemetry } = useFeed();

  useEffect(() => {
    void refreshTelemetry();
  }, [refreshTelemetry]);

  const [prompt, setPrompt] = useState('');
  const [parentPostId, setParentPostId] = useState('');
  const [decision, setDecision] = useState<RoutingDecisionDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [testingRoute, setTestingRoute] = useState(false);

  const totalProviderCalls = Math.max(
    1,
    telemetry.routingSplit.gemini + telemetry.routingSplit.groq + telemetry.routingSplit.openrouter,
  );
  const cacheHitRate = telemetry.totalAIReplies
    ? Math.round((telemetry.cacheHits / telemetry.totalAIReplies) * 100)
    : 0;

  const handleRefreshTelemetry = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refreshTelemetry();
    } finally {
      setRefreshing(false);
    }
  };

  const handleTestRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedContent = prompt.trim();
    if (!trimmedContent) {
      setError('Enter a prompt to run the deterministic router.');
      return;
    }

    const payload: TestRouteInput = { content: trimmedContent };
    const trimmedParent = parentPostId.trim();
    if (trimmedParent) {
      payload.parentPostId = trimmedParent;
    }

    setTestingRoute(true);
    try {
      const res = await apiRequest<{ decision: RoutingDecisionDTO }>('/api/grok/test-route', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setDecision(res.decision);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview route');
    } finally {
      setTestingRoute(false);
    }
  };

  return (
    <AppShell title="Grok Command Center">
      <div className="sticky top-[57px] z-10 flex items-center gap-2 border-b border-[#EFF3F4] bg-white/90 px-4 py-3 backdrop-blur-md md:top-0">
        <Sparkles className="h-5 w-5 text-[#1D9BF0]" />
        <div>
          <h2 className="text-[20px] font-extrabold text-[#0F1419]">Grok Command Center</h2>
          <p className="text-[12px] text-[#536471]">
            Deterministic multi-LLM routing for IITG Threads · 3-state circuit breakers & telemetry
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleRefreshTelemetry()}
          disabled={refreshing}
          aria-label="Refresh telemetry"
          className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-[#CFD9DE] bg-white px-3 py-1.5 text-[13px] font-bold text-[#0F1419] transition-colors hover:bg-[#EFF3F4] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      <div className="space-y-6 p-4">
        <section>
          <div className="mb-3 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#1D9BF0]" />
            <h3 className="text-[15px] font-bold text-[#0F1419]">Provider Circuit Health</h3>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {telemetry.providers.map((p) => (
              <div
                key={p.provider}
                className="rounded-2xl border border-[#EFF3F4] bg-[#F7F9F9] p-3.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[15px] font-bold capitalize text-[#0F1419]">
                    {p.provider}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      CIRCUIT_BADGE_CLASS[p.circuitState]
                    }`}
                  >
                    {p.circuitState}
                  </span>
                </div>

                <div className="mt-2 space-y-1 text-[12px] text-[#536471]">
                  <div>
                    Status:{' '}
                    <span className="font-medium text-[#0F1419]">
                      {p.configured ? 'Configured' : 'Unconfigured'}
                    </span>
                  </div>
                  {p.cooldownRemainingSec > 0 && (
                    <div className="font-semibold text-[#B45309]">
                      {p.cooldownRemainingSec}s cooldown
                    </div>
                  )}
                  <div>
                    Avg latency: <strong className="text-[#0F1419]">{p.avgLatencyMs}ms</strong>
                  </div>
                  <div>
                    Calls: <strong className="text-[#0F1419]">{p.totalCalls}</strong> · Fallbacks:{' '}
                    <strong className="text-[#0F1419]">{p.fallbackCount}</strong>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section>
          <div className="mb-3 flex items-center gap-2">
            <Gauge className="h-4 w-4 text-[#1D9BF0]" />
            <h3 className="text-[15px] font-bold text-[#0F1419]">AIMessageMeta Aggregates</h3>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-2xl border border-[#EFF3F4] bg-white p-3.5">
              <div className="text-[12px] text-[#536471]">Total AI Replies</div>
              <div className="mt-1 text-[22px] font-extrabold text-[#0F1419]">
                {telemetry.totalAIReplies.toLocaleString()}
              </div>
            </div>
            <div className="rounded-2xl border border-[#EFF3F4] bg-white p-3.5">
              <div className="text-[12px] text-[#536471]">Cache Hits</div>
              <div className="mt-1 text-[22px] font-extrabold text-[#0F1419]">
                {telemetry.cacheHits}{' '}
                <span className="text-[13px] font-semibold text-[#008A5C]">
                  ({cacheHitRate}%)
                </span>
              </div>
            </div>
            <div className="rounded-2xl border border-[#EFF3F4] bg-white p-3.5">
              <div className="text-[12px] text-[#536471]">Tokens Saved Est.</div>
              <div className="mt-1 text-[22px] font-extrabold text-[#0F1419]">
                {telemetry.tokensSavedEstimate.toLocaleString()}
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-2xl border border-[#EFF3F4] bg-white p-3.5">
            <div className="mb-2 text-[12px] font-semibold text-[#536471]">Routing Split</div>
            <div className="space-y-2">
              {(['gemini', 'groq', 'openrouter'] as const).map((provider) => {
                const count = telemetry.routingSplit[provider];
                const pct = Math.round((count / totalProviderCalls) * 100);
                return (
                  <div key={provider} className="flex items-center gap-3 text-[13px]">
                    <span className="w-24 font-semibold capitalize text-[#0F1419]">
                      {provider}
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#EFF3F4]">
                      <div
                        className="h-full rounded-full bg-[#1D9BF0]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-16 text-right text-[#536471]">
                      {count} ({pct}%)
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-[#EFF3F4] bg-[#F7F9F9] p-4">
          <div className="mb-2 flex items-center gap-2">
            <Zap className="h-4 w-4 text-[#1D9BF0]" />
            <h3 className="text-[15px] font-bold text-[#0F1419]">Test Router</h3>
            <span className="text-[12px] text-[#536471]">Dry run · 0 API calls</span>
          </div>

          <div className="mb-3 flex flex-wrap gap-1.5">
            {PRESET_PROMPTS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setPrompt(preset.prompt);
                  setParentPostId('');
                }}
                className="rounded-full border border-[#CFD9DE] bg-white px-2.5 py-1 text-[12px] font-semibold text-[#0F1419] hover:bg-[#EFF3F4]"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleTestRoute} className="space-y-2.5">
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Enter a prompt to preview routing..."
              aria-label="Test router prompt"
              className="w-full resize-none rounded-xl border border-[#CFD9DE] bg-white px-3 py-2 text-[14px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
            />
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={parentPostId}
                onChange={(e) => setParentPostId(e.target.value)}
                placeholder="Optional parentPostId (for +3 stickiness)"
                aria-label="Optional parent post ID"
                className="flex-1 rounded-xl border border-[#CFD9DE] bg-white px-3 py-2 text-[13px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
              />
              <button
                type="submit"
                disabled={testingRoute}
                className="rounded-full bg-[#0F1419] px-5 py-2 text-[14px] font-bold text-white transition-colors hover:bg-[#272C30] disabled:opacity-50"
              >
                {testingRoute ? 'Testing…' : 'Test Route'}
              </button>
            </div>
          </form>

          {error && <p className="mt-2 text-[13px] font-medium text-[#F4212E]">{error}</p>}

          {decision && (
            <div className="mt-3 rounded-xl border border-[#EFF3F4] bg-white p-3.5 text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-[#1D9BF0]/10 px-2.5 py-0.5 font-bold text-[#1D9BF0]">
                  <Cpu className="h-3.5 w-3.5" />
                  Primary: {decision.primaryProvider}
                </span>
                <span className="rounded-full bg-[#EFF3F4] px-2.5 py-0.5 font-semibold text-[#0F1419]">
                  Category: {decision.category}
                </span>
                {decision.groqTier && (
                  <span className="rounded-full bg-[#FFF1EB] px-2.5 py-0.5 font-semibold text-[#D9480F]">
                    Groq tier: {decision.groqTier}
                  </span>
                )}
                <span className="rounded-full bg-[#F7F9F9] px-2.5 py-0.5 text-[#536471]">
                  Stickiness: {decision.stickinessApplied ? 'Yes (+3)' : 'No'}
                </span>
              </div>
              <p className="mt-2 font-medium text-[#0F1419]">{decision.routingReason}</p>
              <p className="mt-1 text-[#536471]">
                Fallback chain: {decision.fallbackChain.join(' → ')}
              </p>
              <div className="mt-2 flex flex-wrap gap-2 text-[12px] text-[#536471]">
                {Object.entries(decision.scores).map(([cat, score]) => (
                  <span key={cat} className="rounded bg-[#F7F9F9] px-2 py-0.5">
                    {cat}: <strong className="text-[#0F1419]">{score}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        <section>
          <div className="mb-3 flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#1D9BF0]" />
            <h3 className="text-[15px] font-bold text-[#0F1419]">Recent Routing Decisions</h3>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-[#EFF3F4]">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[#EFF3F4] bg-[#F7F9F9] text-[12px] text-[#536471]">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold">Trigger</th>
                  <th className="px-3.5 py-2.5 font-semibold">Provider</th>
                  <th className="px-3.5 py-2.5 font-semibold">Category</th>
                  <th className="px-3.5 py-2.5 font-semibold">Latency</th>
                  <th className="px-3.5 py-2.5 font-semibold">Flags</th>
                  <th className="px-3.5 py-2.5 font-semibold">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFF3F4] bg-white">
                {telemetry.recentDecisions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3.5 py-6 text-center text-[13px] text-[#536471]">
                      No routing decisions yet. Mention @grok in a post to see live telemetry.
                    </td>
                  </tr>
                ) : (
                  telemetry.recentDecisions.map((item) => (
                    <tr
                      key={`${item.postId}-${item.createdAt}`}
                      onClick={() => navigate(`/post/${item.postId}`)}
                      className="cursor-pointer transition-colors hover:bg-[#F7F9F9]"
                    >
                      <td className="px-3.5 py-2.5 font-semibold text-[#1D9BF0]">
                        @{item.triggerTag}
                      </td>
                      <td className="px-3.5 py-2.5 font-semibold capitalize text-[#0F1419]">
                        {item.providerUsed}
                      </td>
                      <td className="px-3.5 py-2.5 text-[#536471]">{item.category}</td>
                      <td className="px-3.5 py-2.5 text-[#0F1419]">{item.latencyMs}ms</td>
                      <td className="px-3.5 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {item.cacheHit && (
                            <span className="rounded-full bg-[#00BA7C]/15 px-2 py-0.5 text-[11px] font-semibold text-[#008A5C]">
                              cache
                            </span>
                          )}
                          {item.fallbackUsed && (
                            <span className="rounded-full bg-[#F59E0B]/15 px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">
                              fallback
                            </span>
                          )}
                          {item.checkpointMode !== 'none' && (
                            <span className="rounded-full bg-[#1D9BF0]/10 px-2 py-0.5 text-[11px] font-semibold text-[#1D9BF0]">
                              B2:{item.checkpointMode}
                            </span>
                          )}
                          {!item.cacheHit && !item.fallbackUsed && item.checkpointMode === 'none' && (
                            <span className="text-[#536471]">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 text-[#536471]">
                        {formatRelativeTime(item.createdAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
