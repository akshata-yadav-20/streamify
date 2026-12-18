import mongoose from 'mongoose';

const callLogSchema = new mongoose.Schema(
  {
    caller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    participants: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }],
    type: { type: String, enum: ['video', 'audio'], default: 'video' },
    status: {
      type: String,
      enum: ['missed', 'declined', 'completed', 'cancelled'],
      required: true,
    },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date },
    duration: { type: Number, default: 0 }, // seconds
  },
  { timestamps: true }
);

callLogSchema.index({ participants: 1, startedAt: -1 });

export const CallLog = mongoose.model('CallLog', callLogSchema);
