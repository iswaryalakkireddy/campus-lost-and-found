const router = require("express").Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { protect } = require("../middleware/auth");
const { wrap } = require("../middleware/asyncHandler");
const { authLimiter } = require("../middleware/limiters");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Compared against when the email does not exist, so a miss takes the same time
// as a wrong password and login cannot be used to enumerate accounts.
const DUMMY_HASH = "$2a$10$NbZu219htzD8DK6fq3LurueLggHkJODGgTzS2JAv7QSsQ7XmCUtkm";

router.post("/register", authLimiter, wrap(async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !email || !password) return res.status(400).json({ message: "Name, email and password are required" });
  if (String(name).trim().length < 2) return res.status(400).json({ message: "Please enter your full name" });
  if (!EMAIL_RE.test(String(email).trim())) return res.status(400).json({ message: "Please enter a valid email address" });
  if (String(password).length < 8) return res.status(400).json({ message: "Password must contain at least 8 characters" });
  if (String(password).length > 128) return res.status(400).json({ message: "Password is too long" });

  const normalizedEmail = String(email).toLowerCase().trim();
  if (await User.findOne({ email: normalizedEmail })) return res.status(409).json({ message: "Email is already registered" });

  const hashed = await bcrypt.hash(String(password), 10);
  try {
    const user = await User.create({ name: String(name).trim(), email: normalizedEmail, password: hashed });
    return res.status(201).json({ message: "Registration successful", token: makeToken(user._id), user: publicUser(user) });
  } catch (err) {
    // Two simultaneous registrations can both pass the check above; the unique
    // index is the real guard, so translate its error instead of returning 500.
    if (err && err.code === 11000) return res.status(409).json({ message: "Email is already registered" });
    throw err;
  }
}));

router.post("/login", authLimiter, wrap(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ message: "Email and password are required" });
  const user = await User.findOne({ email: String(email).toLowerCase().trim() }).select("+password");
  const match = await bcrypt.compare(String(password), user ? user.password : DUMMY_HASH);
  if (!user || !match) return res.status(401).json({ message: "Incorrect email or password" });
  res.json({ message: "Login successful", token: makeToken(user._id), user: publicUser(user) });
}));

router.get("/me", protect, (req, res) => res.json({ user: req.user }));

function makeToken(id) { return jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: "1d" }); }
function publicUser(user) { return { id: user._id, name: user.name, email: user.email, role: user.role }; }
module.exports = router;
