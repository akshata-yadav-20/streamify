import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 40 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    passwordHash: { type: String, required: true, select: false },
    avatarUrl: { type: String, default: '', maxlength: 500 },
    bio: { type: String, default: '', maxlength: 280 },
    nativeLanguage: { type: String, default: '', maxlength: 40 },
    learningLanguage: { type: String, default: '', maxlength: 40 },
    theme: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
    isOnboarded: { type: Boolean, default: false },
    isGuest: { type: Boolean, default: false },
    lastSeen: { type: Date, default: Date.now },
    blockedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);

/**
 * Safe representation of the signed-in user.
 * Never exposes the password hash or internal fields.
 */
userSchema.methods.toPublicJSON = function toPublicJSON() {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.isGuest ? '' : this.email,
    avatarUrl: this.avatarUrl,
    bio: this.bio,
    nativeLanguage: this.nativeLanguage,
    learningLanguage: this.learningLanguage,
    theme: this.theme,
    isOnboarded: this.isOnboarded,
    isGuest: this.isGuest,
    lastSeen: this.lastSeen,
    createdAt: this.createdAt,
  };
};

/** Minimal profile other users (friends, search results) may see. */
userSchema.methods.toCardJSON = function toCardJSON() {
  return {
    id: this._id.toString(),
    name: this.name,
    avatarUrl: this.avatarUrl,
    bio: this.bio,
    nativeLanguage: this.nativeLanguage,
    learningLanguage: this.learningLanguage,
    lastSeen: this.lastSeen,
  };
};

export const User = mongoose.model('User', userSchema);
