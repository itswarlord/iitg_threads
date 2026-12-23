import { env } from '../../../config/env';
import {
  estimatePromptTokens,
  estimateTokens,
  executeProviderWithFallback,
  type FetchFn,
  parseSSEJson,
  parseSSEStream,
  readErrorDetail,
} from './sseParser';
import {
  classifyHttpError,
  type LLMRequest,
  type LLMResult,
  type ProviderAdapter,
  ProviderError,
} from './types';

export type GeminiThinkingLevel = 'low' | 'medium' | 'high' | 'off';

export type GeminiThinkingConfig =
  | { thinkingLevel: 'low' | 'medium' | 'high' }
  | { thinkingBudget: number };

const THINKING_BUDGET_MAP: Record<GeminiThinkingLevel, number> = {
  low: 1024,
  medium: 4096,
  high: 8192,
  off: 0,
};

/**
 * Adapts GEMINI_THINKING_LEVEL to the target Gemini model family without causing 400 errors.
 */
export function buildGeminiThinkingConfig(
  model: string,
  level: GeminiThinkingLevel,
): GeminiThinkingConfig | undefined {
  const normalized = model.trim().toLowerCase().replace(/^models\//, '');
  if (normalized.startsWith('gemini-3')) {
    if (level === 'off') return undefined;
    return { thinkingLevel: level };
  }
  if (normalized.startsWith('gemini-2.5')) {
    return { thinkingBudget: THINKING_BUDGET_MAP[level] };
  }
  return undefined;
}

interface GeminiResponsePayload {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
}

function extractGeminiText(payload: GeminiResponsePayload): string {
  const parts = payload.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join('');
}

export interface GeminiAdapterOptions {
  apiKey?: string;
  model?: string;
  thinkingLevel?: GeminiThinkingLevel;
  fetchFn?: FetchFn;
  sleepFn?: (ms: number) => Promise<void>;
}

export function createGeminiAdapter(options: GeminiAdapterOptions = {}): ProviderAdapter {
  const getApiKey = () => options.apiKey ?? env.GEMINI_API_KEY;
  const getModel = (req?: Pick<LLMRequest, 'model'>) => req?.model ?? options.model ?? env.GEMINI_MODEL;
  const getThinkingLevel = () => options.thinkingLevel ?? env.GEMINI_THINKING_LEVEL;
  const fetchFn = options.fetchFn ?? fetch;

  return {
    provider: 'gemini',

    isConfigured(): boolean {
      return Boolean(getApiKey() && getModel());
    },

    resolveModel(req?: Pick<LLMRequest, 'model'>): string {
      return getModel(req);
    },

    async generateStream(
      req: LLMRequest,
      onDelta: (chunk: string) => boolean | void,
    ): Promise<LLMResult> {
      const apiKey = getApiKey();
      const model = getModel(req);
      if (!apiKey || !model) {
        throw new ProviderError({
          provider: 'gemini',
          kind: 'unconfigured',
          message: 'Gemini provider is not configured',
          retryable: false,
          countsTowardCircuit: false,
        });
      }

      const thinkingConfig = buildGeminiThinkingConfig(model, getThinkingLevel());
      const bodyPayload = JSON.stringify({
        systemInstruction: {
          parts: [{ text: req.systemPrompt }],
        },
        contents: req.messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        generationConfig: {
          maxOutputTokens: req.maxTokens ?? 700,
          temperature: req.temperature ?? 0.7,
          ...(thinkingConfig ? { thinkingConfig } : {}),
        },
      });

      const encodedModel = encodeURIComponent(model.replace(/^models\//, ''));
      const headers = {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      };

      const postGemini = async (stream: boolean, signal: AbortSignal): Promise<Response> => {
        const suffix = stream ? ':streamGenerateContent?alt=sse' : ':generateContent';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}${suffix}`;
        const res = await fetchFn(url, {
          method: 'POST',
          headers,
          body: bodyPayload,
          signal,
        });
        if (!res.ok) {
          throw classifyHttpError('gemini', res.status, await readErrorDetail(res));
        }
        return res;
      };

      return executeProviderWithFallback({
        provider: 'gemini',
        timeoutMs: req.timeoutMs,
        sleepFn: options.sleepFn,
        onDelta,
        onReset: req.onAttemptReset,
        streamCall: async (signal, emitChunk) => {
          const res = await postGemini(true, signal);
          if (!res.body) {
            throw new ProviderError({
              provider: 'gemini',
              kind: 'empty_response',
              message: 'gemini returned empty response stream',
              retryable: true,
              countsTowardCircuit: true,
            });
          }

          let fullText = '';
          let promptTokens = 0;
          let completionTokens = 0;

          await parseSSEStream(res.body, (payload) => {
            const parsed = parseSSEJson<GeminiResponsePayload>('gemini', payload);
            const text = extractGeminiText(parsed);
            if (text) {
              fullText += text;
              emitChunk(text);
            }
            if (parsed.usageMetadata?.promptTokenCount) {
              promptTokens = parsed.usageMetadata.promptTokenCount;
            }
            if (parsed.usageMetadata?.candidatesTokenCount) {
              completionTokens = parsed.usageMetadata.candidatesTokenCount;
            }
          });

          if (!fullText.trim()) {
            throw new ProviderError({
              provider: 'gemini',
              kind: 'empty_response',
              message: 'gemini returned empty completion',
              retryable: true,
              countsTowardCircuit: true,
            });
          }

          return {
            content: fullText,
            modelUsed: model,
            promptTokens: promptTokens || estimatePromptTokens(req),
            completionTokens: completionTokens || estimateTokens(fullText),
          };
        },
        nonStreamCall: async (signal) => {
          const res = await postGemini(false, signal);
          const data = (await res.json()) as GeminiResponsePayload;
          const content = extractGeminiText(data).trim();
          if (!content) {
            throw new ProviderError({
              provider: 'gemini',
              kind: 'empty_response',
              message: 'gemini returned empty non-stream completion',
              retryable: true,
              countsTowardCircuit: true,
            });
          }
          return {
            content,
            modelUsed: model,
            promptTokens: data.usageMetadata?.promptTokenCount || estimatePromptTokens(req),
            completionTokens: data.usageMetadata?.candidatesTokenCount || estimateTokens(content),
          };
        },
      });
    },
  };
}

export const geminiAdapter = createGeminiAdapter();
