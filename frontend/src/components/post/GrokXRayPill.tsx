import { useState } from 'react';
import { ChevronDown, ChevronUp, Cpu, ScanEye } from 'lucide-react';
import type { AIMessageMetaDTO } from '@shared';
import { formatAICategoryLabel, formatCheckpointModeLabel } from '../../utils/format';

interface GrokXRayPillProps {
  meta: AIMessageMetaDTO;
  onInspectContext?: () => void;
  inspectingContext?: boolean;
}

export function GrokXRayPill({
  meta,
  onInspectContext,
  inspectingContext = false,
}: GrokXRayPillProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className="mt-2"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#EFF3F4] bg-[#F7F9F9] px-2.5 py-1 text-[12px] font-medium text-[#536471] transition-colors hover:bg-[#EFF3F4] hover:text-[#0F1419]"
        >
          <Cpu className="h-3.5 w-3.5 text-[#1D9BF0]" />
          <span className="font-semibold text-[#0F1419]">
            {meta.providerUsed}/{meta.modelUsed}
          </span>
          <span>·</span>
          <span>{formatAICategoryLabel(meta.category)}</span>
          <span>·</span>
          <span className="tabular-nums">{meta.latencyMs}ms</span>
          {meta.cacheHit && (
            <span className="rounded-full bg-[#00BA7C]/12 px-1.5 py-0.5 text-[11px] font-medium text-[#007A52]">
              Cached
            </span>
          )}
          {meta.fallbackUsed && (
            <span className="rounded-full bg-[#D97706]/12 px-1.5 py-0.5 text-[11px] font-medium text-[#9A5200]">
              Fallback
            </span>
          )}
          {meta.userContextApplied && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#1D9BF0]/10 px-1.5 py-0.5 text-[11px] font-medium text-[#0C71B8]">
              Personalized
            </span>
          )}
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>

        {onInspectContext && (
          <button
            type="button"
            onClick={onInspectContext}
            aria-pressed={inspectingContext}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-semibold transition-colors ${
              inspectingContext
                ? 'border-[#1D9BF0] bg-[#1D9BF0]/10 text-[#1D9BF0]'
                : 'border-[#EFF3F4] bg-white text-[#536471] hover:bg-[#EFF3F4] hover:text-[#0F1419]'
            }`}
          >
            <ScanEye className="h-3.5 w-3.5" />
            Inspect Context
          </button>
        )}
      </div>

      {expanded && (
        <div className="mt-2 rounded-xl border border-[#EFF3F4] bg-[#F7F9F9] p-3 text-[12px] text-[#536471]">
          <p className="font-medium text-[#0F1419]">{meta.routingReason}</p>
          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
            <div>
              <span className="text-[#536471]">Trigger:</span>{' '}
              <span className="font-medium text-[#0F1419]">@{meta.triggerTag}</span>
            </div>
            <div>
              <span className="text-[#536471]">Stickiness:</span>{' '}
              <span className="font-medium text-[#0F1419]">
                {meta.stickinessApplied ? 'Yes (+3)' : 'No'}
              </span>
            </div>
            <div>
              <span className="text-[#536471]">Context turns:</span>{' '}
              <span className="font-medium text-[#0F1419]">{meta.contextTurns}</span>
            </div>
            <div>
              <span className="text-[#536471]">Siblings peeked:</span>{' '}
              <span className="font-medium text-[#0F1419]">{meta.siblingCount}</span>
            </div>
            <div>
              <span className="text-[#536471]">Checkpoint:</span>{' '}
              <span className="font-medium text-[#0F1419]">
                {formatCheckpointModeLabel(meta.checkpointMode)}
              </span>
            </div>
            <div>
              <span className="text-[#536471]">Cache hit:</span>{' '}
              <span className="font-medium text-[#0F1419]">{meta.cacheHit ? 'Yes' : 'No'}</span>
            </div>
            <div>
              <span className="text-[#536471]">Fallback used:</span>{' '}
              <span className="font-medium text-[#0F1419]">
                {meta.fallbackUsed ? 'Yes' : 'No'}
              </span>
            </div>
            <div>
              <span className="text-[#536471]">Tokens:</span>{' '}
              <span className="font-medium tabular-nums text-[#0F1419]">
                {meta.promptTokens} in / {meta.completionTokens} out
              </span>
            </div>
            <div>
              <span className="text-[#536471]">Context size:</span>{' '}
              <span className="font-medium tabular-nums text-[#0F1419]">
                {meta.contextChars.toLocaleString()} chars
              </span>
            </div>
            <div>
              <span className="text-[#536471]">Latency:</span>{' '}
              <span className="font-medium tabular-nums text-[#0F1419]">{meta.latencyMs}ms</span>
            </div>
            {meta.userContextApplied && (
              <div>
                <span className="text-[#536471]">Personal context:</span>{' '}
                <span className="font-medium tabular-nums text-[#0F1419]">
                  {typeof meta.userContextChars === 'number'
                    ? `${meta.userContextChars} chars`
                    : 'Applied'}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
