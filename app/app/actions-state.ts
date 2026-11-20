/**
 * What a dashboard server action returns to its form. `done` counts successes.
 * `secret` carries a value the API shows only once, such as a new key.
 */
export type ActionState = { error: string | null; done: number; secret?: string };
