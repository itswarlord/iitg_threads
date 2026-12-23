import { env } from '../../config/env';
import { PostModel } from '../../models/Post';
import { logger } from '../../utils/logger';
import { escapeContextDelimiters } from '../../utils/security';
import {
  acquireCheckpointLock,
  checkAndRecordRateLimit,
  getCircuitState,
  releaseCheckpointLock,
} from '../cache.service';
import {
  type ContextPostNode,
  defaultFetchPostById,
  idStr,
  walkBranchAncestors,
} from './context';
import type { ContextTurn } from './router';

export interface SavedCheckpoint {
  summary: string;
  throughPostId: string;
  throughDepth: number;
  mode: 'llm' | 'heuristic';
  updatedAt: Date;
}

export interface CheckpointDeps {
  fetchPostById?: (id: string) => Promise<ContextPostNode | null>;
  acquireLock?: (key: string, ttlSeconds: number) => Promise<boolean>;
  releaseLock?: (key: string) => Promise<void>;
  isGroqCircuitOpen?: () => Promise<boolean>;
  consumeSummarizerQuota?: () => Promise<boolean>;
  summarizeWithLLM?: (prompt: string) => Promise<string>;
  saveCheckpoint?: (boundaryPostId: string, checkpoint: SavedCheckpoint) => Promise<void>;
}

const MIN_BRANCH_DEPTH = 8;
const KEEP_RAW_TAIL = 4;
const MIN_TURNS_TO_SUMMARIZE = 4;
const LOCK_TTL_SEC = 30;
const LLM_INPUT_MAX_CHARS = 3500;
const LLM_SUMMARY_MAX_CHARS = 1200;
const HEURISTIC_SUMMARY_MAX_CHARS = 1000;
const LLM_TIMEOUT_MS = 6000;
const LLM_MAX_TOKENS = 280;

const CONSTRAINT_RE =
  /\b(?:must|never|always|avoid|limit|max|min|cap|require|only|don't|do not|should)\b/i;

function clampText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function buildHeuristicSummary(turns: ContextTurn[], prevSummary?: string): string {
  const lines: string[] = [];
  const seen = new Set<string>();

  const pushLine = (line: string) => {
    const normalized = line.replace(/\s+/g, ' ').trim();
    if (!normalized || seen.has(normalized.toLowerCase())) return;
    seen.add(normalized.toLowerCase());
    lines.push(normalized.startsWith('- ') ? normalized : `- ${normalized}`);
  };

  if (prevSummary) {
    for (const rawLine of prevSummary.split('\n')) {
      if (lines.join('\n').length >= 360) break;
      pushLine(rawLine);
    }
  }

  const codeRefs = new Set<string>();
  const questions: string[] = [];
  const constraints: string[] = [];
  const attributed: string[] = [];

  for (const turn of turns) {
    if (turn.deleted || !turn.content.trim()) continue;

    for (const match of turn.content.matchAll(/`([^`]{2,48})`/g)) {
      codeRefs.add(`\`${match[1].trim()}\``);
    }

    const sentences = splitSentences(turn.content);
    if (sentences.length > 0) {
      attributed.push(`@${turn.authorHandle}: ${clampText(sentences[0], 120)}`);
    }

    for (const s of sentences) {
      if (s.includes('?')) {
        questions.push(`Open question (@${turn.authorHandle}): ${clampText(s, 140)}`);
      } else if (CONSTRAINT_RE.test(s)) {
        constraints.push(clampText(s, 140));
      }
    }
  }

  for (const c of constraints.slice(0, 4)) pushLine(c);
  for (const q of questions.slice(0, 3)) pushLine(q);
  if (codeRefs.size > 0) {
    pushLine(`Key identifiers: ${Array.from(codeRefs).slice(0, 8).join(', ')}`);
  }
  for (const a of attributed.slice(-4)) pushLine(a);

  let out = '';
  for (const line of lines) {
    const next = out ? `${out}\n${line}` : line;
    if (next.length > HEURISTIC_SUMMARY_MAX_CHARS) break;
    out = next;
  }

  return clampText(out || '- Branch discussion summarized.', HEURISTIC_SUMMARY_MAX_CHARS);
}

async function defaultSummarizeWithGroq(prompt: string): Promise<string> {
  if (!env.GROQ_API_KEY || !env.GROQ_MODEL_FAST) {
    throw new Error('GROQ_MODEL_FAST not configured');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  timer.unref?.();

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.GROQ_MODEL_FAST,
        max_tokens: LLM_MAX_TOKENS,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content:
              'Summarize the thread turns into dense bullets covering facts, decisions, constraints, code identifiers, open questions, and stances. Stay under 1100 characters.',
          },
          { role: 'user', content: prompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Groq summarizer HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim() ?? '';
    if (!text) {
      throw new Error('Empty Groq summarizer response');
    }
    return clampText(text, LLM_SUMMARY_MAX_CHARS);
  } finally {
    clearTimeout(timer);
  }
}

async function defaultSaveCheckpoint(
  boundaryPostId: string,
  checkpoint: SavedCheckpoint,
): Promise<void> {
  await PostModel.updateOne({ _id: boundaryPostId }, { $set: { contextCheckpoint: checkpoint } });
}

