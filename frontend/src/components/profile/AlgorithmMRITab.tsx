import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { UserContextMRIDTO, UserGraphEdgeDTO, UserGraphNodeDTO } from '@shared';
import { ApiError, apiRequest } from '../../api/client';
import { ConfirmModal } from '../common/ConfirmModal';
import { useToast } from '../common/Toast';

interface AlgorithmMRITabProps {
  userHandle: string;
}

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-[#0F1419]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[#EFF3F4] px-1 py-0.5 font-mono text-[12px] text-[#0F1419]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('[') && part.includes('](') && part.endsWith(')')) {
      const splitIdx = part.indexOf('](');
      const label = part.slice(1, splitIdx);
      const href = part.slice(splitIdx + 2, -1).trim();
      if (isSafeHttpUrl(href)) {
        return (
          <a
            key={idx}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#1D9BF0] hover:underline"
          >
            {label}
          </a>
        );
      }
      return <Fragment key={idx}>{label}</Fragment>;
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function SafeMarkdownView({ markdown }: { markdown: string }) {
  const lines = markdown.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`${keyPrefix}-ul`} className="my-1.5 list-disc space-y-1 pl-5 text-[13px] text-[#0F1419]">
        {listItems.map((item, i) => (
          <li key={i}>{renderInlineMarkdown(item)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`b-${idx}`);
      return;
    }
    if (line.startsWith('- ') || line.startsWith('* ')) {
      listItems.push(line.slice(2).trim());
      return;
    }
    flushList(`b-${idx}`);
    if (line.startsWith('### ')) {
      blocks.push(
        <h4 key={idx} className="mt-2.5 text-[13px] font-bold text-[#0F1419]">
          {renderInlineMarkdown(line.slice(4))}
        </h4>,
      );
    } else if (line.startsWith('## ')) {
      blocks.push(
        <h3 key={idx} className="mt-3 text-[14px] font-bold text-[#0F1419]">
          {renderInlineMarkdown(line.slice(3))}
        </h3>,
      );
    } else if (line.startsWith('# ')) {
      blocks.push(
        <h2 key={idx} className="mt-2 text-[15px] font-extrabold text-[#0F1419]">
          {renderInlineMarkdown(line.slice(2))}
        </h2>,
      );
    } else {
      blocks.push(
        <p key={idx} className="my-1 text-[13px] leading-relaxed text-[#0F1419]">
          {renderInlineMarkdown(line)}
        </p>,
      );
    }
  });
  flushList('end');

  return <div className="space-y-0.5">{blocks}</div>;
}

const NODE_COLORS: Record<UserGraphNodeDTO['type'], string> = {
  user: '#0F1419',
  channel: '#1D9BF0',
  tag: '#00BA7C',
  author: '#D97706',
};

