// Additional real-animation load proof. Run a short-lived host in a fresh
// container, avoiding cached authenticated navigation from prior fixture rooms.
process.env.PERSISTENT_HOST='0';
process.env.SOURCE_REPLAY='doubles';
process.env.SOURCE_PARTICIPANTS='5';
process.env.SOURCE_SECONDS='65';
await import('./source-harness.mjs');
