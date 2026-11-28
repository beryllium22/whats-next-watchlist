export const messageOf = (error: unknown, fallback = 'Something went wrong.') =>
  error instanceof Error && error.message.trim() ? error.message : fallback;
