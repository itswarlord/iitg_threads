import { useState } from 'react';
import { ChevronDown, ChevronUp, ScanEye, X } from 'lucide-react';
import type { ProviderId, ThreadContextScanDTO } from '@shared';
import { formatCheckpointModeLabel } from '../../utils/format';

interface ThreadMRIBarProps {
  scan: ThreadContextScanDTO;
  selectedProvider: ProviderId;
  onSelectProvider: (provider: ProviderId) => void;
  onClose: () => void;
}

const PROVIDER_TABS: Array<{ id: ProviderId; label: string }> = [
  { id: 'groq', label: 'Groq 2.8k' },
  { id: 'gemini', label: 'Gemini 6k' },
  { id: 'openrouter', label: 'OpenRouter 6.4k' },
];

const SECTION_META = [
  { key: 'userContext', label: 'User Context', color: '#E11D48' },
  { key: 'rootQuote', label: 'Root & Quote', color: '#1D9BF0' },
  { key: 'siblings', label: 'Siblings', color: '#8B98A5' },
  { key: 'tier2', label: 'Summary', color: '#D97706' },
  { key: 'tier1', label: 'Recent Turns', color: '#00BA7C' },
  { key: 'trigger', label: 'Prompt', color: '#0F1419' },
] as const;

export function ThreadMRIBar({
  scan,
  selectedProvider,
  onSelectProvider,
  onClose,
}: ThreadMRIBarProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const providerScan = scan.providers[selectedProvider] ?? scan.providers[scan.defaultProvider];

  if (!providerScan) return null;

  const totalBudget = Math.max(1, providerScan.totalBudget);
  const usagePct = Math.min(100, Math.round((providerScan.usedChars / totalBudget) * 100));
  const estTokens = Math.max(1, Math.round(providerScan.usedChars / 4));
  const remainingChars = Math.max(0, providerScan.totalBudget - providerScan.usedChars);
  const includedPosts = Object.values(providerScan.roles).filter((r) => r !== 'dropped').length;
  const hasExpandableDetails =
    Boolean(providerScan.checkpointSummary) || Boolean(providerScan.userContextPreview);

  return (
    <section
      aria-label="Thread Context MRI"
      className={`${
        detailsOpen ? 'relative' : 'sticky top-[109px] md:top-[53px]'
      } z-10 border-b border-[#EFF3F4] bg-white/95 px-4 py-3 backdrop-blur-md`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ScanEye className="h-4 w-4 shrink-0 text-[#536471]" />
          <span className="text-[14px] font-bold text-[#0F1419]">Thread Context MRI</span>
          <span className="text-[12px] text-[#536471]">
            Live packing preview against current thread
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close Context MRI"
          className="rounded-full p-1.5 text-[#536471] transition-colors hover:bg-[#EFF3F4] hover:text-[#0F1419]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Provider budget"
          className="inline-flex rounded-full bg-[#EFF3F4] p-0.5"
        >
          {PROVIDER_TABS.map((tab) => {
            const active = selectedProvider === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectProvider(tab.id)}
                className={`rounded-full px-3 py-1 text-[12px] font-semibold transition-colors ${
                  active
                    ? 'bg-white text-[#0F1419] shadow-sm'
                    : 'text-[#536471] hover:text-[#0F1419]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] tabular-nums text-[#536471]">
          <span>
            Packed <strong className="text-[#0F1419]">{providerScan.usedChars}</strong> /{' '}
            {providerScan.totalBudget} chars ({usagePct}%)
          </span>
          <span>·</span>
          <span>~{estTokens} tokens</span>
          <span>·</span>
          <span>{remainingChars.toLocaleString()} left</span>
          {providerScan.droppedPostIds.length > 0 ? (
            <span className="font-medium text-[#9A5200]">
              {providerScan.droppedPostIds.length} outside budget
            </span>
          ) : (
            <span className="text-[#007A52]">All {includedPosts} fit</span>
          )}
        </div>
      </div>

      <div
        className="mt-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-[#EFF3F4]"
        role="img"
        aria-label="Context budget breakdown bar"
      >
        {SECTION_META.map((sec) => {
          const value = providerScan.sections[sec.key];
          if (!value || value <= 0) return null;
          const widthPct = Math.max(2, (value / totalBudget) * 100);
          return (
            <div
              key={sec.key}
              title={`${sec.label}: ${value} chars`}
              style={{ width: `${widthPct}%`, backgroundColor: sec.color }}
              className="h-full transition-all"
            />
          );
        })}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] tabular-nums text-[#536471]">
          {SECTION_META.map((sec) => {
            const val = providerScan.sections[sec.key];
            return (
              <span
                key={sec.key}
                className={`inline-flex items-center gap-1 ${val > 0 ? '' : 'opacity-45'}`}
              >
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: sec.color }}
                />
                <span>{sec.label}</span>
                <span className="font-semibold text-[#0F1419]">{val}</span>
              </span>
            );
          })}
        </div>

        {hasExpandableDetails && (
          <button
            type="button"
            onClick={() => setDetailsOpen((prev) => !prev)}
            aria-expanded={detailsOpen}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#1D9BF0] hover:underline"
          >
            <span>{detailsOpen ? 'Hide details' : 'Checkpoint & user context'}</span>
            {detailsOpen ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>

      {detailsOpen && hasExpandableDetails && (
        <div className="mt-3 space-y-3 border-t border-[#EFF3F4] pt-3 text-[12px]">
          {providerScan.checkpointSummary && (
            <div>
              <div className="flex items-center gap-2 font-semibold text-[#0F1419]">
                <span>Checkpoint Summary</span>
                <span className="rounded-full bg-[#EFF3F4] px-2 py-0.5 text-[11px] font-medium text-[#536471]">
                  {formatCheckpointModeLabel(providerScan.checkpointMode)}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#536471]">
                {providerScan.checkpointSummary}
              </p>
            </div>
          )}

          {providerScan.userContextPreview && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#0F1419]">
                  Personal Context Sent to AI{' '}
                  <span className="font-normal tabular-nums text-[#536471]">
                    ({providerScan.userContextPreview.length} chars)
                  </span>
                </span>
                <span className="text-[11px] text-[#536471]">
                  rollNumber never included
                </span>
              </div>
              <pre className="mt-1.5 max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[#F7F9F9] p-2.5 font-mono text-[11px] leading-relaxed text-[#0F1419]">
                {providerScan.userContextPreview}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
