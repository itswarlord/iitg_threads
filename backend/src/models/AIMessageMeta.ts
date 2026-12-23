import { type HydratedDocument, type InferSchemaType, Schema, model } from 'mongoose';

const aiMessageMetaSchema = new Schema(
  {
    post: {
      type: Schema.Types.ObjectId,
      ref: 'Post',
      required: true,
      unique: true,
    },
    triggerTag: {
      type: String,
      enum: ['grok', 'gemini', 'groq', 'openrouter'],
      required: true,
    },
    providerUsed: {
      type: String,
      enum: ['gemini', 'groq', 'openrouter'],
      required: true,
    },
    modelUsed: {
      type: String,
      required: true,
    },
    category: {
      type: String,
      enum: ['quick_qa', 'reasoning', 'coding', 'creative', 'general'],
      required: true,
    },
    routingReason: {
      type: String,
      required: true,
    },
    stickinessApplied: {
      type: Boolean,
      default: false,
    },
    fallbackUsed: {
      type: Boolean,
      default: false,
    },
    fallbackChain: {
      type: [String],
      enum: ['gemini', 'groq', 'openrouter'],
      default: [],
    },
    contextTurns: {
      type: Number,
      default: 0,
    },
    siblingCount: {
      type: Number,
      default: 0,
    },
    checkpointMode: {
      type: String,
      enum: ['none', 'llm', 'heuristic'],
      default: 'none',
    },
    contextChars: {
      type: Number,
      default: 0,
    },
    promptTokens: {
      type: Number,
      default: 0,
    },
    completionTokens: {
      type: Number,
      default: 0,
    },
    latencyMs: {
      type: Number,
      required: true,
    },
    cacheHit: {
      type: Boolean,
      default: false,
    },
    userContextApplied: {
      type: Boolean,
      default: false,
    },
    userContextChars: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true },
);

aiMessageMetaSchema.index({ createdAt: -1 });
aiMessageMetaSchema.index({ providerUsed: 1, createdAt: -1 });

export type AIMessageMetaSchemaType = InferSchemaType<typeof aiMessageMetaSchema>;
export type AIMessageMetaDocument = HydratedDocument<AIMessageMetaSchemaType>;

export const AIMessageMetaModel = model('AIMessageMeta', aiMessageMetaSchema);
