import { api } from '../api.js';
import { redirectIfAuthed } from '../auth.js';
import { toast } from '../ui/toast.js';

const form = document.getElementById('login-form');
const submitButton = form.querySelector('button[type="submit"]');

redirectIfAuthed().catch(() => toast('Could not check your session', { type: 'error' }));

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const email = form.email.value.trim();
  const password = form.password.value;

  submitButton.disabled = true;
  submitButton.textContent = 'Logging in…';

  try {
    const data = await api.post('/auth/login', { email, password });
    location.replace(data.user.isOnboarded ? '/app.html' : '/onboarding.html');
  } catch (error) {
    toast(error.message, { type: 'error' });
    form.password.value = '';
    form.password.focus();
    submitButton.disabled = false;
    submitButton.textContent = 'Log in';
  }
});
