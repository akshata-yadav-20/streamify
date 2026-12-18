/** Profile fields a user may edit about themselves. */
const EDITABLE_FIELDS = ['name', 'bio', 'nativeLanguage', 'learningLanguage', 'theme', 'avatarUrl'];

/** PATCH /api/users/me - update own profile (also used by onboarding). */
export async function updateMe(req, res) {
  const user = req.user;

  for (const field of EDITABLE_FIELDS) {
    if (req.body[field] !== undefined) user[field] = req.body[field];
  }

  // Completing onboarding requires the essentials.
  if (req.body.isOnboarded === true) {
    if (!user.name || !user.nativeLanguage || !user.learningLanguage) {
      return res.status(400).json({
        success: false,
        message: 'Display name, native language and learning language are required',
      });
    }
    user.isOnboarded = true;
  }

  await user.save();
  res.json({ success: true, data: { user: user.toPublicJSON() } });
}
