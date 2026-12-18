/**
 * Tiny declarative request validator.
 *
 * @example
 * validate({
 *   body: {
 *     email: { required: true, type: 'email' },
 *     password: { required: true, type: 'string', minLength: 8, maxLength: 128 },
 *   },
 * })
 *
 * Supported rules: required, type ('string' | 'email' | 'boolean' | 'number' | 'array'),
 * minLength, maxLength, oneOf.
 */
export function validate(rules) {
  return (req, res, next) => {
    const errors = [];

    for (const [location, fields] of Object.entries(rules)) {
      const source = req[location] ?? {};

      for (const [field, rule] of Object.entries(fields)) {
        const value = source[field];
        const label = field;
        const empty = value === undefined || value === null || value === '';

        if (empty) {
          if (rule.required) errors.push(`${label} is required`);
          continue;
        }

        if (rule.type === 'string' || rule.type === 'email') {
          if (typeof value !== 'string') {
            errors.push(`${label} must be a string`);
            continue;
          }
        }
        if (rule.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
          errors.push(`${label} must be a valid email address`);
        }
        if (rule.type === 'boolean' && typeof value !== 'boolean') {
          errors.push(`${label} must be a boolean`);
        }
        if (rule.type === 'number' && (typeof value !== 'number' || Number.isNaN(value))) {
          errors.push(`${label} must be a number`);
        }
        if (rule.type === 'array' && !Array.isArray(value)) {
          errors.push(`${label} must be an array`);
        }
        if (typeof value === 'string') {
          if (rule.minLength && value.length < rule.minLength) {
            errors.push(`${label} must be at least ${rule.minLength} characters`);
          }
          if (rule.maxLength && value.length > rule.maxLength) {
            errors.push(`${label} must be at most ${rule.maxLength} characters`);
          }
        }
        if (rule.oneOf && !rule.oneOf.includes(value)) {
          errors.push(`${label} must be one of: ${rule.oneOf.join(', ')}`);
        }
      }
    }

    if (errors.length > 0) {
      return res.status(400).json({ success: false, message: errors[0], errors });
    }
    next();
  };
}
