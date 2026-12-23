import { useState } from 'react';
import { ChevronDown, ChevronUp, ScanEye, X } from 'lucide-react';
import type { ProviderId, ThreadContextScanDTO } from '@shared';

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
  { key: 'userContext', label: 'User', color: '#F91880' },
  { key: 'rootQuote', label: 'Root/Quote', color: '#1D9BF0' },
  { key: 'siblings', label: 'Siblings', color: '#536471' },
  { key: 'tier2', label: 'Tier 2', color: '#D97706' },
  { key: 'tier1', label: 'Tier 1', color: '#00BA7C' },
  { key: 'trigger', label: 'Trigger', color: '#0F1419' },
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
  const hasExpandableDetails =
    Boolean(providerScan.checkpointSummary) || Boolean(providerScan.userContextPreview);

  return (
    <section
      aria-label="Thread Context MRI"
      className="sticky top-[109px] z-10 border-b border-[#EFF3F4] bg-[#F7F9F9]/95 px-4 py-3 backdrop-blur-md md:top-[53px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ScanEye className="h-4 w-4 text-[#1D9BF0]" />
          <span className="text-[13px] font-bold text-[#0F1419]">Thread Context MRI</span>
          <span className="text-[12px] text-[#536471]">
            Live packing preview against current thread
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Provider budget"
            className="inline-flex rounded-full border border-[#EFF3F4] bg-white p-0.5"
          >
            {PROVIDER_TABS.map((tab) => {
              const active = selectedProvider === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectProvider(tab.id)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    active
                      ? 'bg-[#0F1419] text-white'
                      : 'text-[#536471] hover:text-[#0F1419]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Context MRI"
            className="rounded-full p-1 text-[#536471] transition-colors hover:bg-[#EFF3F4] hover:text-[#0F1419]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="mt-2.5">
        <div className="flex items-center justify-between text-[11px] text-[#536471]">
          <span>
            Packed <strong className="text-[#0F1419]">{providerScan.usedChars}</strong> /{' '}
            {providerScan.totalBudget} chars ({usagePct}%)
          </span>
          {providerScan.droppedPostIds.length > 0 && (
            <span className="font-medium text-[#D97706]">
              {providerScan.droppedPostIds.length} outside budget
            </span>
          )}
        </div>

        <div
          className="mt-1 flex h-2.5 w-full overflow-hidden rounded-full bg-[#EFF3F4]"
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

        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#536471]">
            {SECTION_META.map((sec) => (
              <span key={sec.key} className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: sec.color }}
                />
                <span>{sec.label}</span>
                <span className="font-semibold text-[#0F1419]">
                  {providerScan.sections[sec.key]}
                </span>
              </span>
            ))}
          </div>

          {hasExpandableDetails && (
            <button
              type="button"
              onClick={() => setDetailsOpen((prev) => !prev)}
              aria-expanded={detailsOpen}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D9BF0] hover:underline"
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
      </div>

      {detailsOpen && hasExpandableDetails && (
        <div className="mt-2.5 space-y-2 rounded-xl border border-[#EFF3F4] bg-white p-3 text-[12px]">
          {providerScan.checkpointSummary && (
            <div>
              <div className="flex items-center gap-2 font-semibold text-[#0F1419]">
                <span>Checkpoint Summary</span>
                <span className="rounded-full bg-[#D97706]/15 px-2 py-0.5 text-[10px] font-semibold text-[#D97706]">
                  {providerScan.checkpointMode}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-[#536471]">
                {providerScan.checkpointSummary}
              </p>
            </div>
          )}

          {providerScan.userContextPreview && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#0F1419]">
                  &lt;user_context&gt; preview
                </span>
                <span className="rounded-full bg-[#EFF3F4] px-2 py-0.5 text-[10px] font-medium text-[#536471]">
                  rollNumber never included
                </span>
              </div>
              <pre className="mt-1 max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[#F7F9F9] p-2 font-mono text-[11px] text-[#0F1419]">
                {providerScan.userContextPreview}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
