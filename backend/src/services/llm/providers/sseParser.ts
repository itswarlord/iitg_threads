import type { ProviderId } from '@shared';
import { env } from '../../../config/env';
import { withRetry } from '../../../utils/retry';
import {
  classifyHttpError,
  classifyThrownError,
  type LLMRequest,
  type LLMResult,
  ProviderError,
} from './types';

export type FetchFn = typeof fetch;

/**
 * Parses an SSE ReadableStream<Uint8Array> and invokes onData for each non-[DONE] payload.
 */
export async function parseSSEStream(
  body: ReadableStream<Uint8Array>,
  onData: (payload: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let remainder = '';
  let dataLines: string[] = [];

  const flushEvent = () => {
    if (dataLines.length === 0) return;
    const payload = dataLines.join('\n').trim();
    dataLines = [];
    if (payload && payload !== '[DONE]') {
      onData(payload);
    }
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      flushEvent();
      return;
    }
    if (line.startsWith(':')) return;
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      remainder += decoder.decode(value, { stream: true });
      const lines = remainder.split('\n');
      remainder = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    }

    remainder += decoder.decode();
    if (remainder.length > 0) {
      processLine(remainder);
    }
    flushEvent();
  } finally {
    reader.releaseLock();
  }
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimatePromptTokens(req: LLMRequest): number {
  const chars =
    req.systemPrompt.length + req.messages.reduce((sum, m) => sum + m.content.length, 0);
  return estimateTokens('x'.repeat(chars));
}

export function parseSSEJson<T>(provider: ProviderId, payload: string): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new ProviderError({
      provider,
      kind: 'server',
      message: `${provider} returned malformed SSE payload`,
      retryable: true,
      countsTowardCircuit: true,
    });
  }

  if (parsed && typeof parsed === 'object' && 'error' in parsed) {
    const errVal = (parsed as { error?: unknown }).error;
    if (errVal) {
      let status = 502;
      let detail = 'Upstream stream error';
      if (typeof errVal === 'string') {
        detail = errVal;
      } else if (typeof errVal === 'object') {
        const obj = errVal as { message?: unknown; code?: unknown; status?: unknown };
        if (typeof obj.message === 'string' && obj.message.trim()) {
          detail = obj.message.trim();
        }
        const numericCode =
          typeof obj.code === 'number'
            ? obj.code
            : typeof obj.status === 'number'
              ? obj.status
              : typeof obj.code === 'string' && /^\d+$/.test(obj.code)
                ? Number(obj.code)
                : undefined;
        if (numericCode && numericCode >= 400 && numericCode < 600) {
          status = numericCode;
        } else if (typeof obj.status === 'string' && obj.status.toUpperCase() === 'RESOURCE_EXHAUSTED') {
          status = 429;
        }
      }
      throw classifyHttpError(provider, status, detail);
    }
  }

  return parsed as T;
}

export async function readErrorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    return text.trim().slice(0, 200);
  } catch {
    return '';
  }
}

/**
 * Runs a provider call with AbortController timeout, non-streaming fallback before first chunk,
 * and 1 jittered backoff retry on transient errors (429 / 5xx / timeout / network).
 */
export async function executeProviderWithFallback(params: {
  provider: ProviderId;
  timeoutMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  onDelta: (chunk: string) => boolean | void;
  onReset?: () => void;
  streamCall: (signal: AbortSignal, emitChunk: (chunk: string) => void) => Promise<LLMResult>;
  nonStreamCall: (signal: AbortSignal) => Promise<LLMResult>;
}): Promise<LLMResult> {
  const timeoutMs = params.timeoutMs ?? env.AI_TIMEOUT_MS;
  let emittedAnyChunk = false;
  let attempt = 0;

  const resetBuffered = () => {
    if (!emittedAnyChunk) params.onReset?.();
  };

  const runWithAbort = async <T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      return await fn(controller.signal);
    } catch (err) {
      throw classifyThrownError(params.provider, err);
    } finally {
      clearTimeout(timer);
    }
  };

  return withRetry(
    async () => {
      if (attempt > 0) resetBuffered();
      attempt += 1;
      try {
        return await runWithAbort((signal) =>
          params.streamCall(signal, (chunk) => {
            if (!chunk) return;
            if (params.onDelta(chunk) !== false) {
              emittedAnyChunk = true;
            }
          }),
        );
      } catch (err) {
        const classified = classifyThrownError(params.provider, err);
        const canNonStreamFallback =
          !emittedAnyChunk &&
          classified.kind !== 'auth' &&
          classified.kind !== 'bad_request' &&
          classified.kind !== 'rate_limit' &&
          classified.kind !== 'timeout';

        if (!canNonStreamFallback) {
          throw classified;
        }

        resetBuffered();
        const fallbackResult = await runWithAbort((signal) => params.nonStreamCall(signal));
        if (fallbackResult.content && params.onDelta(fallbackResult.content) !== false) {
          emittedAnyChunk = true;
        }
        return fallbackResult;
      }
    },
    {
      maxRetries: 1,
      baseMs: 500,
      sleepFn: params.sleepFn,
      shouldRetry: (err) => {
        if (emittedAnyChunk) return false;
        const classified = classifyThrownError(params.provider, err);
        return classified.retryable;
      },
    },
  );
}

