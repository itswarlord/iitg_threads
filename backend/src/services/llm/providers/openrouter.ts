import { env } from '../../../config/env';
import { type FetchFn, runOpenAICompatStream } from './sseParser';
import { type LLMRequest, type LLMResult, type ProviderAdapter, ProviderError } from './types';

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

export interface OpenRouterAdapterOptions {
  apiKey?: string;
  model?: string;
  referer?: string;
  fetchFn?: FetchFn;
  sleepFn?: (ms: number) => Promise<void>;
}

export function createOpenRouterAdapter(
  options: OpenRouterAdapterOptions = {},
): ProviderAdapter {
  const getApiKey = () => options.apiKey ?? env.OPENROUTER_API_KEY;
  const getModel = (req?: Pick<LLMRequest, 'model'>) =>
    req?.model ?? options.model ?? env.OPENROUTER_MODEL;
  const getReferer = () => options.referer ?? env.CLIENT_ORIGIN;

  return {
    provider: 'openrouter',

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
          provider: 'openrouter',
          kind: 'unconfigured',
          message: 'OpenRouter provider is not configured',
          retryable: false,
          countsTowardCircuit: false,
        });
      }

      return runOpenAICompatStream({
        provider: 'openrouter',
        endpoint: OPENROUTER_ENDPOINT,
        apiKey,
        model,
        extraHeaders: {
          'HTTP-Referer': getReferer(),
          'X-Title': 'X-Clone-Grok',
        },
        req,
        onDelta,
        fetchFn: options.fetchFn,
        sleepFn: options.sleepFn,
      });
    },
  };
}

export const openrouterAdapter = createOpenRouterAdapter();
