/**
 * Consistent JSON error for unknown API routes.
 */
export function notFound(req, res, next) {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
  }
  if (req.accepts('html')) {
    return res.status(404).sendFile('404.html', { root: 'public' });
  }
  return res.status(404).send('Not found');
}

/**
 * Central error handler - always answers with `{ success: false, message }`.
 * Never leaks stack traces or internal details to the client.
 */
export function errorHandler(err, req, res, _next) {
  const status = err.statusCode ?? err.status ?? 500;

  if (status >= 500) {
    console.error('[error]', err);
  }

  const message =
    status >= 500 && process.env.NODE_ENV === 'production'
      ? 'Something went wrong'
      : err.message || 'Something went wrong';

  res.status(status).json({ success: false, message });
}
