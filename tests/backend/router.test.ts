import { describe, expect, it } from 'vitest';
import { decideRoute } from '../../backend/src/services/llm/router';

const ALL_PROVIDERS = new Set(['gemini', 'groq', 'openrouter'] as const);

describe('deterministic @grok router', () => {
  it('routes coding to gemini, quick_qa to groq fast, and creative to openrouter', () => {
    const coding = decideRoute({
      triggerTag: 'grok',
      content: '@grok fix `TypeError` in async function',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(coding.category).toBe('coding');
    expect(coding.primaryProvider).toBe('gemini');

    const quick = decideRoute({
      triggerTag: 'grok',
      content: '@grok what is CAP theorem?',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(quick.category).toBe('quick_qa');
    expect(quick.primaryProvider).toBe('groq');
    expect(quick.groqTier).toBe('fast');

    const creative = decideRoute({
      triggerTag: 'grok',
      content: '@grok write a witty poem about finals',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(creative.category).toBe('creative');
    expect(creative.primaryProvider).toBe('openrouter');
  });

  it('routes deep reasoning prompts to gemini and uses length tie-breakers on neutral prompts', () => {
    const reasoning = decideRoute({
      triggerTag: 'grok',
      content:
        '@grok explain the trade-off between pessimistic locking and optimistic concurrency control in distributed architecture step by step',
      threadTurns: 3,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(reasoning.category).toBe('reasoning');
    expect(reasoning.primaryProvider).toBe('gemini');

    const shortNeutral = decideRoute({
      triggerTag: 'grok',
      content: '@grok hello there',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(shortNeutral.category).toBe('general');
    expect(shortNeutral.primaryProvider).toBe('groq');
    expect(shortNeutral.groqTier).toBe('fast');

    const longNeutral = decideRoute({
      triggerTag: 'grok',
      content:
        '@grok ' +
        'please share your general thoughts on how campus study groups coordinate schedules during midterms across departments',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(longNeutral.primaryProvider).toBe('gemini');
  });

  it('applies +3 stickiness for short referential follow-ups unless overridden by >=5 shift or OPEN circuit', () => {
    const sticky = decideRoute({
      triggerTag: 'grok',
      content: '@grok elaborate on that',
      threadTurns: 2,
      ancestors: [
        {
          authorHandle: 'grok',
          isAI: true,
          providerUsed: 'openrouter',
          category: 'creative',
          content: 'A poetic take on finals week.',
        },
      ],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(sticky.stickinessApplied).toBe(true);
    expect(sticky.primaryProvider).toBe('openrouter');
    expect(sticky.routingReason).toContain('(+3 branch continuity)');

    const intentShift = decideRoute({
      triggerTag: 'grok',
      content: '@grok fix `TypeError` in async function',
      threadTurns: 2,
      ancestors: [
        {
          authorHandle: 'grok',
          isAI: true,
          providerUsed: 'openrouter',
          category: 'creative',
          content: 'A poetic take on finals week.',
        },
      ],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(intentShift.stickinessApplied).toBe(false);
    expect(intentShift.primaryProvider).toBe('gemini');

    const openCircuit = decideRoute({
      triggerTag: 'grok',
      content: '@grok elaborate on that',
      threadTurns: 2,
      ancestors: [
        {
          authorHandle: 'grok',
          isAI: true,
          providerUsed: 'openrouter',
          category: 'creative',
          content: 'A poetic take on finals week.',
        },
      ],
      openCircuits: new Set(['openrouter']),
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(openCircuit.stickinessApplied).toBe(false);
    expect(openCircuit.primaryProvider).not.toBe('openrouter');
  });

  it('selects groqTier fast vs reason accurately', () => {
    const fastDirect = decideRoute({
      triggerTag: 'groq',
      content: '@groq what is Redis?',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(fastDirect.primaryProvider).toBe('groq');
    expect(fastDirect.groqTier).toBe('fast');

    const reasonDirectByCue = decideRoute({
      triggerTag: 'groq',
      content: '@groq explain async await',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(reasonDirectByCue.primaryProvider).toBe('groq');
    expect(reasonDirectByCue.groqTier).toBe('reason');

    const reasonDirectByLength = decideRoute({
      triggerTag: 'groq',
      content:
        '@groq summarize the key takeaways from our distributed systems lecture notes on consensus protocols and quorum reads',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(reasonDirectByLength.groqTier).toBe('reason');
  });

  it('filters @grok to configured healthy providers while keeping direct tags honest even when unconfigured', () => {
    const grokOnlyGemini = decideRoute({
      triggerTag: 'grok',
      content: '@grok write a witty poem about finals',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(['gemini']),
    });
    expect(grokOnlyGemini.primaryProvider).toBe('gemini');
    expect(grokOnlyGemini.fallbackChain).toEqual([]);

    const grokSkipsOpen = decideRoute({
      triggerTag: 'grok',
      content: '@grok fix `TypeError` in async function',
      threadTurns: 0,
      ancestors: [],
      openCircuits: new Set(['gemini']),
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(grokSkipsOpen.primaryProvider).not.toBe('gemini');
    expect(grokSkipsOpen.fallbackChain).not.toContain('gemini');

    const directUnconfigured = decideRoute({
      triggerTag: 'openrouter',
      content: '@openrouter write a haiku',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(['gemini', 'groq']),
    });
    expect(directUnconfigured.primaryProvider).toBe('openrouter');
    expect(directUnconfigured.fallbackChain).toEqual([]);

    const directConfigured = decideRoute({
      triggerTag: 'gemini',
      content: '@gemini hello',
      threadTurns: 0,
      ancestors: [],
      openCircuits: new Set(['openrouter']),
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(directConfigured.primaryProvider).toBe('gemini');
    expect(directConfigured.fallbackChain).toEqual(['groq']);
  });

  it('caps creative score at flat +3 and maps general groq ancestors to quick_qa stickiness', () => {
    const multiCreative = decideRoute({
      triggerTag: 'grok',
      content: '@grok write a poem',
      threadTurns: 2,
      ancestors: [
        {
          authorHandle: 'grok',
          isAI: true,
          providerUsed: 'gemini',
          category: 'coding',
          content: 'Here is the async fix.',
        },
      ],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(multiCreative.scores.creative).toBe(3);
    expect(multiCreative.stickinessApplied).toBe(true);
    expect(multiCreative.primaryProvider).toBe('gemini');

    const generalAncestor = decideRoute({
      triggerTag: 'grok',
      content:
        '@grok please elaborate on that with a bit more detail so our team can follow every nuance of the topic',
      threadTurns: 2,
      ancestors: [
        {
          authorHandle: 'grok',
          isAI: true,
          providerUsed: 'groq',
          category: 'general',
          content: 'Sure, happy to help!',
        },
      ],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(generalAncestor.stickinessApplied).toBe(true);
    expect(generalAncestor.scores.quick_qa).toBe(3);
    expect(generalAncestor.category).toBe('quick_qa');
    expect(generalAncestor.primaryProvider).toBe('groq');
  });

  it('handles all circuits OPEN and zero configured providers honestly', () => {
    const allOpen = decideRoute({
      triggerTag: 'grok',
      content: '@grok what is DNS?',
      threadTurns: 0,
      ancestors: [],
      openCircuits: new Set(ALL_PROVIDERS),
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(allOpen.fallbackChain).toEqual([]);
    expect(allOpen.routingReason).toContain('(all configured circuits OPEN)');

    const noneConfigured = decideRoute({
      triggerTag: 'grok',
      content: '@grok hello',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(),
    });
    expect(noneConfigured.fallbackChain).toEqual([]);
    expect(noneConfigured.routingReason).toContain('(no providers configured)');
  });

  it('never applies stickiness on direct provider tags and caps coding score at 9', () => {
    const direct = decideRoute({
      triggerTag: 'gemini',
      content: '@gemini explain that further',
      threadTurns: 2,
      ancestors: [
        {
          authorHandle: 'grok',
          isAI: true,
          providerUsed: 'openrouter',
          category: 'creative',
          content: 'Earlier creative output.',
        },
      ],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(direct.stickinessApplied).toBe(false);
    expect(direct.primaryProvider).toBe('gemini');

    const heavyCoding = decideRoute({
      triggerTag: 'grok',
      content:
        '@grok fix TypeError TypeError SyntaxError Exception async const function import api docker sql SELECT * FROM users `x`',
      threadTurns: 0,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(heavyCoding.scores.coding).toBe(9);
    expect(heavyCoding.category).toBe('coding');
    expect(heavyCoding.primaryProvider).toBe('gemini');
  });

  it('adds reasoning score when threadTurns >= 3 on a short non-question prompt', () => {
    const deep = decideRoute({
      triggerTag: 'grok',
      content: '@grok compare options',
      threadTurns: 4,
      ancestors: [],
      configuredProviders: new Set(ALL_PROVIDERS),
    });
    expect(deep.scores.reasoning).toBe(4);
    expect(deep.category).toBe('reasoning');
    expect(deep.primaryProvider).toBe('gemini');
  });
});
