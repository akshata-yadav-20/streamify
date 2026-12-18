import { api } from '../api.js';
import { requireSession } from '../auth.js';
import { store } from '../store.js';
import { toast } from '../ui/toast.js';
import { initials } from '../utils/dom.js';
import { LANGUAGES } from '../data/languages.js';
import { applyTheme, initThemeToggle } from '../utils/theme.js';

const profileForm = document.getElementById('profile-form');
const passwordForm = document.getElementById('password-form');
const avatarInput = document.getElementById('avatar-input');
const avatarPreview = document.getElementById('avatar-preview');

let user = null;

function renderAvatar() {
  avatarPreview.replaceChildren();
  if (user?.avatarUrl) {
    const img = document.createElement('img');
    img.src = user.avatarUrl;
    img.alt = '';
    avatarPreview.append(img);
  } else {
    avatarPreview.textContent = initials(user?.name ?? '');
  }
}

/** Read an image file, center-crop it on a canvas and return a small data URL. */
function fileToResizedDataUrl(file, size = 256) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);

    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const scale = Math.max(size / image.width, size / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      ctx.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
      URL.revokeObjectURL(objectUrl);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read that image'));
    };

    image.src = objectUrl;
  });
}

function fillLanguages() {
  for (const select of [
    profileForm.elements.nativeLanguage,
    profileForm.elements.learningLanguage,
  ]) {
    for (const { code, name } of LANGUAGES) {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = name;
      select.append(option);
    }
  }
}

function fillForm() {
  profileForm.elements.name.value = user.name ?? '';
  profileForm.elements.bio.value = user.bio ?? '';
  profileForm.elements.nativeLanguage.value = user.nativeLanguage ?? '';
  profileForm.elements.learningLanguage.value = user.learningLanguage ?? '';

  const theme = user.theme ?? 'system';
  for (const input of profileForm.querySelectorAll('input[name="theme"]')) {
    input.checked = input.value === theme;
  }
  renderAvatar();
}

async function init() {
  user = await requireSession();
  if (!user) return;

  fillLanguages();
  fillForm();

  initThemeToggle(document.getElementById('theme-toggle'), (theme) => {
    api.patch('/users/me', { theme }).catch(() => {});
    user = { ...user, theme };
    store.set('user', user);
  });

  // Theme radios preview instantly.
  for (const input of profileForm.querySelectorAll('input[name="theme"]')) {
    input.addEventListener('change', () => applyTheme(input.value));
  }
}

/* ---------------- Avatar ---------------- */

avatarInput.addEventListener('change', async () => {
  const file = avatarInput.files?.[0];
  if (!file) return;

  try {
    const dataUrl = await fileToResizedDataUrl(file);
    const data = await api.post('/users/me/avatar', { dataUrl });
    user = data.user;
    store.set('user', user);
    renderAvatar();
    toast('Avatar updated', { type: 'success' });
  } catch (error) {
    toast(error.message, { type: 'error' });
    renderAvatar();
  } finally {
    avatarInput.value = '';
  }
});

/* ---------------- Profile ---------------- */

profileForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = profileForm.querySelector('button[type="submit"]');
  const theme = profileForm.querySelector('input[name="theme"]:checked')?.value ?? 'system';

  submit.disabled = true;
  try {
    const data = await api.patch('/users/me', {
      name: profileForm.elements.name.value.trim(),
      bio: profileForm.elements.bio.value.trim(),
      nativeLanguage: profileForm.elements.nativeLanguage.value,
      learningLanguage: profileForm.elements.learningLanguage.value,
      theme,
    });
    user = data.user;
    store.set('user', user);
    applyTheme(theme);
    toast('Profile saved', { type: 'success' });
  } catch (error) {
    toast(error.message, { type: 'error' });
  } finally {
    submit.disabled = false;
  }
});

/* ---------------- Password ---------------- */

passwordForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  if (passwordForm.elements.newPassword.value !== passwordForm.elements.confirm.value) {
    toast('New passwords do not match', { type: 'error' });
    return;
  }

  const submit = passwordForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    await api.put('/users/me/password', {
      currentPassword: passwordForm.elements.currentPassword.value,
      newPassword: passwordForm.elements.newPassword.value,
    });
    passwordForm.reset();
    toast('Password updated', { type: 'success' });
  } catch (error) {
    toast(error.message, { type: 'error' });
  } finally {
    submit.disabled = false;
  }
});

init().catch(() => toast('Could not load settings', { type: 'error' }));
