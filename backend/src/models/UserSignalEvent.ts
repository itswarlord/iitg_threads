import { POST_CHANNELS } from '@shared';
import { type HydratedDocument, type InferSchemaType, Schema, model } from 'mongoose';

const userSignalEventSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      enum: [
        'view',
        'search',
        'like',
        'unlike',
        'repost',
        'unrepost',
        'bookmark',
        'unbookmark',
        'reply',
        'create_post',
        'follow',
        'unfollow',
        'ai_prompt',
        'mute_topic',
      ],
      required: true,
    },
    weight: {
      type: Number,
      required: true,
    },
    postId: {
      type: Schema.Types.ObjectId,
      ref: 'Post',
      required: false,
    },
    targetUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: false,
    },
    targetHandle: {
      type: String,
      trim: true,
      lowercase: true,
      required: false,
    },
    channel: {
      type: String,
      enum: POST_CHANNELS,
      required: false,
    },
    hashtags: {
      type: [String],
      default: [],
    },
    aiCategory: {
      type: String,
      enum: ['quick_qa', 'reasoning', 'coding', 'creative', 'general'],
      required: false,
    },
    aiTag: {
      type: String,
      enum: ['grok', 'gemini', 'groq', 'openrouter'],
      required: false,
    },
    query: {
      type: String,
      trim: true,
      maxlength: 80,
      required: false,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

userSignalEventSchema.index({ userId: 1, createdAt: -1 });
userSignalEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 2_592_000 });

export type UserSignalEventSchemaType = InferSchemaType<typeof userSignalEventSchema>;
export type UserSignalEventDocument = HydratedDocument<UserSignalEventSchemaType>;

export const UserSignalEventModel = model('UserSignalEvent', userSignalEventSchema);
