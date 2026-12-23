import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  type UserContextMRIDTO,
  type UserGraphEdgeDTO,
  type UserGraphNodeDTO,
} from '@shared';
import { ApiError, apiRequest } from '../../api/client';
import {
  formatAICategoryLabel,
  formatChannelLabel,
  formatHashtagLabel,
  formatRelativeTime,
} from '../../utils/format';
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

const EDGE_TYPE_LABELS: Record<UserGraphEdgeDTO['edgeType'], string> = {
  engages_channel: 'Channel',
  engages_tag: 'Topic',
  engages_author: 'Author',
  co_occurs_tag: 'Co-occurs',
};

const SIGNAL_TYPE_LABELS: Record<string, string> = {
  view: 'Viewed',
  search: 'Searched',
  like: 'Liked',
  unlike: 'Unliked',
  repost: 'Reposted',
  unrepost: 'Unreposted',
  bookmark: 'Bookmarked',
  unbookmark: 'Unbookmarked',
  reply: 'Replied to',
  create_post: 'Posted in',
  follow: 'Followed',
  unfollow: 'Unfollowed',
  ai_prompt: 'Asked AI',
  mute_topic: 'Muted',
};

function formatMutedKeyLabel(muteKey: string): string {
  const [kind, ...rest] = muteKey.split(':');
  const value = rest.join(':');
  if (kind === 'channel') return formatChannelLabel(value);
  if (kind === 'tag') return formatHashtagLabel(value);
  if (kind === 'author') return `@${value}`;
  return muteKey;
}

