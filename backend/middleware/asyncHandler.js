// Express 4 does not catch rejected promises in async route handlers, so an
// unhandled rejection would hang the request (and crash the process on Node 18+).
// Wrap every async handler with this so errors reach the error middleware.
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { wrap };
