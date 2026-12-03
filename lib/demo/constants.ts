// Identity of the public demo account. Kept free of imports so both the
// auth wrapper and the demo generator can share it without creating an
// import cycle.

export const DEMO_USER_ID = 'demo-public-2026';
export const DEMO_COOKIE = 'soundsage_demo';

/** The demo listener lives in one place; visitors see their day, not UTC. */
export const DEMO_TIMEZONE = 'America/New_York';

/** How much history the demo keeps. Older plays are pruned as new ones land. */
export const DEMO_WINDOW_DAYS = 548;
