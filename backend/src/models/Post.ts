import { POST_CHANNELS } from '@shared';
import { type HydratedDocument, type InferSchemaType, Schema, model } from 'mongoose';
import './AIMessageMeta';

const aiFailureSubSchema = new Schema(
  {
    triggerTag: {
      type: String,
      enum: ['grok', 'gemini', 'groq', 'openrouter'],
      required: true,
    },
    triggerAuthorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    errorMessage: {
      type: String,
      required: true,
    },
    retryable: {
      type: Boolean,
      required: true,
    },
    attemptedProviders: {
      type: [String],
      enum: ['gemini', 'groq', 'openrouter'],
      default: [],
    },
  },
  { _id: false },
);

const contextCheckpointSubSchema = new Schema(
  {
    summary: {
      type: String,
      required: true,
    },
    throughPostId: {
      type: Schema.Types.ObjectId,
      ref: 'Post',
      required: true,
    },
    throughDepth: {
      type: Number,
      required: true,
    },
    mode: {
      type: String,
      enum: ['llm', 'heuristic'],
      required: true,
    },
    updatedAt: {
      type: Date,
      required: true,
    },
  },
  { _id: false },
);

const postSchema = new Schema(
  {
    author: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    content: {
      type: String,
      default: '',
      maxlength: 2000,
    },
    parentPostId: {
      type: Schema.Types.ObjectId,
      ref: 'Post',
      default: null,
    },
    rootPostId: {
      type: Schema.Types.ObjectId,
      ref: 'Post',
      default: null,
    },
    repostOf: {
      type: Schema.Types.ObjectId,
      ref: 'Post',
      default: null,
    },
    channel: {
      type: String,
      enum: POST_CHANNELS,
      default: 'general',
    },
    likes: {
      type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    reposts: {
      type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    bookmarks: {
      type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    repliesCount: {
      type: Number,
      default: 0,
    },
    views: {
      type: Number,
      default: 0,
    },
    hashtags: {
      type: [String],
      default: [],
    },
    mentions: {
      type: [String],
      default: [],
    },
    aiMeta: {
      type: Schema.Types.ObjectId,
      ref: 'AIMessageMeta',
      default: null,
    },
    aiStatus: {
      type: String,
      enum: ['ok', 'failed'],
      required: false,
    },
    aiFailure: {
      type: aiFailureSubSchema,
      default: null,
    },
    contextCheckpoint: {
      type: contextCheckpointSubSchema,
      default: null,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    seedKey: {
      type: String,
      required: false,
    },
  },
  { timestamps: true },
);

postSchema.index({ parentPostId: 1, deletedAt: 1, createdAt: -1 });
postSchema.index({ channel: 1, parentPostId: 1, deletedAt: 1, createdAt: -1 });
postSchema.index({ rootPostId: 1, createdAt: 1 });
postSchema.index({ author: 1, deletedAt: 1, createdAt: -1 });
postSchema.index({ hashtags: 1, deletedAt: 1, createdAt: -1 });
postSchema.index({ repostOf: 1 }, { sparse: true });
postSchema.index({ seedKey: 1 }, { unique: true, sparse: true });

export type PostSchemaType = InferSchemaType<typeof postSchema>;
export type PostDocument = HydratedDocument<PostSchemaType>;

export const PostModel = model('Post', postSchema);
