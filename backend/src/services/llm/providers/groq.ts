import { env } from '../../../config/env';
import { type FetchFn, runOpenAICompatStream } from './sseParser';
import { type LLMRequest, type LLMResult, type ProviderAdapter, ProviderError } from './types';

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

export interface GroqAdapterOptions {
  apiKey?: string;
  fastModel?: string;
  reasonModel?: string;
  fetchFn?: FetchFn;
  sleepFn?: (ms: number) => Promise<void>;
}

export function createGroqAdapter(options: GroqAdapterOptions = {}): ProviderAdapter {
  const getApiKey = () => options.apiKey ?? env.GROQ_API_KEY;
  const getFastModel = () => options.fastModel ?? env.GROQ_MODEL_FAST;
  const getReasonModel = () => options.reasonModel ?? env.GROQ_MODEL_REASON;

  const resolveModel = (req?: Pick<LLMRequest, 'model' | 'groqTier'>): string => {
    if (req?.model) return req.model;
    const fast = getFastModel();
    const reason = getReasonModel();
    if (req?.groqTier === 'reason') return reason || fast;
    return fast || reason;
  };

  return {
    provider: 'groq',

    isConfigured(): boolean {
      return Boolean(getApiKey() && (getFastModel() || getReasonModel()));
    },

    resolveModel,

    async generateStream(
      req: LLMRequest,
      onDelta: (chunk: string) => boolean | void,
    ): Promise<LLMResult> {
      const apiKey = getApiKey();
      const model = resolveModel(req);
      if (!apiKey || !model) {
        throw new ProviderError({
          provider: 'groq',
          kind: 'unconfigured',
          message: 'Groq provider is not configured',
          retryable: false,
          countsTowardCircuit: false,
        });
      }

      return runOpenAICompatStream({
        provider: 'groq',
        endpoint: GROQ_ENDPOINT,
        apiKey,
        model,
        req,
        onDelta,
        fetchFn: options.fetchFn,
        sleepFn: options.sleepFn,
      });
    },
  };
}

export const groqAdapter = createGroqAdapter();