interface OpenAICompatChunk {
  choices?: Array<{
    delta?: { content?: string };
    message?: { content?: string };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
  x_groq?: {
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
    };
  };
}

/**
 * Shared OpenAI-compatible Chat Completions transport for Groq and OpenRouter.
 */
export async function runOpenAICompatStream(params: {
  provider: ProviderId;
  endpoint: string;
  apiKey: string;
  model: string;
  extraHeaders?: Record<string, string>;
  req: LLMRequest;
  onDelta: (chunk: string) => boolean | void;
  fetchFn?: FetchFn;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<LLMResult> {
  const fetchFn = params.fetchFn ?? fetch;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${params.apiKey}`,
    ...params.extraHeaders,
  };

  const baseBody = {
    model: params.model,
    messages: [{ role: 'system', content: params.req.systemPrompt }, ...params.req.messages],
    max_tokens: params.req.maxTokens ?? 700,
    temperature: params.req.temperature ?? 0.7,
  };

  const postChat = async (stream: boolean, signal: AbortSignal): Promise<Response> => {
    const res = await fetchFn(params.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...baseBody, stream }),
      signal,
    });
    if (!res.ok) {
      throw classifyHttpError(params.provider, res.status, await readErrorDetail(res));
    }
    return res;
  };

  return executeProviderWithFallback({
    provider: params.provider,
    timeoutMs: params.req.timeoutMs,
    sleepFn: params.sleepFn,
    onDelta: params.onDelta,
    onReset: params.req.onAttemptReset,
    streamCall: async (signal, emitChunk) => {
      const res = await postChat(true, signal);
      if (!res.body) {
        throw new ProviderError({
          provider: params.provider,
          kind: 'empty_response',
          message: `${params.provider} returned empty response stream`,
          retryable: true,
          countsTowardCircuit: true,
        });
      }

      let fullText = '';
      let promptTokens = 0;
      let completionTokens = 0;

      await parseSSEStream(res.body, (payload) => {
        const parsed = parseSSEJson<OpenAICompatChunk>(params.provider, payload);
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) {
          fullText += delta;
          emitChunk(delta);
        }
        const usage = parsed.usage ?? parsed.x_groq?.usage;
        if (usage?.prompt_tokens) promptTokens = usage.prompt_tokens;
        if (usage?.completion_tokens) completionTokens = usage.completion_tokens;
      });

      if (!fullText.trim()) {
        throw new ProviderError({
          provider: params.provider,
          kind: 'empty_response',
          message: `${params.provider} returned empty completion`,
          retryable: true,
          countsTowardCircuit: true,
        });
      }

      return {
        content: fullText,
        modelUsed: params.model,
        promptTokens: promptTokens || estimatePromptTokens(params.req),
        completionTokens: completionTokens || estimateTokens(fullText),
      };
    },
    nonStreamCall: async (signal) => {
      const res = await postChat(false, signal);
      const data = (await res.json()) as OpenAICompatChunk;
      const content = data.choices?.[0]?.message?.content?.trim() ?? '';
      if (!content) {
        throw new ProviderError({
          provider: params.provider,
          kind: 'empty_response',
          message: `${params.provider} returned empty non-stream completion`,
          retryable: true,
          countsTowardCircuit: true,
        });
      }
      return {
        content,
        modelUsed: params.model,
        promptTokens: data.usage?.prompt_tokens || estimatePromptTokens(params.req),
        completionTokens: data.usage?.completion_tokens || estimateTokens(content),
      };
    },
  });
}
