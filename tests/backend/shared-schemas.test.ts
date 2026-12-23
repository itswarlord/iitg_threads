import { describe, expect, it } from 'vitest';
import {
  POST_CHANNELS,
  RESERVED_HANDLES,
  createPostSchema,
  onboardingSchema,
  signupSchema,
  updateProfileSchema,
} from '@shared';

describe('@shared Zod schemas', () => {
  it('rejects unknown keys via .strict() and Mongo operators', () => {
    expect(
      signupSchema.safeParse({ rollNumber: '230101042', username: 'alice', password: 'secret12', extra: 1 }).success,
    ).toBe(false);
    expect(createPostSchema.safeParse({ content: { $ne: '' } }).success).toBe(false);
  });

  it('requires valid rollNumber on signup and normalizes to uppercase', () => {
    expect(signupSchema.safeParse({ username: 'alice', password: 'secret12' }).success).toBe(false);
    expect(signupSchema.safeParse({ rollNumber: '12', username: 'alice', password: 'secret12' }).success).toBe(false);
    expect(signupSchema.safeParse({ rollNumber: '23-0101', username: 'alice', password: 'secret12' }).success).toBe(false);

    const parsed = signupSchema.safeParse({
      rollNumber: '  230101abc  ',
      username: 'alice',
      password: 'secret12',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.rollNumber).toBe('230101ABC');
    }
  });

  it('rejects reserved handles including campus route words', () => {
    for (const reserved of ['grok', 'explore', 'channels', 'threads', 'iitg', 'settings']) {
      expect(RESERVED_HANDLES.has(reserved)).toBe(true);
      expect(
        onboardingSchema.safeParse({ name: 'Test', handle: reserved, bio: '', followUserIds: [] }).success,
      ).toBe(false);
    }
  });

  it('validates student-editable flair and blocks display-only Official/Club/Campus labels', () => {
    expect(
      onboardingSchema.safeParse({
        name: 'Aarav',
        handle: 'aarav_k',
        bio: '',
        followUserIds: [],
        hostel: 'Kapili',
        branch: 'CSE',
        yearLabel: '3rd Year',
      }).success,
    ).toBe(true);

    // Clearing flair with empty string is allowed
    expect(
      updateProfileSchema.safeParse({ hostel: '', branch: '', yearLabel: '' }).success,
    ).toBe(true);

    // Display-only values are blocked for students
    expect(
      onboardingSchema.safeParse({
        name: 'Fake Club',
        handle: 'fake_club',
        bio: '',
        followUserIds: [],
        hostel: 'Campus',
      }).success,
    ).toBe(false);
    expect(
      updateProfileSchema.safeParse({ branch: 'Club' }).success,
    ).toBe(false);
    expect(
      updateProfileSchema.safeParse({ yearLabel: 'Official' }).success,
    ).toBe(false);
    expect(updateProfileSchema.safeParse({}).success).toBe(false);
  });

  it('defaults createPostSchema channel to general and validates all POST_CHANNELS', () => {
    const def = createPostSchema.safeParse({ content: 'Hello @grok' });
    expect(def.success).toBe(true);
    if (def.success) {
      expect(def.data.channel).toBe('general');
    }

    for (const channel of POST_CHANNELS) {
      const ok = createPostSchema.safeParse({ content: 'Campus post', channel });
      expect(ok.success).toBe(true);
    }

    expect(createPostSchema.safeParse({ content: 'a'.repeat(281) }).success).toBe(false);
    expect(createPostSchema.safeParse({ content: 'Bad', channel: 'memes' }).success).toBe(false);
  });
});
