import { type HydratedDocument, type InferSchemaType, Schema, model } from 'mongoose';

const userGraphEdgeSchema = new Schema(
  {
    edgeKey: {
      type: String,
      required: true,
      unique: true,
    },
    ownerUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    srcType: {
      type: String,
      enum: ['user', 'tag'],
      required: true,
    },
    srcKey: {
      type: String,
      required: true,
    },
    edgeType: {
      type: String,
      enum: ['engages_channel', 'engages_tag', 'engages_author', 'co_occurs_tag'],
      required: true,
    },
    dstType: {
      type: String,
      enum: ['channel', 'tag', 'author'],
      required: true,
    },
    dstKey: {
      type: String,
      required: true,
    },
    dstLabel: {
      type: String,
      required: true,
    },
    weight: {
      type: Number,
      default: 0,
    },
    evidenceCount: {
      type: Number,
      default: 0,
    },
    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: false },
);

userGraphEdgeSchema.index({ ownerUserId: 1, edgeType: 1, weight: -1 });
userGraphEdgeSchema.index({ srcType: 1, srcKey: 1, edgeType: 1, weight: -1 });

export type UserGraphEdgeSchemaType = InferSchemaType<typeof userGraphEdgeSchema>;
export type UserGraphEdgeDocument = HydratedDocument<UserGraphEdgeSchemaType>;

export const UserGraphEdgeModel = model('UserGraphEdge', userGraphEdgeSchema);