function formatSignalType(type: string): string {
  return (
    SIGNAL_TYPE_LABELS[type] ??
    type.replace(/_/g, ' ').replace(/^./, (ch) => ch.toUpperCase())
  );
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

  const handleUnmuteKey = async (muteKey: string) => {
    if (!data) return;
    await updateSettings({ mutedKeys: data.settings.mutedKeys.filter((k) => k !== muteKey) });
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
    const cx = 280;
    const cy = 200;
    const userNode = nodes.find((n) => n.type === 'user');
    const outerNodes = nodes.filter((n) => n.id !== userNode?.id);
    const posById: Record<string, { x: number; y: number; angle: number }> = {};
    if (userNode) {
      posById[userNode.id] = { x: cx, y: cy, angle: 0 };
    }
    const useStagger = outerNodes.length > 8;
    const rx = 185;
    const ry = 140;
    outerNodes.forEach((node, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, outerNodes.length) - Math.PI / 2;
      const ringScale = useStagger && idx % 2 === 1 ? 0.68 : 1;
      posById[node.id] = {
        x: Math.round(cx + rx * ringScale * Math.cos(angle)),
        y: Math.round(cy + ry * ringScale * Math.sin(angle)),
        angle,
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
  const totalChannelScore = data.tier2.topChannels.reduce((sum, c) => sum + Math.max(0, c.score), 0);
  const maxTagScore = Math.max(1, ...data.tier2.topHashtags.map((t) => t.score));
  const maxCatScore = Math.max(1, ...data.tier2.aiCategories.map((c) => c.score));
  const totalCatScore = data.tier2.aiCategories.reduce((sum, c) => sum + Math.max(0, c.score), 0);
  const maxAuthorScore = Math.max(1, ...data.tier2.topAuthors.map((a) => a.score));
  const outerNodeCount = Math.max(0, graphLayout.nodes.length - 1);

  return (
    <div className="divide-y divide-[#EFF3F4]">
      {errorMsg && (
        <div
          role="alert"
          className="mx-4 my-3 rounded-lg border border-[#F4212E]/25 bg-[#F4212E]/[0.06] px-3.5 py-2.5 text-[13px] font-medium text-[#C81E2B]"
        >
          {errorMsg}
        </div>
      )}

      {/* Controls */}
      <section className="px-4 py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-bold text-[#0F1419]">Personalization Controls</h3>
            <p className="mt-0.5 text-[13px] text-[#536471]">
              Private to you. Your roll number is never sent to AI prompts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#CFD9DE] bg-white px-3.5 py-1.5 text-[13px] font-semibold text-[#0F1419] transition-colors hover:bg-[#F7F9F9] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Refreshing…' : 'Refresh Dossier'}
            </button>
            <button
              type="button"
              disabled={resetting}
              onClick={() => setResetModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#CFD9DE] bg-white px-3.5 py-1.5 text-[13px] font-semibold text-[#C81E2B] transition-colors hover:border-[#F4212E]/30 hover:bg-[#F4212E]/[0.06] disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Graph
            </button>
          </div>
        </div>

        <div className="mt-4 divide-y divide-[#EFF3F4] border-t border-[#EFF3F4]">
          <div className="flex items-center justify-between gap-4 py-3.5">
            <div>
              <div className="text-[14px] font-semibold text-[#0F1419]">Personalize Feed</div>
              <div className="text-[13px] text-[#536471]">Re-rank For You and trending topics</div>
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
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  data.settings.personalizeFeed ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 pt-3.5">
            <div>
              <div className="text-[14px] font-semibold text-[#0F1419]">Personalize All AIs</div>
              <div className="text-[13px] text-[#536471]">Include your context summary in AI replies</div>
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
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  data.settings.personalizeAI ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* Ranking Shifts */}
      <section className="px-4 py-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[15px] font-bold text-[#0F1419]">Ranking Shifts</h3>
          {data.rankingDiff.length > 0 && (
            <span className="text-[12px] text-[#536471]">
              How your interests re-order For You
            </span>
          )}
        </div>
        {data.rankingDiff.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#536471]">
            No ranking shifts yet. Engage with posts to see personalized re-ranking.
          </p>
        ) : (
          <div className="mt-2 divide-y divide-[#EFF3F4]">
            {data.rankingDiff.map((item) => {
              const deltaText = item.delta > 0 ? `+${item.delta}` : `${item.delta}`;
              return (
                <div key={item.postId} className="py-3 first:pt-1 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
                    <span className="tabular-nums text-[#0F1419]">
                      <span className="font-semibold">
                        #{item.globalRank} → #{item.personalizedRank}
                      </span>
                      <span
                        className={`ml-2 text-[12px] font-semibold ${
                          item.delta > 0
                            ? 'text-[#007A52]'
                            : item.delta < 0
                              ? 'text-[#C81E2B]'
                              : 'text-[#536471]'
                        }`}
                      >
                        {deltaText}
                      </span>
                      <span className="ml-2 text-[12px] text-[#536471]">
                        {formatChannelLabel(item.channel)}
                      </span>
                    </span>
                    <span className="text-[12px] text-[#536471]">{item.reason}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[13px] text-[#536471]">
                    <span className="font-medium text-[#0F1419]">@{item.authorHandle}</span>{' '}
                    {item.preview}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Interests */}
      <section className="px-4 py-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[15px] font-bold text-[#0F1419]">Interests</h3>
          {data.tier2.usedPrior && (
            <span className="text-[12px] text-[#536471]">
              Includes starter campus defaults
            </span>
          )}
        </div>
        <div className="mt-4 grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-2">
          <div>
            <h4 className="text-[13px] font-semibold text-[#536471]">Channels</h4>
            {data.tier2.topChannels.length === 0 ? (
              <p className="mt-2 text-[13px] text-[#536471]">No channel signals yet.</p>
            ) : (
              <div className="mt-2.5 space-y-3">
                {data.tier2.topChannels.map((item) => {
                  const muteKey = toMuteKey('channel', item.key);
                  const muted = data.settings.mutedKeys.includes(muteKey);
                  const label = formatChannelLabel(item.key);
                  const pct = Math.min(100, Math.round((item.score / maxChannelScore) * 100));
                  const sharePct =
                    totalChannelScore > 0
                      ? Math.round((item.score / totalChannelScore) * 100)
                      : 0;
                  return (
                    <div key={item.key} className="space-y-1.5">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className={`font-medium ${muted ? 'line-through text-[#536471]' : 'text-[#0F1419]'}`}>
                          {label}
                        </span>
                        <div className="flex items-center gap-2.5">
                          <span className="tabular-nums text-[12px] text-[#536471]">
                            {sharePct}% · {item.score.toFixed(1)}
                          </span>
                          <button
                            type="button"
                            disabled={savingSetting}
                            onClick={() => void handleToggleMute('channel', item.key)}
                            aria-label={muted ? `Unmute ${label}` : `Mute ${label}`}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              muted
                                ? 'bg-[#F4212E]/10 text-[#C81E2B]'
                                : 'text-[#536471] hover:bg-[#EFF3F4] hover:text-[#0F1419]'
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
                      <div className="h-1 w-full overflow-hidden rounded-full bg-[#EFF3F4]">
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
            <h4 className="text-[13px] font-semibold text-[#536471]">Hashtags</h4>
            {data.tier2.topHashtags.length === 0 ? (
              <p className="mt-2 text-[13px] text-[#536471]">No hashtag signals yet.</p>
            ) : (
              <div className="mt-2.5 space-y-3">
                {data.tier2.topHashtags.map((item) => {
                  const muteKey = toMuteKey('tag', item.key);
                  const muted = data.settings.mutedKeys.includes(muteKey);
                  const label = formatHashtagLabel(item.key);
                  const pct = Math.min(100, Math.round((item.score / maxTagScore) * 100));
                  return (
                    <div key={item.key} className="space-y-1.5">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className={`font-medium ${muted ? 'line-through text-[#536471]' : 'text-[#0F1419]'}`}>
                          {label}
                        </span>
                        <div className="flex items-center gap-2.5">
                          <span className="tabular-nums text-[12px] text-[#536471]">
                            {item.score.toFixed(1)}
                          </span>
                          <button
                            type="button"
                            disabled={savingSetting}
                            onClick={() => void handleToggleMute('tag', item.key)}
                            aria-label={muted ? `Unmute ${label}` : `Mute ${label}`}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              muted
                                ? 'bg-[#F4212E]/10 text-[#C81E2B]'
                                : 'text-[#536471] hover:bg-[#EFF3F4] hover:text-[#0F1419]'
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
                      <div className="h-1 w-full overflow-hidden rounded-full bg-[#EFF3F4]">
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

        <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-2">
          <div>
            <h4 className="text-[13px] font-semibold text-[#536471]">AI Categories</h4>
            {data.tier2.aiCategories.length === 0 ? (
              <p className="mt-2 text-[13px] text-[#536471]">No AI prompt categories yet.</p>
            ) : (
              <div className="mt-2.5 space-y-3">
                {data.tier2.aiCategories.map((item) => {
                  const pct = Math.min(100, Math.round((item.score / maxCatScore) * 100));
                  const sharePct =
                    totalCatScore > 0 ? Math.round((item.score / totalCatScore) * 100) : 0;
                  const displayLabel = formatAICategoryLabel(item.key);
                  return (
                    <div key={item.key} className="space-y-1.5">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="font-medium text-[#0F1419]">{displayLabel}</span>
                        <span className="tabular-nums text-[12px] text-[#536471]">
                          {sharePct}% · {item.score.toFixed(1)}
                        </span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-[#EFF3F4]">
                        <div
                          className="h-full rounded-full bg-[#0F1419]"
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
            <h4 className="text-[13px] font-semibold text-[#536471]">People You Engage With</h4>
            {data.tier2.topAuthors.length === 0 ? (
              <p className="mt-2 text-[13px] text-[#536471]">No frequent accounts yet.</p>
            ) : (
              <div className="mt-2.5 space-y-3">
                {data.tier2.topAuthors.slice(0, 5).map((author) => {
                  const pct = Math.min(100, Math.round((author.score / maxAuthorScore) * 100));
                  return (
                    <div key={author.userId} className="space-y-1.5">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="font-medium text-[#0F1419]">@{author.handle}</span>
                        <span className="tabular-nums text-[12px] text-[#536471]">
                          {author.score.toFixed(1)}
                        </span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-[#EFF3F4]">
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
        </div>

        {data.settings.mutedKeys.length > 0 && (
          <div className="mt-5 border-t border-[#EFF3F4] pt-4">
            <h4 className="text-[13px] font-semibold text-[#536471]">Muted</h4>
            <div className="mt-2 flex flex-wrap gap-2">
              {data.settings.mutedKeys.map((muteKey) => {
                const label = formatMutedKeyLabel(muteKey);
                return (
                  <button
                    key={muteKey}
                    type="button"
                    disabled={savingSetting}
                    onClick={() => void handleUnmuteKey(muteKey)}
                    aria-label={`Unmute ${label}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#F4212E]/25 bg-[#F4212E]/[0.05] px-2.5 py-1 text-[12px] font-medium text-[#C81E2B] transition-colors hover:bg-[#F4212E]/10 disabled:opacity-50"
                  >
                    <Volume2 className="h-3 w-3" />
                    <span className="line-through">{label}</span>
                    <span className="font-semibold">Unmute</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Interest Graph */}
      <section className="px-4 py-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[15px] font-bold text-[#0F1419]">Interest Graph</h3>
          <span className="tabular-nums text-[12px] text-[#536471]">
            {outerNodeCount} nodes · {graphLayout.edges.length} connections · Click to inspect
          </span>
        </div>

        {graphLayout.nodes.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#536471]">No graph edges recorded yet.</p>
        ) : (
          <>
            <svg
              viewBox="0 0 560 400"
              role="img"
              aria-label="User interest graph"
              className="mt-3 h-80 w-full rounded-xl border border-[#EFF3F4] bg-white"
            >
              {graphLayout.edges.map((edge, idx) => {
                const srcPos = graphLayout.posById[edge.src];
                const dstPos = graphLayout.posById[edge.dst];
                if (!srcPos || !dstPos) return null;
                const isHighlighted =
                  selectedNodeId !== null &&
                  (edge.src === selectedNodeId || edge.dst === selectedNodeId);
                const strokeWidth = Math.max(1, Math.min(4, 0.8 + edge.weight * 0.4));
                return (
                  <line
                    key={`${edge.src}-${edge.dst}-${idx}`}
                    x1={srcPos.x}
                    y1={srcPos.y}
                    x2={dstPos.x}
                    y2={dstPos.y}
                    stroke={isHighlighted ? '#1D9BF0' : '#E1E8ED'}
                    strokeWidth={isHighlighted ? strokeWidth + 0.8 : strokeWidth}
                    strokeOpacity={selectedNodeId && !isHighlighted ? 0.35 : 0.9}
                  />
                );
              })}

              {graphLayout.nodes.map((node) => {
                const pos = graphLayout.posById[node.id];
                if (!pos) return null;
                const isSelected = selectedNodeId === node.id;
                const isUser = node.type === 'user';
                const radius = isUser ? 16 : 10;
                const cosA = Math.cos(pos.angle);
                const sinA = Math.sin(pos.angle);
                const textAnchor = isUser
                  ? 'middle'
                  : cosA > 0.35
                    ? 'start'
                    : cosA < -0.35
                      ? 'end'
                      : 'middle';
                const labelX = isUser ? pos.x : pos.x + Math.round(cosA * (radius + 7));
                const labelY = isUser
                  ? pos.y + radius + 14
                  : pos.y + Math.round(sinA * (radius + 14)) + 3;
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
                      x={labelX}
                      y={labelY}
                      textAnchor={textAnchor}
                      fill="#0F1419"
                      stroke="#FFFFFF"
                      strokeWidth={3.5}
                      strokeLinejoin="round"
                      style={{ paintOrder: 'stroke' }}
                      fontSize="11"
                      fontWeight={isSelected ? '700' : '500'}
                    >
                      {node.label}
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className="mt-2 flex flex-wrap items-center gap-4 text-[12px] text-[#536471]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: NODE_COLORS.channel }} />
                Channels
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: NODE_COLORS.tag }} />
                Topics
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: NODE_COLORS.author }} />
                People
              </span>
            </div>

            {selectedNode && (
              <div className="mt-3 border-t border-[#EFF3F4] pt-3 text-[13px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0F1419]">
                    {selectedNode.label} ({selectedNode.type})
                  </span>
                  <span className="tabular-nums text-[12px] text-[#536471]">
                    Weight <strong className="text-[#0F1419]">{selectedNode.weight.toFixed(1)}</strong>
                  </span>
                </div>
                {selectedNodeEdges.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {selectedNodeEdges.map((edge, idx) => {
                      const otherId = edge.src === selectedNode.id ? edge.dst : edge.src;
                      const otherNode = graphLayout.nodes.find((n) => n.id === otherId);
                      const otherLabel = otherNode?.label ?? otherId.split(':').slice(1).join(':');
                      return (
                        <span
                          key={idx}
                          className="rounded-full bg-[#F7F9F9] px-2.5 py-0.5 tabular-nums text-[11px] text-[#536471]"
                        >
                          {EDGE_TYPE_LABELS[edge.edgeType]} · {otherLabel} ·{' '}
                          {edge.weight.toFixed(1)} · {edge.evidenceCount}{' '}
                          {edge.evidenceCount === 1 ? 'signal' : 'signals'}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {/* Context Dossier */}
      <section className="px-4 py-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-bold text-[#0F1419]">Context Dossier</h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                data.tier2.dossierMode === 'llm'
                  ? 'bg-[#00BA7C]/12 text-[#007A52]'
                  : 'bg-[#D97706]/12 text-[#9A5200]'
              }`}
            >
              {data.tier2.dossierMode === 'llm' ? 'Groq AI' : 'Fallback'}
            </span>
            {data.tier2.dossierUpdatedAt && (
              <span className="tabular-nums text-[12px] text-[#536471]">
                Updated {formatRelativeTime(data.tier2.dossierUpdatedAt)} ago
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyMarkdown()}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium text-[#536471] transition-colors hover:bg-[#EFF3F4] hover:text-[#0F1419]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#007A52]" /> : <Copy className="h-3.5 w-3.5" />}
              Copy .md
            </button>
            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium text-[#536471] transition-colors hover:bg-[#EFF3F4] hover:text-[#0F1419]"
            >
              <Download className="h-3.5 w-3.5" />
              Download .md
            </button>
          </div>
        </div>

        <div className="mt-3 max-w-[68ch]">
          {data.tier2.profileMarkdown ? (
            <SafeMarkdownView markdown={data.tier2.profileMarkdown} />
          ) : (
            <p className="text-[13px] text-[#536471]">No dossier generated yet.</p>
          )}
        </div>
      </section>

      {/* Recent Activity */}
      <section className="px-4 py-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h3 className="text-[15px] font-bold text-[#0F1419]">Recent Activity</h3>
            {data.tier1.events.length > 0 && (
              <span className="tabular-nums text-[12px] text-[#536471]">
                {data.tier1.events.length} of last {data.tier1.windowSize}
              </span>
            )}
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
              data.tier1.source === 'redis'
                ? 'bg-[#00BA7C]/12 text-[#007A52]'
                : 'bg-[#D97706]/12 text-[#9A5200]'
            }`}
          >
            {data.tier1.source === 'redis' ? 'Redis live' : 'Mongo fallback'}
          </span>
        </div>

        {data.tier1.events.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#536471]">No recent live signals.</p>
        ) : (
          <div className="mt-2 max-h-64 divide-y divide-[#EFF3F4] overflow-y-auto pr-1">
            {data.tier1.events.map((ev) => (
              <div
                key={ev.id}
                className="flex items-center justify-between gap-3 py-2 text-[13px]"
              >
                <div className="min-w-0 truncate text-[#536471]">
                  <span className="font-medium text-[#0F1419]">{formatSignalType(ev.type)}</span>
                  {ev.targetHandle && (
                    <span className="ml-1.5 text-[#1D9BF0]">@{ev.targetHandle}</span>
                  )}
                  {ev.channel && (
                    <span className="ml-1.5">in {formatChannelLabel(ev.channel)}</span>
                  )}
                  {ev.aiCategory && (
                    <span className="ml-1.5">· {formatAICategoryLabel(ev.aiCategory)}</span>
                  )}
                  {ev.hashtags.length > 0 && (
                    <span className="ml-1.5 text-[#536471]">
                      · {ev.hashtags.slice(0, 3).map(formatHashtagLabel).join(' ')}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2.5 tabular-nums text-[12px]">
                  <span className="text-[#536471]">{formatRelativeTime(ev.createdAt)}</span>
                  <span
                    className={`w-6 text-right font-semibold ${
                      ev.weight < 0 ? 'text-[#C81E2B]' : 'text-[#007A52]'
                    }`}
                  >
                    {ev.weight >= 0 ? `+${ev.weight}` : ev.weight}
                  </span>
                </div>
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
