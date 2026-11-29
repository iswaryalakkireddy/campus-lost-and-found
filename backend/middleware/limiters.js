const rateLimit = require("express-rate-limit");

const common = {
  standardHeaders: "draft-7",
  legacyHeaders: false
};

// Login / register. Successful attempts do not consume the quota, so a shared
// campus NAT with many students logging in does not lock everyone out.
const authLimiter = rateLimit({
  ...common,
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  message: { message: "Too many attempts. Please try again in 15 minutes." }
});

// Anything that writes: posting a report, submitting a claim, editing, deleting.
const writeLimiter = rateLimit({
  ...common,
  windowMs: 60 * 1000,
  limit: 30,
  message: { message: "Too many requests. Please slow down." }
});

// Public reads (the item list and its search).
const readLimiter = rateLimit({
  ...common,
  windowMs: 60 * 1000,
  limit: 120,
  message: { message: "Too many requests. Please slow down." }
});

module.exports = { authLimiter, writeLimiter, readLimiter };
