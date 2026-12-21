import { describe, expect, it } from 'vitest';
import { createPostSchema, onboardingSchema, signupSchema } from '@shared';

describe('@shared Zod schemas', () => {
  it('rejects unknown keys via .strict() and Mongo operators', () => {
    expect(signupSchema.safeParse({ username: 'alice', password: 'secret12', extra: 1 }).success).toBe(false);
    expect(createPostSchema.safeParse({ content: { $ne: '' } }).success).toBe(false);
  });

  it('rejects reserved handles and >280 char human posts', () => {
    expect(
      onboardingSchema.safeParse({ name: 'Grok', handle: 'grok', bio: '', followUserIds: [] }).success,
    ).toBe(false);
    expect(
      onboardingSchema.safeParse({ name: 'Explore', handle: 'explore', bio: '', followUserIds: [] }).success,
    ).toBe(false);
    expect(createPostSchema.safeParse({ content: 'a'.repeat(281) }).success).toBe(false);
    expect(createPostSchema.safeParse({ content: 'Hello @grok' }).success).toBe(true);
  });
});
