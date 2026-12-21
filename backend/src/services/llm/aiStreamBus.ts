import { EventEmitter } from 'node:events';
import type { PostDTO, SSEEvent } from '@shared';

type SSEMetaData = Extract<SSEEvent, { type: 'meta' }>['data'];
type SSEErrorData = Extract<SSEEvent, { type: 'error' }>['data'];

export interface StreamSnapshot {
  triggerAuthorId: string;
  meta?: SSEMetaData;
  buffer: string;
  done: boolean;
  finalPost?: PostDTO;
  error?: SSEErrorData;
}

interface InternalStreamEntry extends StreamSnapshot {
  targetPostId?: string;
  evictTimer?: ReturnType<typeof setTimeout>;
}

export type SubscribeResult =
  | { ok: true; unsubscribe: () => void }
  | { ok: false; reason: 'not_found' | 'forbidden' };

const POST_COMPLETION_TTL_MS = 60_000;

class AIStreamBus {
  private readonly streams = new Map<string, InternalStreamEntry>();
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  initStream(pendingId: string, triggerAuthorId: string, targetPostId?: string): void {
    const prev = this.streams.get(pendingId);
    if (prev?.evictTimer) {
      clearTimeout(prev.evictTimer);
    }
    this.streams.set(pendingId, {
      triggerAuthorId,
      ...(targetPostId ? { targetPostId } : {}),
      buffer: '',
      done: false,
    });
  }

  hasActiveStreamForTarget(postId: string): boolean {
    for (const entry of this.streams.values()) {
      if (!entry.done && entry.targetPostId === postId) {
        return true;
      }
    }
    return false;
  }

  emitMeta(pendingId: string, data: SSEMetaData): void {
    const entry = this.streams.get(pendingId);
    if (!entry || entry.done) return;
    entry.meta = data;
    this.emitter.emit(pendingId, { type: 'meta', data } satisfies SSEEvent);
  }

  emitDelta(pendingId: string, chunk: string): void {
    if (!chunk) return;
    const entry = this.streams.get(pendingId);
    if (!entry || entry.done) return;
    entry.buffer += chunk;
    this.emitter.emit(pendingId, { type: 'delta', data: { chunk } } satisfies SSEEvent);
  }

  emitDone(pendingId: string, post: PostDTO): void {
    const entry = this.streams.get(pendingId);
    if (!entry || entry.done) return;
    entry.done = true;
    entry.finalPost = post;
    this.scheduleEviction(pendingId, entry);
    this.emitter.emit(pendingId, { type: 'done', data: { post } } satisfies SSEEvent);
  }

  emitError(pendingId: string, message: string, failedPost?: PostDTO): void {
    const entry = this.streams.get(pendingId);
    if (!entry || entry.done) return;
    entry.done = true;
    entry.error = {
      message,
      ...(failedPost ? { failedPost } : {}),
    };
    this.scheduleEviction(pendingId, entry);
    this.emitter.emit(pendingId, { type: 'error', data: entry.error } satisfies SSEEvent);
  }

  getSnapshot(pendingId: string): StreamSnapshot | null {
    const entry = this.streams.get(pendingId);
    if (!entry) return null;
    return {
      triggerAuthorId: entry.triggerAuthorId,
      meta: entry.meta,
      buffer: entry.buffer,
      done: entry.done,
      finalPost: entry.finalPost,
      error: entry.error,
    };
  }

  subscribe(
    pendingId: string,
    viewerId: string,
    listener: (event: SSEEvent) => void,
  ): SubscribeResult {
    const entry = this.streams.get(pendingId);
    if (!entry) {
      return { ok: false, reason: 'not_found' };
    }
    if (entry.triggerAuthorId !== viewerId) {
      return { ok: false, reason: 'forbidden' };
    }

    if (entry.meta) {
      listener({ type: 'meta', data: entry.meta });
    }
    if (entry.buffer.length > 0) {
      listener({ type: 'delta', data: { chunk: entry.buffer } });
    }
    if (entry.done) {
      if (entry.finalPost) {
        listener({ type: 'done', data: { post: entry.finalPost } });
      } else if (entry.error) {
        listener({ type: 'error', data: entry.error });
      }
      return { ok: true, unsubscribe: () => {} };
    }

    this.emitter.on(pendingId, listener);
    return {
      ok: true,
      unsubscribe: () => {
        this.emitter.off(pendingId, listener);
      },
    };
  }

  clearAllForTests(): void {
    for (const [id, entry] of this.streams.entries()) {
      if (entry.evictTimer) clearTimeout(entry.evictTimer);
      this.emitter.removeAllListeners(id);
    }
    this.streams.clear();
  }

  private scheduleEviction(pendingId: string, entry: InternalStreamEntry): void {
    if (entry.evictTimer) clearTimeout(entry.evictTimer);
    const timer = setTimeout(() => {
      this.streams.delete(pendingId);
      this.emitter.removeAllListeners(pendingId);
    }, POST_COMPLETION_TTL_MS);
    timer.unref?.();
    entry.evictTimer = timer;
  }
}

export const aiStreamBus = new AIStreamBus();
