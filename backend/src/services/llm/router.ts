import type { AITag, ProviderId, RouteCategory, RoutingDecisionDTO } from '@shared';
import { isProviderConfigured } from '../../config/env';

export interface ContextTurn {
  id?: string;
  authorHandle: string;
  authorName?: string;
  isAI?: boolean;
  aiTag?: AITag;
  providerUsed?: ProviderId;
  category?: RouteCategory;
  content: string;
  deleted?: boolean;
}

export interface RouteInput {
  triggerTag: AITag;
  content: string;
  threadTurns: number;
  ancestors: ContextTurn[];
  openCircuits?: Set<ProviderId>;
  configuredProviders?: Set<ProviderId>;
}

const ALL_PROVIDERS: ProviderId[] = ['gemini', 'groq', 'openrouter'];

const CATEGORY_TO_PROVIDER: Record<RouteCategory, ProviderId> = {
  coding: 'gemini',
  reasoning: 'gemini',
  quick_qa: 'groq',
  creative: 'openrouter',
  general: 'groq',
};

const PROVIDER_DEFAULT_CATEGORY: Record<ProviderId, RouteCategory> = {
  gemini: 'reasoning',
  groq: 'quick_qa',
  openrouter: 'creative',
};

const CODE_BLOCK_RE = /```[\s\S]*?```|`[^`]+`/;
const STACK_TRACE_RE =
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|Exception|Traceback)\b/g;
const CODING_SYNTAX_RE =
  /\b(?:function|const|async|import|regex|docker|sql|api|git)\b/gi;
const SQL_SELECT_RE = /\bSELECT\s+/;

const REASONING_CUES = [
  /\bwhy\b/i,
  /\bexplain\b/i,
  /\bcompare\b/i,
  /\btrade-?offs?\b/i,
  /\barchitecture\b/i,
  /\bprove\b/i,
  /\bderive\b/i,
  /\balgorithm\b/i,
  /\bcomplexity\b/i,
  /\bstep\s+by\s+step\b/i,
  /\bpros\s+and\s+cons\b/i,
];

const QUICK_QA_CUES = [
  /\bwhat\s+is\b/i,
  /\bwho\s+is\b/i,
  /\bwhen\b/i,
  /\bdefine\b/i,
  /\bconvert\b/i,
  /\btl;?dr\b/i,
  /\bshort\b/i,
  /\bcapital\s+of\b/i,
];

const CREATIVE_CUES = [
  /\bwrite\b/i,
  /\bpoem\b/i,
  /\btweet\b/i,
  /\broast\b/i,
  /\bjoke\b/i,
  /\bpitch\b/i,
  /\brewrite\b/i,
  /\btagline\b/i,
  /\bthread\s+idea\b/i,
  /\bstory\b/i,
];

const REFERENTIAL_CUE_RE =
  /\b(?:that|it|this|fix\s+line|shorter|elaborate|why\s+did|what\s+about)\b/i;

function getDefaultConfiguredProviders(): Set<ProviderId> {
  return new Set(ALL_PROVIDERS.filter((p) => isProviderConfigured(p)));
}

function stripAITags(content: string): string {
  return content
    .replace(/@(?:grok|gemini|groq|openrouter)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function countUniqueMatches(text: string, regex: RegExp): number {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  const re = new RegExp(regex.source, flags);
  const seen = new Set<string>();
  for (const m of text.matchAll(re)) {
    seen.add(m[0].toLowerCase());
  }
  return seen.size;
}

function scorePrompt(
  cleaned: string,
  threadTurns: number,
): Record<RouteCategory, number> {
  let codingHits = 0;
  if (CODE_BLOCK_RE.test(cleaned)) codingHits += 1;
  codingHits += countUniqueMatches(cleaned, STACK_TRACE_RE);
  codingHits += countUniqueMatches(cleaned, CODING_SYNTAX_RE);
  if (SQL_SELECT_RE.test(cleaned)) codingHits += 1;
  const coding = Math.min(9, codingHits * 3);

  let reasoningHits = 0;
  if (cleaned.length > 140) reasoningHits += 1;
  if (threadTurns >= 3) reasoningHits += 1;
  for (const re of REASONING_CUES) {
    if (re.test(cleaned)) reasoningHits += 1;
  }
  const reasoning = Math.min(8, reasoningHits * 2);

  let quickHits = 0;
  const questionCount = cleaned.match(/\?/g)?.length ?? 0;
  if (cleaned.length <= 90 && questionCount === 1) quickHits += 1;
  for (const re of QUICK_QA_CUES) {
    if (re.test(cleaned)) quickHits += 1;
  }
  const quick_qa = Math.min(6, quickHits * 3);

  let creativeHits = 0;
  for (const re of CREATIVE_CUES) {
    if (re.test(cleaned)) creativeHits += 1;
  }
  const creative = Math.min(6, creativeHits * 3);

  return { coding, reasoning, quick_qa, creative, general: 0 };
}

function findNearestGrokAncestor(
  ancestors: ContextTurn[],
): { providerUsed: ProviderId; category?: RouteCategory } | null {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const turn = ancestors[i];
    const isGrokReply =
      turn.providerUsed &&
      (turn.aiTag === 'grok' || (turn.isAI && turn.authorHandle === 'grok'));
    if (isGrokReply && turn.providerUsed) {
      return { providerUsed: turn.providerUsed, category: turn.category };
    }
  }
  return null;
}

function pickWinningCategory(
  scores: Record<RouteCategory, number>,
  cleanedLength: number,
  stickyBucket: RouteCategory | null,
): RouteCategory {
  const scored: RouteCategory[] = ['coding', 'reasoning', 'quick_qa', 'creative'];
  const maxScore = Math.max(...scored.map((c) => scores[c]));
  if (maxScore === 0) return 'general';

  const tied = scored.filter((c) => scores[c] === maxScore);
  if (tied.length === 1) return tied[0];

  if (stickyBucket && tied.includes(stickyBucket)) return stickyBucket;

  const tieProvider: ProviderId = cleanedLength <= 100 ? 'groq' : 'gemini';
  const matchByTieBreaker = tied.find((c) => CATEGORY_TO_PROVIDER[c] === tieProvider);
  return matchByTieBreaker ?? tied[0];
}

function selectGroqTier(
  cleaned: string,
  scores: Record<RouteCategory, number>,
): 'fast' | 'reason' {
  if (scores.coding > 0 || scores.reasoning > 0 || cleaned.length > 100) {
    return 'reason';
  }
  return 'fast';
}

function buildProviderOrder(
  preferred: ProviderId,
  scores: Record<RouteCategory, number>,
  tieProvider: ProviderId,
): ProviderId[] {
  const providerScore: Record<ProviderId, number> = {
    gemini: Math.max(scores.coding, scores.reasoning),
    groq: scores.quick_qa,
    openrouter: scores.creative,
  };
  const rest = ALL_PROVIDERS.filter((p) => p !== preferred).sort((a, b) => {
    const diff = providerScore[b] - providerScore[a];
    if (diff !== 0) return diff;
    if (a === tieProvider) return -1;
    if (b === tieProvider) return 1;
    return 0;
  });
  return [preferred, ...rest];
}

export function decideRoute(input: RouteInput): RoutingDecisionDTO {
  const configured = input.configuredProviders ?? getDefaultConfiguredProviders();
  const openCircuits = input.openCircuits ?? new Set<ProviderId>();
  const cleaned = stripAITags(input.content);
  const scores = scorePrompt(cleaned, input.threadTurns);
  const tieProvider: ProviderId = cleaned.length <= 100 ? 'groq' : 'gemini';

  // Direct provider tags bypass @grok scoring and never substitute an unconfigured provider
  if (input.triggerTag !== 'grok') {
    const requested = input.triggerTag;
    const isConfigured = configured.has(requested);
    const baseCategory = pickWinningCategory(scores, cleaned.length, null);
    const fallbackChain = isConfigured
      ? buildProviderOrder(requested, scores, tieProvider)
          .slice(1)
          .filter((p) => configured.has(p) && !openCircuits.has(p))
      : [];

    return {
      category: baseCategory,
      primaryProvider: requested,
      groqTier: requested === 'groq' ? selectGroqTier(cleaned, scores) : null,
      fallbackChain,
      stickinessApplied: false,
      routingReason: isConfigured
        ? `Direct @${requested} tag routed to ${requested}`
        : `Direct @${requested} tag (provider unconfigured)`,
      scores,
    };
  }

  let stickinessApplied = false;
  let stickyBucket: RouteCategory | null = null;
  const prevGrok = findNearestGrokAncestor(input.ancestors);

  if (
    prevGrok &&
    configured.has(prevGrok.providerUsed) &&
    !openCircuits.has(prevGrok.providerUsed) &&
    (cleaned.length <= 120 || REFERENTIAL_CUE_RE.test(cleaned))
  ) {
    const candidateBucket =
      prevGrok.category && CATEGORY_TO_PROVIDER[prevGrok.category] === prevGrok.providerUsed
        ? prevGrok.category
        : PROVIDER_DEFAULT_CATEGORY[prevGrok.providerUsed];

    const strongShift = (['coding', 'reasoning', 'quick_qa', 'creative'] as RouteCategory[]).some(
      (cat) => cat !== candidateBucket && scores[cat] >= 5,
    );

    if (!strongShift) {
      scores[candidateBucket] += 3;
      stickinessApplied = true;
      stickyBucket = candidateBucket;
    }
  }

  const category = pickWinningCategory(scores, cleaned.length, stickyBucket);
  const naturalProvider =
    category === 'general' ? tieProvider : CATEGORY_TO_PROVIDER[category];
  const candidateOrder = buildProviderOrder(naturalProvider, scores, tieProvider);

  const healthyConfigured = candidateOrder.filter(
    (p) => configured.has(p) && !openCircuits.has(p),
  );
  const openConfigured = candidateOrder.filter(
    (p) => configured.has(p) && openCircuits.has(p),
  );

  let primaryProvider = naturalProvider;
  let fallbackChain: ProviderId[] = [];
  let reasonSuffix = '';

  if (healthyConfigured.length > 0) {
    primaryProvider = healthyConfigured[0];
    fallbackChain = healthyConfigured.slice(1);
    if (primaryProvider !== naturalProvider) {
      reasonSuffix = openCircuits.has(naturalProvider)
        ? ` (${naturalProvider} circuit OPEN)`
        : ` (${naturalProvider} unconfigured)`;
    }
  } else if (openConfigured.length > 0) {
    primaryProvider = openConfigured[0];
    reasonSuffix = ' (all configured circuits OPEN)';
  } else {
    reasonSuffix = ' (no providers configured)';
  }

  const categoryLabel: Record<RouteCategory, string> = {
    coding: 'Coding/debugging cues',
    reasoning: 'Reasoning/analysis cues',
    quick_qa: 'Quick Q&A cues',
    creative: 'Creative/rewriting cues',
    general: cleaned.length <= 100 ? 'Short prompt tie-breaker' : 'Long prompt tie-breaker',
  };

  const stickinessSuffix = stickinessApplied ? ' (+3 branch continuity)' : '';
  const routingReason = `${categoryLabel[category]}${stickinessSuffix} routed to ${primaryProvider}${reasonSuffix}`;

  return {
    category,
    primaryProvider,
    groqTier: primaryProvider === 'groq' ? selectGroqTier(cleaned, scores) : null,
    fallbackChain,
    stickinessApplied,
    routingReason,
    scores,
  };
}
