import { api } from '../api.js';
import { requireSession } from '../auth.js';
import { LANGUAGES } from '../data/languages.js';
import { toast } from '../ui/toast.js';
import { initials } from '../utils/dom.js';
import { applyTheme, savedTheme } from '../utils/theme.js';

const form = document.getElementById('onboarding-form');
const avatarPreview = document.getElementById('avatar-preview');
const submitButton = form.querySelector('button[type="submit"]');

let user = null;

function fillLanguages() {
  for (const select of [form.nativeLanguage, form.learningLanguage]) {
    for (const { code, name } of LANGUAGES) {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = name;
      select.append(option);
    }
  }
}

function renderAvatar() {
  avatarPreview.textContent = initials(form.elements.name.value || user?.name || '');
}

function renderThemeChoice() {
  const current = savedTheme();
  for (const input of form.querySelectorAll('input[name="theme"]')) {
    input.checked = input.value === current;
  }
}

async function init() {
  user = await requireSession();
  if (!user) return;
  if (user.isOnboarded) {
    location.replace('/app.html');
    return;
  }

  fillLanguages();
  form.elements.name.value = user.name ?? '';
  form.bio.value = user.bio ?? '';
  if (user.nativeLanguage) form.nativeLanguage.value = user.nativeLanguage;
  if (user.learningLanguage) form.learningLanguage.value = user.learningLanguage;

  renderAvatar();
  renderThemeChoice();

  form.elements.name.addEventListener('input', renderAvatar);
  for (const input of form.querySelectorAll('input[name="theme"]')) {
    input.addEventListener('change', () => applyTheme(input.value));
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const theme = form.querySelector('input[name="theme"]:checked')?.value ?? 'system';

  submitButton.disabled = true;
  submitButton.textContent = 'Saving…';

  try {
    await api.patch('/users/me', {
      name: form.elements.name.value.trim(),
      bio: form.bio.value.trim(),
      nativeLanguage: form.nativeLanguage.value,
      learningLanguage: form.learningLanguage.value,
      theme,
      isOnboarded: true,
    });
    applyTheme(theme);
    location.replace('/app.html');
  } catch (error) {
    toast(error.message, { type: 'error' });
    submitButton.disabled = false;
    submitButton.textContent = 'Finish setup';
  }
});

init().catch(() => toast('Could not load your profile', { type: 'error' }));
