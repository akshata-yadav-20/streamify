/** Escape a string so it can be embedded in a RegExp literally (user search). */
export const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
