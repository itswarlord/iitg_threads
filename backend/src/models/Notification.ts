import { type HydratedDocument, type InferSchemaType, Schema, model } from 'mongoose';

const notificationSchema = new Schema(
  {
    recipient: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    actor: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      enum: ['like', 'repost', 'follow', 'reply', 'ai_reply'],
      required: true,
    },
    post: {
      type: Schema.Types.ObjectId,
      ref: 'Post',
      default: null,
    },
    read: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true },
);

notificationSchema.index({ recipient: 1, createdAt: -1 });

export type NotificationSchemaType = InferSchemaType<typeof notificationSchema>;
export type NotificationDocument = HydratedDocument<NotificationSchemaType>;

export const NotificationModel = model('Notification', notificationSchema);
