// What to say of anything that was thrown.
export const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
