import { type HydratedDocument, type InferSchemaType, Schema, model } from 'mongoose';

const userSchema = new Schema(
  {
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    handle: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      match: /^[a-z0-9_]{3,20}$/,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 50,
    },
    bio: {
      type: String,
      default: '',
      maxlength: 160,
    },
    rollNumber: {
      type: String,
      trim: true,
      uppercase: true,
      select: false,
    },
    hostel: {
      type: String,
      trim: true,
      default: undefined,
    },
    branch: {
      type: String,
      trim: true,
      default: undefined,
    },
    yearLabel: {
      type: String,
      trim: true,
      default: undefined,
    },
    verified: {
      type: Boolean,
      default: false,
    },
    followers: {
      type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    following: {
      type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    onboarded: {
      type: Boolean,
      default: false,
    },
    isAI: {
      type: Boolean,
      default: false,
    },
    aiTag: {
      type: String,
      enum: ['grok', 'gemini', 'groq', 'openrouter'],
      required: false,
    },
  },
  { timestamps: true },
);

userSchema.index({ rollNumber: 1 }, { unique: true, sparse: true });

export type UserSchemaType = InferSchemaType<typeof userSchema>;
export type UserDocument = HydratedDocument<UserSchemaType>;

export const UserModel = model('User', userSchema);
