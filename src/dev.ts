/** Whether the process runs outside production, where warnings are written. */
export const isDev = process.env.NODE_ENV !== "production"
