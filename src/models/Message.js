import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
    },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['text', 'call'], default: 'text' },
    /** Metadata for call-record entries (type: 'call'). */
    call: {
      status: { type: String, enum: ['completed', 'missed', 'declined', 'cancelled'] },
      duration: { type: Number, default: 0 },
      callType: { type: String, enum: ['video', 'audio'], default: 'video' },
      callerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    },
    text: { type: String, default: '', maxlength: 2000 },
    attachments: [
      {
        url: { type: String, required: true },
        type: { type: String, required: true },
        name: { type: String, default: '' },
        size: { type: Number, default: 0 },
      },
    ],
    replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
    readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    deliveredTo: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Cursor pagination walks messages of one conversation newest-first.
messageSchema.index({ conversationId: 1, createdAt: -1 });

export const Message = mongoose.model('Message', messageSchema);
