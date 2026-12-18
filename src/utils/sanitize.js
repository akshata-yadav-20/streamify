/**
 * Recursively strip NoSQL operator keys (`$foo`) and dotted keys from
 * objects in place. Used on request bodies/queries/params to prevent
 * operator injection into Mongoose queries.
 */
export function sanitizeMongoInput(value, depth = 0) {
  if (depth > 10 || value === null || typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    for (const item of value) sanitizeMongoInput(item, depth + 1);
    return value;
  }

  for (const key of Object.keys(value)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete value[key];
      continue;
    }
    sanitizeMongoInput(value[key], depth + 1);
  }
  return value;
}

/** Express middleware applying the sanitizer to everything clients send. */
export function mongoSanitizeMiddleware(req, _res, next) {
  sanitizeMongoInput(req.body);
  sanitizeMongoInput(req.params);

  // Express 5 re-parses req.query from the URL on every access, so mutating it
  // is not enough - define a sanitized own property that shadows the getter.
  const cleanQuery = sanitizeMongoInput({ ...req.query });
  Object.defineProperty(req, 'query', { value: cleanQuery, configurable: true, enumerable: true });

  next();
}
