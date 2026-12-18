import { api } from '../api.js';
import { redirectIfAuthed } from '../auth.js';
import { toast } from '../ui/toast.js';

const form = document.getElementById('register-form');
const submitButton = form.querySelector('button[type="submit"]');

redirectIfAuthed().catch(() => toast('Could not check your session', { type: 'error' }));

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const email = form.email.value.trim();
  const password = form.password.value;
  const confirm = form.confirm.value;

  if (password !== confirm) {
    toast('Passwords do not match', { type: 'error' });
    form.confirm.focus();
    return;
  }

  submitButton.disabled = true;
  submitButton.textContent = 'Creating account…';

  try {
    await api.post('/auth/register', { email, password });
    location.replace('/onboarding.html');
  } catch (error) {
    toast(error.message, { type: 'error' });
    submitButton.disabled = false;
    submitButton.textContent = 'Create account';
  }
});
