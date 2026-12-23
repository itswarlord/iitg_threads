import type { ProviderId } from '@shared';
import type { LLMMessage } from '../context';

export interface LLMRequest {
  model?: string;
  groqTier?: 'fast' | 'reason';
  systemPrompt: string;
  messages: LLMMessage[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  onAttemptReset?: () => void;
}

export interface LLMResult {
  content: string;
  modelUsed: string;
  promptTokens: number;
  completionTokens: number;
}

export type ProviderErrorKind =
  | 'auth'
  | 'rate_limit'
  | 'server'
  | 'timeout'
  | 'network'
  | 'bad_request'
  | 'unconfigured'
  | 'empty_response';

export class ProviderError extends Error {
  readonly provider: ProviderId;
  readonly kind: ProviderErrorKind;
  readonly statusCode?: number;
  readonly retryable: boolean;
  readonly shouldOpenCircuitImmediate: boolean;
  readonly countsTowardCircuit: boolean;

  constructor(params: {
    provider: ProviderId;
    kind: ProviderErrorKind;
    message: string;
    statusCode?: number;
    retryable: boolean;
    shouldOpenCircuitImmediate?: boolean;
    countsTowardCircuit: boolean;
  }) {
    super(params.message);
    this.name = 'ProviderError';
    this.provider = params.provider;
    this.kind = params.kind;
    this.statusCode = params.statusCode;
    this.retryable = params.retryable;
    this.shouldOpenCircuitImmediate = Boolean(params.shouldOpenCircuitImmediate);
    this.countsTowardCircuit = params.countsTowardCircuit;
  }
}

export function classifyHttpError(
  provider: ProviderId,
  status: number,
  detail?: string,
): ProviderError {
  const suffix = detail ? `: ${detail.slice(0, 180)}` : '';
  if (status === 401 || status === 403) {
    return new ProviderError({
      provider,
      kind: 'auth',
      statusCode: status,
      message: `${provider} authentication failed (HTTP ${status})${suffix}`,
      retryable: false,
      shouldOpenCircuitImmediate: true,
      countsTowardCircuit: true,
    });
  }
  if (status === 429) {
    return new ProviderError({
      provider,
      kind: 'rate_limit',
      statusCode: status,
      message: `${provider} rate limit reached (HTTP 429)${suffix}`,
      retryable: true,
      countsTowardCircuit: true,
    });
  }
  if (status >= 500) {
    return new ProviderError({
      provider,
      kind: 'server',
      statusCode: status,
      message: `${provider} upstream error (HTTP ${status})${suffix}`,
      retryable: true,
      countsTowardCircuit: true,
    });
  }
  return new ProviderError({
    provider,
    kind: 'bad_request',
    statusCode: status,
    message: `${provider} rejected request (HTTP ${status})${suffix}`,
    retryable: false,
    countsTowardCircuit: false,
  });
}

export function classifyThrownError(provider: ProviderId, err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof Error && err.name === 'AbortError') {
    return new ProviderError({
      provider,
      kind: 'timeout',
      message: `${provider} request timed out`,
      retryable: true,
      countsTowardCircuit: true,
    });
  }
  const msg = err instanceof Error ? err.message : String(err);
  return new ProviderError({
    provider,
    kind: 'network',
    message: `${provider} network failure: ${msg}`,
    retryable: true,
    countsTowardCircuit: true,
  });
}

export interface ProviderAdapter {
  readonly provider: ProviderId;
  isConfigured(): boolean;
  resolveModel(req?: Pick<LLMRequest, 'model' | 'groqTier'>): string;
  generateStream(req: LLMRequest, onDelta: (chunk: string) => boolean | void): Promise<LLMResult>;
}
