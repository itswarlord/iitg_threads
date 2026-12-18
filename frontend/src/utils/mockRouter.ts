import type { PostDTO, ProviderHealthDTO, ProviderId, RouteCategory, RoutingDecisionDTO } from '@shared';

const CATEGORY_TO_PROVIDER: Record<RouteCategory, ProviderId> = {
  coding: 'gemini',
  reasoning: 'gemini',
  quick_qa: 'groq',
  creative: 'openrouter',
  general: 'groq',
};

const CODING_CUES = [
  /```[\s\S]*?```/,
  /`[^`]+`/,
  /\b(TypeError|ReferenceError|SyntaxError|Exception|Traceback)\b/,
  /\b(function|const|async|await|SELECT|import|regex|Docker|SQL|API|git)\b/i,
];

const REASONING_CUES = [
  /\b(why|explain|compare|trade-off|architecture|prove|derive|algorithm|complexity|step by step|pros and cons)\b/i,
];

const QUICK_QA_CUES = [
  /\b(what is|who is|when|define|convert|tl;dr|short|capital of)\b/i,
];

const CREATIVE_CUES = [
  /\b(write|poem|tweet|roast|joke|pitch|rewrite|tagline|thread idea|story)\b/i,
];

const REFERENTIAL_CUES = /\b(that|it|this|fix line|shorter|elaborate|why did|what about)\b/i;

export function scoreMockRoute(
  content: string,
  providers: ProviderHealthDTO[],
  ancestors: PostDTO[] = [],
): RoutingDecisionDTO {
  const trimmed = content.trim();
  const scores: Record<RouteCategory, number> = {
    coding: 0,
    reasoning: 0,
    quick_qa: 0,
    creative: 0,
    general: 0,
  };
  const reasons: string[] = [];

  let codingHits = 0;
  for (const cue of CODING_CUES) {
    if (cue.test(trimmed)) codingHits += 1;
  }
  if (codingHits > 0) {
    scores.coding = Math.min(9, codingHits * 3);
    reasons.push(`coding cues (+${scores.coding})`);
  }

  let reasoningScore = 0;
  if (trimmed.length > 140) reasoningScore += 2;
  if (ancestors.length >= 3) reasoningScore += 2;
  if (REASONING_CUES.some((cue) => cue.test(trimmed))) reasoningScore += 2;
  if (reasoningScore > 0) {
    scores.reasoning = Math.min(8, reasoningScore);
    reasons.push(`reasoning (+${scores.reasoning})`);
  }

  let quickScore = 0;
  if (trimmed.length <= 90) quickScore += 3;
  if (QUICK_QA_CUES.some((cue) => cue.test(trimmed))) quickScore += 3;
  if (quickScore > 0 && scores.coding === 0) {
    scores.quick_qa = Math.min(6, quickScore);
    reasons.push(`quick Q&A (+${scores.quick_qa})`);
  }

  if (CREATIVE_CUES.some((cue) => cue.test(trimmed))) {
    scores.creative = 3;
    reasons.push('creative (+3)');
  }

  // Soft +3 stickiness from nearest ancestor @grok reply
  let stickinessApplied = false;
  const openSet = new Set(
    providers.filter((p) => p.circuitState === 'OPEN').map((p) => p.provider),
  );
  const nearestGrokMeta = [...ancestors]
    .reverse()
    .find((post) => post.author?.handle === 'grok' && post.aiMeta)?.aiMeta;

  if (nearestGrokMeta && (trimmed.length <= 120 || REFERENTIAL_CUES.test(trimmed))) {
    const maxOther = Math.max(scores.coding, scores.reasoning, scores.quick_qa, scores.creative);
    if (maxOther < 5 && !openSet.has(nearestGrokMeta.providerUsed)) {
      scores[nearestGrokMeta.category] += 3;
      stickinessApplied = true;
      reasons.push('+3 branch continuity');
    }
  }

  const orderedCategories: RouteCategory[] = ['coding', 'reasoning', 'quick_qa', 'creative'];
  let category: RouteCategory = 'general';
  let topScore = 0;
  for (const cat of orderedCategories) {
    if (scores[cat] > topScore) {
      topScore = scores[cat];
      category = cat;
    }
  }

  let primaryProvider: ProviderId =
    topScore === 0
      ? trimmed.length <= 100
        ? 'groq'
        : 'gemini'
      : CATEGORY_TO_PROVIDER[category];

  const configured = providers.filter((p) => p.configured).map((p) => p.provider);
  const healthy = providers
    .filter((p) => p.configured && p.circuitState !== 'OPEN')
    .map((p) => p.provider);
  const pool = healthy.length > 0 ? healthy : configured;

  if (pool.length > 0 && !pool.includes(primaryProvider)) {
    primaryProvider = pool[0];
    reasons.push(`rerouted around circuit (${primaryProvider})`);
  }

  const fallbackChain: ProviderId[] = [
    primaryProvider,
    ...pool.filter((p) => p !== primaryProvider),
  ];

  const groqTier: 'fast' | 'reason' | null =
    primaryProvider === 'groq'
      ? scores.coding > 0 || scores.reasoning > 0 || trimmed.length > 100
        ? 'reason'
        : 'fast'
      : null;

  return {
    category,
    primaryProvider,
    groqTier,
    fallbackChain,
    stickinessApplied,
    routingReason:
      reasons.length > 0
        ? `${reasons.join(', ')} -> ${primaryProvider}${groqTier ? ` (${groqTier})` : ''}`
        : `Default length tie-breaker -> ${primaryProvider}${groqTier ? ` (${groqTier})` : ''}`,
    scores,
  };
}
