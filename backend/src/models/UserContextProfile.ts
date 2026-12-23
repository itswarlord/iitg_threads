import { type HydratedDocument, type InferSchemaType, Schema, model } from 'mongoose';

const scoredKeySubSchema = new Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    score: { type: Number, required: true },
    rawWeight: { type: Number, default: 0 },
    prior: { type: Boolean, default: false },
  },
  { _id: false },
);

const topAuthorSubSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    handle: { type: String, required: true },
    score: { type: Number, required: true },
  },
  { _id: false },
);

const userContextProfileSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    personalizeFeed: {
      type: Boolean,
      default: true,
    },
    personalizeAI: {
      type: Boolean,
      default: true,
    },
    mutedKeys: {
      type: [String],
      default: [],
    },
    topChannels: {
      type: [scoredKeySubSchema],
      default: [],
    },
    topHashtags: {
      type: [scoredKeySubSchema],
      default: [],
    },
    topAuthors: {
      type: [topAuthorSubSchema],
      default: [],
    },
    aiCategories: {
      type: [scoredKeySubSchema],
      default: [],
    },
    profileMarkdown: {
      type: String,
      default: '',
      maxlength: 3000,
    },
    dossierMode: {
      type: String,
      enum: ['llm', 'fallback', 'none'],
      default: 'none',
    },
    dossierUpdatedAt: {
      type: Date,
      default: null,
    },
    pendingEventsSinceProcess: {
      type: Number,
      default: 0,
    },
    pendingEventsSinceDossier: {
      type: Number,
      default: 0,
    },
    signalsUpdatedAt: {
      type: Date,
      default: null,
    },
    usedPrior: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true },
);

export type UserContextProfileSchemaType = InferSchemaType<typeof userContextProfileSchema>;
export type UserContextProfileDocument = HydratedDocument<UserContextProfileSchemaType>;

export const UserContextProfileModel = model('UserContextProfile', userContextProfileSchema);