function toMuteKey(kind: 'channel' | 'tag', rawKey: string): string {
  const normalized = rawKey.trim().toLowerCase().replace(/^#/, '');
  if (normalized.startsWith(`${kind}:`)) return normalized;
  return `${kind}:${normalized}`;
}

export function AlgorithmMRITab({ userHandle }: AlgorithmMRITabProps) {
  const { showToast } = useToast();
  const [data, setData] = useState<UserContextMRIDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savingSetting, setSavingSetting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const fetchContext = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<UserContextMRIDTO>('/api/users/me/context');
      setData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load algorithm context');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchContext();
  }, [fetchContext]);

  const updateSettings = async (patch: {
    personalizeFeed?: boolean;
    personalizeAI?: boolean;
    mutedKeys?: string[];
  }) => {
    setSavingSetting(true);
    setErrorMsg(null);
    try {
      const updated = await apiRequest<UserContextMRIDTO>('/api/users/me/context/settings', {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      setData(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update settings';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setSavingSetting(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setErrorMsg(null);
    try {
      const updated = await apiRequest<UserContextMRIDTO>('/api/users/me/context/refresh', {
        method: 'POST',
      });
      setData(updated);
      showToast('Dossier refreshed', 'success');
    } catch (err) {
      const msg =
        err instanceof ApiError && err.status === 429
          ? err.message || 'Refresh rate-limited. Please wait a moment.'
          : err instanceof Error
            ? err.message
            : 'Unable to refresh dossier';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleConfirmReset = async () => {
    setResetModalOpen(false);
    setResetting(true);
    setErrorMsg(null);
    try {
      await apiRequest<{ ok: boolean }>('/api/users/me/context', { method: 'DELETE' });
      showToast('Interest graph reset', 'success');
      setSelectedNodeId(null);
      await fetchContext();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reset graph';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setResetting(false);
    }
  };

  const handleToggleMute = async (kind: 'channel' | 'tag', rawKey: string) => {
    if (!data) return;
    const muteKey = toMuteKey(kind, rawKey);
    const current = data.settings.mutedKeys;
    const isMuted = current.includes(muteKey);
    const nextMuted = isMuted ? current.filter((k) => k !== muteKey) : [...current, muteKey];
    await updateSettings({ mutedKeys: nextMuted });
  };

  const handleCopyMarkdown = async () => {
    if (!data?.tier2.profileMarkdown) return;
    try {
      await navigator.clipboard?.writeText(data.tier2.profileMarkdown);
      setCopied(true);
      showToast('Copied .md dossier', 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast('Unable to copy to clipboard', 'error');
    }
  };

  const handleDownloadMarkdown = () => {
    if (!data?.tier2.profileMarkdown) return;
    const blob = new Blob([data.tier2.profileMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${userHandle}.context.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const graphLayout = useMemo(() => {
    const nodes = data?.tier3.nodes ?? [];
    const edges = data?.tier3.edges ?? [];
    const cx = 180;
    const cy = 140;
    const userNode = nodes.find((n) => n.type === 'user');
    const outerNodes = nodes.filter((n) => n.id !== userNode?.id);
    const posById: Record<string, { x: number; y: number }> = {};
    if (userNode) {
      posById[userNode.id] = { x: cx, y: cy };
    }
    const radius = 95;
    outerNodes.forEach((node, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, outerNodes.length) - Math.PI / 2;
      posById[node.id] = {
        x: Math.round(cx + radius * Math.cos(angle)),
        y: Math.round(cy + radius * Math.sin(angle)),
      };
    });
    return { nodes, edges, posById };
  }, [data?.tier3.nodes, data?.tier3.edges]);

  const selectedNode = graphLayout.nodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedNodeEdges: UserGraphEdgeDTO[] = selectedNode
    ? graphLayout.edges.filter((e) => e.src === selectedNode.id || e.dst === selectedNode.id)
    : [];

  if (loading && !data) {
    return (
      <div className="p-6 text-center text-[14px] text-[#536471]">
        Loading your algorithm MRI…
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-6 text-center">
        <p className="text-[14px] text-[#F4212E]">{errorMsg ?? 'Unable to load algorithm data'}</p>
        <button
          type="button"
          onClick={() => void fetchContext()}
          className="mt-3 rounded-full bg-[#1D9BF0] px-4 py-1.5 text-[13px] font-bold text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  const maxChannelScore = Math.max(1, ...data.tier2.topChannels.map((c) => c.score));
  const maxTagScore = Math.max(1, ...data.tier2.topHashtags.map((t) => t.score));
  const maxCatScore = Math.max(1, ...data.tier2.aiCategories.map((c) => c.score));

  return (
    <div className="space-y-4 p-4">
      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-[#F4212E]/30 bg-[#F4212E]/10 px-3.5 py-2.5 text-[13px] font-medium text-[#F4212E]"
        >
          {errorMsg}
        </div>
      )}

      {/* Controls Card */}
      <section className="rounded-2xl border border-[#EFF3F4] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[16px] font-extrabold text-[#0F1419]">Personalization Controls</h3>
            <p className="text-[12px] text-[#536471]">
              Only visible to you. Your roll number is never sent to AI prompts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#CFD9DE] bg-white px-3 py-1.5 text-[12px] font-bold text-[#0F1419] transition-colors hover:bg-[#EFF3F4] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Refreshing…' : 'Refresh Dossier'}
            </button>
            <button
              type="button"
              disabled={resetting}
              onClick={() => setResetModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#F4212E]/40 bg-white px-3 py-1.5 text-[12px] font-bold text-[#F4212E] transition-colors hover:bg-[#F4212E]/10 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Graph
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-xl border border-[#EFF3F4] bg-[#F7F9F9] px-3.5 py-2.5">
            <div>
              <div className="text-[14px] font-bold text-[#0F1419]">Personalize Feed</div>
              <div className="text-[12px] text-[#536471]">Re-rank For You &amp; trends</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={data.settings.personalizeFeed}
              aria-label="Personalize Feed"
              disabled={savingSetting}
              onClick={() =>
                void updateSettings({ personalizeFeed: !data.settings.personalizeFeed })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                data.settings.personalizeFeed ? 'bg-[#1D9BF0]' : 'bg-[#CFD9DE]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  data.settings.personalizeFeed ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#EFF3F4] bg-[#F7F9F9] px-3.5 py-2.5">
            <div>
              <div className="text-[14px] font-bold text-[#0F1419]">Personalize All AIs</div>
              <div className="text-[12px] text-[#536471]">Include dossier in @grok replies</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={data.settings.personalizeAI}
              aria-label="Personalize All AIs"
              disabled={savingSetting}
              onClick={() => void updateSettings({ personalizeAI: !data.settings.personalizeAI })}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                data.settings.personalizeAI ? 'bg-[#1D9BF0]' : 'bg-[#CFD9DE]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  data.settings.personalizeAI ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* Before vs After Ranking Diff */}
      <section className="rounded-2xl border border-[#EFF3F4] bg-white p-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#1D9BF0]" />
          <h3 className="text-[15px] font-extrabold text-[#0F1419]">
            Before vs After Ranking Diff
          </h3>
        </div>
        {data.rankingDiff.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#536471]">
            No ranking shifts yet. Engage with posts to see personalized re-ranking.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {data.rankingDiff.map((item) => {
              const deltaText = item.delta > 0 ? `+${item.delta}` : `${item.delta}`;
              return (
                <div
                  key={item.postId}
                  className="rounded-xl border border-[#EFF3F4] bg-[#F7F9F9] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <span className="font-bold text-[#0F1419]">
                      Global #{item.globalRank} → Your #{item.personalizedRank}{' '}
                      <span
                        className={`ml-1 rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                          item.delta > 0
                            ? 'bg-[#00BA7C]/15 text-[#00BA7C]'
                            : item.delta < 0
                              ? 'bg-[#F4212E]/10 text-[#F4212E]'
                              : 'bg-[#EFF3F4] text-[#536471]'
                        }`}
                      >
                        ({deltaText})
                      </span>
                    </span>
                    <span className="rounded-full bg-[#1D9BF0]/10 px-2 py-0.5 text-[11px] font-semibold text-[#1D9BF0]">
                      {item.reason}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-[13px] text-[#536471]">
                    @{item.authorHandle}: {item.preview}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Tier 2 Interest Bars */}
      <section className="rounded-2xl border border-[#EFF3F4] bg-white p-4">
        <h3 className="text-[15px] font-extrabold text-[#0F1419]">Tier 2 Interest Bars</h3>
        <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <h4 className="text-[12px] font-bold uppercase tracking-wide text-[#536471]">
              Channels
            </h4>
            {data.tier2.topChannels.length === 0 ? (
              <p className="mt-1 text-[12px] text-[#536471]">No channel signals yet.</p>
            ) : (
              <div className="mt-2 space-y-2">
                {data.tier2.topChannels.map((item) => {
                  const muteKey = toMuteKey('channel', item.key);
                  const muted = data.settings.mutedKeys.includes(muteKey);
                  const pct = Math.min(100, Math.round((item.score / maxChannelScore) * 100));
                  return (
                    <div key={item.key} className="space-y-1">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className={`font-semibold ${muted ? 'line-through text-[#536471]' : 'text-[#0F1419]'}`}>
                          {item.label}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-[#536471]">{item.score.toFixed(1)}</span>
                          <button
                            type="button"
                            disabled={savingSetting}
                            onClick={() => void handleToggleMute('channel', item.key)}
                            aria-label={muted ? `Unmute ${item.label}` : `Mute ${item.label}`}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                              muted
                                ? 'bg-[#F4212E]/10 text-[#F4212E]'
                                : 'bg-[#EFF3F4] text-[#536471] hover:text-[#0F1419]'
                            }`}
                          >
                            {muted ? (
                              <>
                                <Volume2 className="h-3 w-3" />
                                Unmute
                              </>
                            ) : (
                              <>
                                <VolumeX className="h-3 w-3" />
                                Mute
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EFF3F4]">
                        <div
                          className="h-full rounded-full bg-[#1D9BF0]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <h4 className="text-[12px] font-bold uppercase tracking-wide text-[#536471]">
              Hashtags
            </h4>
            {data.tier2.topHashtags.length === 0 ? (
              <p className="mt-1 text-[12px] text-[#536471]">No hashtag signals yet.</p>
            ) : (
              <div className="mt-2 space-y-2">
                {data.tier2.topHashtags.map((item) => {
                  const muteKey = toMuteKey('tag', item.key);
                  const muted = data.settings.mutedKeys.includes(muteKey);
                  const pct = Math.min(100, Math.round((item.score / maxTagScore) * 100));
                  return (
                    <div key={item.key} className="space-y-1">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className={`font-semibold ${muted ? 'line-through text-[#536471]' : 'text-[#0F1419]'}`}>
                          {item.label}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-[#536471]">{item.score.toFixed(1)}</span>
                          <button
                            type="button"
                            disabled={savingSetting}
                            onClick={() => void handleToggleMute('tag', item.key)}
                            aria-label={muted ? `Unmute ${item.label}` : `Mute ${item.label}`}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                              muted
                                ? 'bg-[#F4212E]/10 text-[#F4212E]'
                                : 'bg-[#EFF3F4] text-[#536471] hover:text-[#0F1419]'
                            }`}
                          >
                            {muted ? (
                              <>
                                <Volume2 className="h-3 w-3" />
                                Unmute
                              </>
                            ) : (
                              <>
                                <VolumeX className="h-3 w-3" />
                                Mute
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EFF3F4]">
                        <div
                          className="h-full rounded-full bg-[#00BA7C]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="mt-4">
          <h4 className="text-[12px] font-bold uppercase tracking-wide text-[#536471]">
            AI Categories
          </h4>
          {data.tier2.aiCategories.length === 0 ? (
            <p className="mt-1 text-[12px] text-[#536471]">No AI prompt categories yet.</p>
          ) : (
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {data.tier2.aiCategories.map((item) => {
                const pct = Math.min(100, Math.round((item.score / maxCatScore) * 100));
                return (
                  <div key={item.key} className="space-y-1">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="font-semibold text-[#0F1419]">{item.label}</span>
                      <span className="text-[#536471]">{item.score.toFixed(1)}</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EFF3F4]">
                      <div
                        className="h-full rounded-full bg-[#D97706]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Tier 3 Mini Interest Graph */}
      <section className="rounded-2xl border border-[#EFF3F4] bg-white p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-extrabold text-[#0F1419]">
            Tier 3 Mini Interest Graph
          </h3>
          <span className="text-[12px] text-[#536471]">Click a node to inspect edges</span>
        </div>

        {graphLayout.nodes.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#536471]">No graph edges recorded yet.</p>
        ) : (
          <>
            <svg
              viewBox="0 0 360 280"
              role="img"
              aria-label="User interest graph"
              className="mt-3 h-64 w-full rounded-xl border border-[#EFF3F4] bg-[#F7F9F9]"
            >
              {graphLayout.edges.map((edge, idx) => {
                const srcPos = graphLayout.posById[edge.src];
                const dstPos = graphLayout.posById[edge.dst];
                if (!srcPos || !dstPos) return null;
                const isHighlighted =
                  selectedNodeId !== null &&
                  (edge.src === selectedNodeId || edge.dst === selectedNodeId);
                const strokeWidth = Math.max(1, Math.min(5, 1 + edge.weight * 0.5));
                return (
                  <line
                    key={`${edge.src}-${edge.dst}-${idx}`}
                    x1={srcPos.x}
                    y1={srcPos.y}
                    x2={dstPos.x}
                    y2={dstPos.y}
                    stroke={isHighlighted ? '#1D9BF0' : '#CFD9DE'}
                    strokeWidth={isHighlighted ? strokeWidth + 1 : strokeWidth}
                    strokeOpacity={selectedNodeId && !isHighlighted ? 0.35 : 0.9}
                  />
                );
              })}

              {graphLayout.nodes.map((node) => {
                const pos = graphLayout.posById[node.id];
                if (!pos) return null;
                const isSelected = selectedNodeId === node.id;
                const radius = node.type === 'user' ? 18 : 13;
                return (
                  <g
                    key={node.id}
                    onClick={() =>
                      setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                    }
                    className="cursor-pointer"
                  >
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={radius}
                      fill={NODE_COLORS[node.type]}
                      stroke={isSelected ? '#1D9BF0' : '#FFFFFF'}
                      strokeWidth={isSelected ? 3 : 2}
                    />
                    <text
                      x={pos.x}
                      y={pos.y + radius + 12}
                      textAnchor="middle"
                      fill="#0F1419"
                      fontSize="10"
                      fontWeight="600"
                    >
                      {node.label}
                    </text>
                  </g>
                );
              })}
            </svg>

            {selectedNode && (
              <div className="mt-2.5 rounded-xl border border-[#EFF3F4] bg-[#F7F9F9] p-3 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#0F1419]">
                    {selectedNode.label} ({selectedNode.type})
                  </span>
                  <span className="text-[#536471]">
                    Weight: <strong className="text-[#0F1419]">{selectedNode.weight.toFixed(1)}</strong>
                  </span>
                </div>
                {selectedNodeEdges.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {selectedNodeEdges.map((edge, idx) => (
                      <span
                        key={idx}
                        className="rounded-full bg-white px-2 py-0.5 text-[11px] text-[#536471] ring-1 ring-[#EFF3F4]"
                      >
                        {edge.edgeType} · w={edge.weight.toFixed(1)} · {edge.evidenceCount} signals
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {/* Tier 2 .md Context Dossier */}
      <section className="rounded-2xl border border-[#EFF3F4] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[15px] font-extrabold text-[#0F1419]">
              Tier 2 .md Context Dossier
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                data.tier2.dossierMode === 'llm'
                  ? 'bg-[#00BA7C]/15 text-[#00BA7C]'
                  : 'bg-[#D97706]/15 text-[#D97706]'
              }`}
            >
              {data.tier2.dossierMode === 'llm' ? 'Groq AI' : 'Fallback'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyMarkdown()}
              className="inline-flex items-center gap-1 rounded-full border border-[#EFF3F4] bg-[#F7F9F9] px-3 py-1 text-[12px] font-semibold text-[#0F1419] hover:bg-[#EFF3F4]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#00BA7C]" /> : <Copy className="h-3.5 w-3.5" />}
              Copy .md
            </button>
            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="inline-flex items-center gap-1 rounded-full border border-[#EFF3F4] bg-[#F7F9F9] px-3 py-1 text-[12px] font-semibold text-[#0F1419] hover:bg-[#EFF3F4]"
            >
              <Download className="h-3.5 w-3.5" />
              Download .md
            </button>
          </div>
        </div>

        <div className="mt-3 rounded-xl border border-[#EFF3F4] bg-[#F7F9F9] p-3">
          {data.tier2.profileMarkdown ? (
            <SafeMarkdownView markdown={data.tier2.profileMarkdown} />
          ) : (
            <p className="text-[13px] text-[#536471]">No dossier generated yet.</p>
          )}
        </div>
      </section>

      {/* Tier 1 Live Window */}
      <section className="rounded-2xl border border-[#EFF3F4] bg-white p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-extrabold text-[#0F1419]">Tier 1 Live Window</h3>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              data.tier1.source === 'redis'
                ? 'bg-[#00BA7C]/15 text-[#00BA7C]'
                : 'bg-[#D97706]/15 text-[#D97706]'
            }`}
          >
            {data.tier1.source === 'redis' ? 'Redis live' : 'Mongo fallback'}
          </span>
        </div>

        {data.tier1.events.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#536471]">No recent live signals.</p>
        ) : (
          <div className="mt-3 max-h-60 space-y-1.5 overflow-y-auto pr-1">
            {data.tier1.events.map((ev) => (
              <div
                key={ev.id}
                className="flex items-center justify-between rounded-lg border border-[#EFF3F4] bg-[#F7F9F9] px-3 py-1.5 text-[12px]"
              >
                <div className="min-w-0 truncate text-[#0F1419]">
                  <span className="font-semibold">{ev.type}</span>
                  {ev.channel && <span className="ml-1.5 text-[#536471]">#{ev.channel}</span>}
                  {ev.targetHandle && (
                    <span className="ml-1.5 text-[#1D9BF0]">@{ev.targetHandle}</span>
                  )}
                  {ev.hashtags.length > 0 && (
                    <span className="ml-1.5 text-[#00BA7C]">
                      {ev.hashtags.map((h) => `#${h}`).join(' ')}
                    </span>
                  )}
                </div>
                <span className="shrink-0 font-mono text-[11px] text-[#536471]">
                  +{ev.weight}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmModal
        open={resetModalOpen}
        title="Reset interest graph?"
        description="This clears your Tier 1 signals, Tier 2 dossier, and Tier 3 interest graph. Your posts and follows are not affected."
        confirmLabel="Reset Graph"
        onConfirm={() => void handleConfirmReset()}
        onCancel={() => setResetModalOpen(false)}
      />
    </div>
  );
}
