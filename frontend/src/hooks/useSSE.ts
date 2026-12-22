import { useEffect, useRef, useState } from 'react';
import type { PendingAIReplyDTO, PostDTO, SSEEvent } from '@shared';
import { getStoredUserId } from '../api/client';
import type { StreamingMetaPreview } from '../components/post/StreamingReplyCard';

export type SSEMetaData = Extract<SSEEvent, { type: 'meta' }>['data'];
export type SSEErrorData = Extract<SSEEvent, { type: 'error' }>['data'];

export interface StreamState {
  pending: PendingAIReplyDTO;
  content: string;
  meta: StreamingMetaPreview | null;
  status: 'streaming' | 'done' | 'error';
  error: string | null;
}

export interface UseSSECallbacks {
  onMeta?: (pending: PendingAIReplyDTO, meta: SSEMetaData) => void;
  onDelta?: (pending: PendingAIReplyDTO, chunk: string) => void;
  onDone?: (pending: PendingAIReplyDTO, post: PostDTO) => void;
  onError?: (pending: PendingAIReplyDTO, error: SSEErrorData) => void;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

async function readErrorMessage(res: Response): Promise<string> {
  try {
    const payload = (await res.json()) as { error?: { message?: unknown } };
    if (typeof payload?.error?.message === 'string' && payload.error.message.trim()) {
      return payload.error.message;
    }
  } catch {
    // Ignore non-JSON error bodies
  }
  return res.statusText || `AI stream failed (${res.status})`;
}

/**
 * Consumes concurrent SSE streams (`GET /api/posts/:pendingId/stream`) via `fetch` + `ReadableStream`.
 * Adds `x-user-id` from storage and aborts cleanly on item removal or unmount without duplicating streams.
 */
export function useSSE(
  pendingReplies: PendingAIReplyDTO[],
  callbacks?: UseSSECallbacks,
): { streamsById: Record<string, StreamState> } {
  const [streamsById, setStreamsById] = useState<Record<string, StreamState>>({});

  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const activeControllersRef = useRef<Map<string, AbortController>>(new Map());
  const startedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const currentIds = new Set(pendingReplies.map((item) => item.pendingId));

    for (const [id, controller] of activeControllersRef.current.entries()) {
      if (!currentIds.has(id)) {
        controller.abort();
        activeControllersRef.current.delete(id);
      }
    }
    for (const id of startedIdsRef.current) {
      if (!currentIds.has(id)) {
        startedIdsRef.current.delete(id);
      }
    }

    setStreamsById((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of Object.keys(next)) {
        if (!currentIds.has(id)) {
          delete next[id];
          changed = true;
        }
      }
      for (const pending of pendingReplies) {
        if (!next[pending.pendingId]) {
          next[pending.pendingId] = {
            pending,
            content: '',
            meta: null,
            status: 'streaming',
            error: null,
          };
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    const startStream = async (pending: PendingAIReplyDTO, controller: AbortController) => {
      const { pendingId } = pending;
      let terminalReceived = false;

      const failStream = (errData: SSEErrorData) => {
        if (terminalReceived || controller.signal.aborted) return;
        terminalReceived = true;
        setStreamsById((prev) => {
          const cur = prev[pendingId];
          if (!cur) return prev;
          return { ...prev, [pendingId]: { ...cur, status: 'error', error: errData.message } };
        });
        callbacksRef.current?.onError?.(pending, errData);
      };

      try {
        const headers = new Headers({ Accept: 'text/event-stream' });
        const storedUserId = getStoredUserId();
        if (storedUserId) {
          headers.set('x-user-id', storedUserId);
        }

        const res = await fetch(`/api/posts/${encodeURIComponent(pendingId)}/stream`, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });

        if (!res.ok) {
          failStream({ message: await readErrorMessage(res) });
          return;
        }
        if (!res.body) {
          failStream({ message: 'Streaming response body unavailable' });
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let lineBuffer = '';
        let eventType = 'message';
        let dataLines: string[] = [];

        const dispatchEvent = () => {
          if (dataLines.length === 0) {
            eventType = 'message';
            return;
          }
          const rawData = dataLines.join('\n');
          const type = eventType;
          eventType = 'message';
          dataLines = [];

          let parsed: unknown;
          try {
            parsed = JSON.parse(rawData);
          } catch {
            return;
          }

          if (type === 'meta') {
            const meta = parsed as SSEMetaData;
            setStreamsById((prev) => {
              const cur = prev[pendingId];
              if (!cur) return prev;
              return { ...prev, [pendingId]: { ...cur, meta } };
            });
            callbacksRef.current?.onMeta?.(pending, meta);
          } else if (type === 'delta') {
            const chunk = typeof (parsed as { chunk?: unknown })?.chunk === 'string'
              ? (parsed as { chunk: string }).chunk
              : '';
            if (!chunk) return;
            setStreamsById((prev) => {
              const cur = prev[pendingId];
              if (!cur) return prev;
              return { ...prev, [pendingId]: { ...cur, content: cur.content + chunk } };
            });
            callbacksRef.current?.onDelta?.(pending, chunk);
          } else if (type === 'done') {
            const candidate = (parsed as { post?: unknown } | null)?.post;
            if (
              !candidate ||
              typeof candidate !== 'object' ||
              typeof (candidate as { id?: unknown }).id !== 'string' ||
              !(candidate as { id: string }).id.trim()
            ) {
              failStream({ message: 'Received malformed AI response payload' });
              return;
            }
            terminalReceived = true;
            const post = candidate as PostDTO;
            setStreamsById((prev) => {
              const cur = prev[pendingId];
              if (!cur) return prev;
              return { ...prev, [pendingId]: { ...cur, status: 'done' } };
            });
            callbacksRef.current?.onDone?.(pending, post);
          } else if (type === 'error') {
            const errData = parsed as SSEErrorData;
            failStream({
              message: errData?.message || 'AI generation failed',
              failedPost: errData?.failedPost,
            });
          }
        };

        const processLine = (rawLine: string) => {
          const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
          if (line === '') {
            dispatchEvent();
            return;
          }
          if (line.startsWith(':')) return;

          const colonIdx = line.indexOf(':');
          const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
          let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
          if (value.startsWith(' ')) {
            value = value.slice(1);
          }

          if (field === 'event') {
            eventType = value;
          } else if (field === 'data') {
            dataLines.push(value);
          }
        };

        while (!controller.signal.aborted && !terminalReceived) {
          const { value, done } = await reader.read();
          if (value) {
            lineBuffer += decoder.decode(value, { stream: !done });
            const lines = lineBuffer.split('\n');
            lineBuffer = lines.pop() ?? '';
            for (const line of lines) {
              processLine(line);
            }
          }
          if (done) {
            lineBuffer += decoder.decode();
            if (lineBuffer) {
              processLine(lineBuffer);
              lineBuffer = '';
            }
            if (dataLines.length > 0) {
              dispatchEvent();
            }
            break;
          }
        }

        if (terminalReceived) {
          reader.cancel().catch(() => {});
        } else if (!controller.signal.aborted) {
          failStream({ message: 'AI stream ended before completion' });
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        failStream({
          message: err instanceof Error ? err.message : 'AI stream connection failed',
        });
      } finally {
        if (activeControllersRef.current.get(pendingId) === controller) {
          activeControllersRef.current.delete(pendingId);
        }
      }
    };

    for (const pending of pendingReplies) {
      if (startedIdsRef.current.has(pending.pendingId)) continue;
      startedIdsRef.current.add(pending.pendingId);
      const controller = new AbortController();
      activeControllersRef.current.set(pending.pendingId, controller);
      void startStream(pending, controller);
    }
  }, [pendingReplies]);

  useEffect(() => {
    const controllers = activeControllersRef.current;
    const startedIds = startedIdsRef.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
      startedIds.clear();
    };
  }, []);

  return { streamsById };
}