function buildLLMInput(turns: ContextTurn[], prevSummary?: string): string {
  const parts: string[] = [];
  if (prevSummary) {
    parts.push(`Previous summary:\n${escapeContextDelimiters(prevSummary)}`);
  }
  parts.push(
    'Turns to fold into summary:\n' +
      turns.map((t) => `[@${t.authorHandle}]: ${escapeContextDelimiters(t.content)}`).join('\n'),
  );
  return clampText(parts.join('\n\n'), LLM_INPUT_MAX_CHARS);
}

function nodeToContextTurn(node: ContextPostNode): ContextTurn {
  const deleted = node.deletedAt !== null && node.deletedAt !== undefined;
  const author =
    node.author && typeof node.author === 'object' && 'handle' in node.author
      ? (node.author as { handle?: string; isAI?: boolean })
      : {};
  return {
    id: idStr(node._id) ?? undefined,
    authorHandle: deleted ? 'deleted' : author.handle || 'user',
    isAI: deleted ? false : Boolean(author.isAI),
    content: deleted ? '[Post deleted]' : node.content ?? '',
    deleted,
  };
}

export async function maybeCheckpointSummary(
  input: { parentPostId: string; rootPostId: string },
  deps?: CheckpointDeps,
): Promise<void> {
  const fetchPostById = deps?.fetchPostById ?? defaultFetchPostById;
  const acquireLock = deps?.acquireLock ?? acquireCheckpointLock;
  const releaseLock = deps?.releaseLock ?? releaseCheckpointLock;
  const isGroqCircuitOpen =
    deps?.isGroqCircuitOpen ?? (async () => (await getCircuitState('groq')).state === 'OPEN');
  const consumeSummarizerQuota =
    deps?.consumeSummarizerQuota ??
    (async () =>
      (
        await checkAndRecordRateLimit(
          'ratelimit:summarizer:global',
          env.AI_SUMMARIZER_MAX_PER_MIN,
        )
      ).allowed);
  const saveCheckpoint = deps?.saveCheckpoint ?? defaultSaveCheckpoint;

  const { nodes } = await walkBranchAncestors(input.parentPostId, new Set(), fetchPostById);
  const branchTurns = nodes.filter(
    (n) => idStr(n.parentPostId) !== null && idStr(n._id) !== input.rootPostId,
  );
  const branchDepth = branchTurns.length;
  if (branchDepth < MIN_BRANCH_DEPTH) return;

  let prevSummary: string | undefined;
  let unsummarizedStartIdx = 0;
  for (let i = branchTurns.length - 1; i >= 0; i--) {
    const ckpt = branchTurns[i].contextCheckpoint;
    if (ckpt && ckpt.summary) {
      prevSummary = ckpt.summary;
      unsummarizedStartIdx = i + 1;
      break;
    }
  }

  const unsummarized = branchTurns.slice(unsummarizedStartIdx);
  const toSummarizeNodes = unsummarized.slice(0, -KEEP_RAW_TAIL);
  if (toSummarizeNodes.length < MIN_TURNS_TO_SUMMARIZE) return;

  const lockKey = `lock:checkpoint:${input.parentPostId}`;
  const acquired = await acquireLock(lockKey, LOCK_TTL_SEC);
  if (!acquired) return;

  try {
    const boundaryNode = toSummarizeNodes[toSummarizeNodes.length - 1];
    const boundaryPostId = idStr(boundaryNode._id);
    if (!boundaryPostId) return;

    const throughDepth =
      branchTurns.findIndex((n) => idStr(n._id) === boundaryPostId) + 1;
    const summaryTurns = toSummarizeNodes.map(nodeToContextTurn);

    let summary = '';
    let mode: 'llm' | 'heuristic' = 'heuristic';

    const groqOpen = await isGroqCircuitOpen();
    const quotaAllowed = !groqOpen && (await consumeSummarizerQuota());
    const canCallLLM =
      quotaAllowed &&
      (Boolean(deps?.summarizeWithLLM) || Boolean(env.GROQ_API_KEY && env.GROQ_MODEL_FAST));

    if (canCallLLM) {
      try {
        const prompt = buildLLMInput(summaryTurns, prevSummary);
        const llmFn = deps?.summarizeWithLLM ?? defaultSummarizeWithGroq;
        const llmOut = clampText(await llmFn(prompt), LLM_SUMMARY_MAX_CHARS);
        if (llmOut) {
          summary = llmOut;
          mode = 'llm';
        }
      } catch (err) {
        logger.warn('[GROK CHECKPOINT]', 'LLM summarizer failed, using heuristic fallback', {
          error: err instanceof Error ? err.message : String(err),
          parentPostId: input.parentPostId,
        });
      }
    }

    if (!summary) {
      summary = buildHeuristicSummary(summaryTurns, prevSummary);
      mode = 'heuristic';
    }

    await saveCheckpoint(boundaryPostId, {
      summary,
      throughPostId: boundaryPostId,
      throughDepth,
      mode,
      updatedAt: new Date(),
    });

    logger.info('[GROK CHECKPOINT]', `Saved ${mode} checkpoint at depth ${throughDepth}`, {
      boundaryPostId,
      parentPostId: input.parentPostId,
    });
  } finally {
    await releaseLock(lockKey);
  }
}
