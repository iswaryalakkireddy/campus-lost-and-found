#!/usr/bin/env node
/**
 * Creates demo accounts and sample data for the portal, so the site and the
 * Postman collection have something to work with.
 *
 *   node scripts/seed-demo.js
 *
 * Safe to run more than once: it only adds what is missing and never deletes
 * anything. Works against whatever MONGO_URI is in .env.
 */
require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const User = require("../backend/models/User");
const Item = require("../backend/models/Item");
const Claim = require("../backend/models/Claim");

const STUDENT_PASSWORD = "Student@123";

const students = [
  { name: "Aarav Sharma", email: "student1@campus.edu" },
  { name: "Diya Nair", email: "student2@campus.edu" }
];

const daysAgo = n => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(9, 0, 0, 0);
  return d;
};

// 5 lost, 5 found, spread over the last two weeks.
const sampleItems = [
  { title: "Blue Milton water bottle", type: "lost", category: "Accessories", location: "Central Library, 2nd floor", days: 1, description: "Steel blue bottle with a small dent near the base and a yellow sticker on the cap." },
  { title: "Casio FX-991 calculator", type: "lost", category: "Electronics", location: "Block B, Room 204", days: 2, description: "Black scientific calculator. Name written in white marker on the back." },
  { title: "Student ID card", type: "lost", category: "ID & Cards", location: "Canteen", days: 3, description: "ID card with a blue lanyard, second-year CSE. Lost after lunch." },
  { title: "Grey hoodie", type: "lost", category: "Clothing", location: "Sports ground", days: 5, description: "Grey hoodie, size M, small tear on the left cuff." },
  { title: "Data Structures notes", type: "lost", category: "Books & Notes", location: "Lecture Hall 1", days: 8, description: "Spiral notebook with handwritten DS notes, unit 1 to 3, name inside the cover." },
  { title: "Found: black umbrella", type: "found", category: "Accessories", location: "Main gate security desk", days: 1, description: "Black folding umbrella left at the gate on a rainy evening. Ask the guard." },
  { title: "Found: wired earphones", type: "found", category: "Electronics", location: "Library reading room", days: 2, description: "White wired earphones found under a chair in the reading room." },
  { title: "Found: ID card", type: "found", category: "ID & Cards", location: "Bus stop outside campus", days: 4, description: "Student ID found near the bus stop. First name starts with K." },
  { title: "Found: chemistry lab manual", type: "found", category: "Books & Notes", location: "Chemistry lab", days: 6, description: "Lab manual with completed experiments, no name written anywhere." },
  { title: "Found: red water bottle", type: "found", category: "Accessories", location: "Gym", days: 9, description: "Red plastic bottle with a broken lid, left in the gym locker area." }
];

async function ensureStudent({ name, email }) {
  const existing = await User.findOne({ email });
  if (existing) return { user: existing, created: false };
  const user = await User.create({ name, email, password: await bcrypt.hash(STUDENT_PASSWORD, 10), role: "student" });
  return { user, created: true };
}

async function main() {
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI is not set. Add it to .env first.");
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const dbName = mongoose.connection.name;
  console.log(`Connected to database: ${dbName}`);

  const before = await Item.countDocuments();

  const accounts = [];
  for (const student of students) {
    const { user, created } = await ensureStudent(student);
    accounts.push({ ...student, user, created });
  }

  const admin = await User.findOne({ role: "admin" });
  if (!admin) {
    console.log("No admin account found. Set ADMIN_EMAIL / ADMIN_PASSWORD and start the server once.");
  }

  let createdItems = 0;
  const items = [];
  for (const [index, sample] of sampleItems.entries()) {
    const owner = accounts[index % accounts.length].user;
    let item = await Item.findOne({ title: sample.title });
    if (!item) {
      item = await Item.create({
        title: sample.title,
        type: sample.type,
        category: sample.category,
        description: sample.description,
        location: sample.location,
        date: daysAgo(sample.days),
        status: "open",
        image: "",
        postedBy: owner._id
      });
      createdItems += 1;
    }
    items.push({ item, owner });
  }

  // One pending claim each way, plus one approved claim so the admin dashboard
  // shows an item that has actually been handed over.
  let createdClaims = 0;
  const claimPlan = [
    { itemIndex: 0, claimantIndex: 1, message: "It has a yellow sticker on the cap and a dent at the bottom. I lost it in the library on Tuesday." },
    { itemIndex: 5, claimantIndex: 0, message: "This is mine, the handle has a small crack near the top." }
  ];
  for (const plan of claimPlan) {
    const { item } = items[plan.itemIndex];
    const claimant = accounts[plan.claimantIndex].user;
    if (String(item.postedBy) === String(claimant._id)) continue;
    const exists = await Claim.findOne({ item: item._id, claimant: claimant._id });
    if (!exists) {
      await Claim.create({ item: item._id, claimant: claimant._id, message: plan.message, status: "pending" });
      createdClaims += 1;
    }
  }

  const approvedItem = items[6].item;
  const approvedClaimant = accounts[1].user;
  if (String(approvedItem.postedBy) !== String(approvedClaimant._id)) {
    const exists = await Claim.findOne({ item: approvedItem._id, claimant: approvedClaimant._id });
    if (!exists) {
      await Claim.create({ item: approvedItem._id, claimant: approvedClaimant._id, status: "approved", message: "Found it in the reading room, it is mine. Serial number ends 4471." });
      await Item.updateOne({ _id: approvedItem._id }, { status: "claimed" });
      createdClaims += 1;
    }
  }

  const after = await Item.countDocuments();

  console.log("");
  console.log("Demo accounts");
  console.log("  role     email                        password");
  accounts.forEach(a => console.log(`  student  ${a.email.padEnd(28)} ${STUDENT_PASSWORD}`));
  if (admin) console.log(`  admin    ${admin.email.padEnd(28)} (the password you set in ADMIN_PASSWORD)`);
  console.log("");
  console.log(`Items:  ${before} -> ${after} (${createdItems} added)`);
  console.log(`Claims: ${createdClaims} added`);
  console.log("");
  console.log("Use the student account for the Postman requests and the admin account for /api/admin/*.");

  await mongoose.disconnect();
}

main().catch(async err => {
  console.error("Seeding failed:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
