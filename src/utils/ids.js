/** Compare Mongo ids (ObjectId, string, or populated doc) by value. */
export const sameId = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);
