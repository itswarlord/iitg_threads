export type LogTag =
  | '[CACHE HIT]'
  | '[CACHE MISS]'
  | '[CACHE INVALIDATED]'
  | '[CACHE BYPASS]'
  | '[CIRCUIT OPEN]'
  | '[CIRCUIT HALF_OPEN]'
  | '[CIRCUIT RESET]'
  | '[RATE LIMIT]'
  | '[GROK ROUTE]'
  | '[GROK CONTEXT]'
  | '[GROK CHECKPOINT]'
  | '[GROK STREAM]'
  | '[GROK FALLBACK]'
  | '[GROK DONE]'
  | '[DB]'
  | '[SERVER]'
  | '[AUTH]'
  | '[SEED]'
  | '[ERROR]';

export const logger = {
  info(tag: LogTag, message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      console.log(`${tag} ${message}`, meta);
      return;
    }
    console.log(`${tag} ${message}`);
  },

  warn(tag: LogTag, message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      console.warn(`${tag} ${message}`, meta);
      return;
    }
    console.warn(`${tag} ${message}`);
  },

  error(tag: LogTag, message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      console.error(`${tag} ${message}`, meta);
      return;
    }
    console.error(`${tag} ${message}`);
  },
};
