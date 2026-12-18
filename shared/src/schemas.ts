import { z } from 'zod';

export const RESERVED_HANDLES = new Set([
  'grok',
  'gemini',
  'groq',
  'openrouter',
  'home',
  'explore',
  'notifications',
  'bookmarks',
  'profile',
  'auth',
  'onboarding',
  'admin',
  'system',
]);

const HANDLE_REGEX = /^[a-z0-9_]{3,20}$/;
const USERNAME_REGEX = /^[a-z0-9_.-]{3,30}$/;

export const signupSchema = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(USERNAME_REGEX, 'Username must be 3-30 chars (letters, numbers, _, ., -)'),
    password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  })
  .strict();

export const loginSchema = z
  .object({
    username: z.string().trim().min(1, 'Username or handle is required').max(64),
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

export const onboardingSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(50),
    handle: z
      .string()
      .trim()
      .toLowerCase()
      .regex(HANDLE_REGEX, 'Handle must be 3-20 lowercase letters, numbers, or underscores')
      .refine((value) => !RESERVED_HANDLES.has(value), 'This handle is reserved'),
    bio: z.string().trim().max(160).default(''),
    followUserIds: z.array(z.string().trim().min(1)).max(50).default([]),
  })
  .strict();

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1, 'Name cannot be empty').max(50).optional(),
    bio: z.string().trim().max(160).optional(),
  })
  .strict()
  .refine((data) => data.name !== undefined || data.bio !== undefined, {
    message: 'At least one field (name or bio) must be provided',
  });

export const createPostSchema = z
  .object({
    content: z.string().trim().min(1, 'Post cannot be empty').max(280, 'Post exceeds 280 characters'),
    repostOfId: z.string().trim().min(1).optional(),
  })
  .strict();

export const createReplySchema = z
  .object({
    content: z.string().trim().min(1, 'Reply cannot be empty').max(280, 'Reply exceeds 280 characters'),
  })
  .strict();

export const markNotificationsReadSchema = z
  .object({
    ids: z.array(z.string().trim().min(1)).max(200).optional(),
  })
  .strict();

export const testRouteSchema = z
  .object({
    content: z.string().trim().min(1, 'Prompt is required').max(500),
    parentPostId: z.string().trim().min(1).optional(),
  })
  .strict();

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type OnboardingInput = z.infer<typeof onboardingSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type CreatePostInput = z.infer<typeof createPostSchema>;
export type CreateReplyInput = z.infer<typeof createReplySchema>;
export type MarkNotificationsReadInput = z.infer<typeof markNotificationsReadSchema>;
export type TestRouteInput = z.infer<typeof testRouteSchema>;
