#!/usr/bin/env node
/**
 * Checks a MongoDB Atlas connection string before you trust it.
 *
 *   npm run check-db                       # uses MONGO_URI from .env
 *   npm run check-db -- "mongodb+srv://..." # or pass it on the command line
 *
 * It inspects the string for the usual mistakes (placeholder password,
 * unencoded special characters, missing database name), then actually
 * connects, pings the server and lists the collections. Every failure is
 * translated into what to fix in Atlas.
 */
require("dotenv").config();
const mongoose = require("mongoose");

const raw = process.argv[2] || process.env.MONGO_URI || "";
const problems = [];
const notes = [];
const ok = [];

function inspect(uri) {
  if (!uri) {
    problems.push("No connection string found. Set MONGO_URI in .env or pass it as an argument.");
    return;
  }
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) {
    problems.push('The string must start with "mongodb+srv://" (Atlas) or "mongodb://".');
    return;
  }
  if (/\s/.test(uri)) problems.push("The string contains spaces or line breaks. Copy it again as one line.");
  if (/[<>]/.test(uri)) problems.push("Placeholders like <password> or <username> are still in the string. Replace them with real values.");
  if (/YOUR_|USERNAME|PASSWORD@|xxxxx/i.test(uri)) notes.push("The string still looks like the template (USERNAME / PASSWORD / xxxxx). Check every part is replaced.");

  const withoutScheme = uri.replace(/^mongodb(\+srv)?:\/\//, "");
  const authority = withoutScheme.split("/")[0].split("?")[0];
  const hostPart = authority.includes("@") ? authority.split("@").pop() : authority;
  const credentials = authority.includes("@") ? authority.slice(0, authority.lastIndexOf("@")) : "";

  if (!credentials) {
    if (/^mongodb\+srv:|mongodb\.net/i.test(uri)) {
      problems.push("No username:password before the @. Atlas strings look like mongodb+srv://user:pass@cluster0.xxxxx.mongodb.net/...");
    } else {
      notes.push("No username/password in the string. Fine for a local MongoDB without auth; Atlas always needs them.");
    }
  }
  if (authority.split("@").length > 2) {
    problems.push("The password contains an unencoded @ (or another reserved character), so the string cannot be parsed. URL-encode it: @ -> %40, : -> %3A, / -> %2F, ? -> %3F, # -> %23, % -> %25.");
  }
  if (credentials && !credentials.includes(":")) problems.push("The username and password must be separated by a colon (user:pass@).");

  if (!/\.mongodb\.net(:|$|\/)/.test(hostPart) && !/^localhost|^127\.|^\[?::1/.test(hostPart)) {
    notes.push(`Host is "${hostPart}", which is not a *.mongodb.net Atlas host. Fine for a local MongoDB, unusual for Atlas.`);
  }

  const path = withoutScheme.split("/").slice(1).join("/").split("?")[0];
  if (!path) notes.push('No database name in the string (the part after the host, e.g. "/campus_lost_found"). Mongoose will use a database called "test".');
  else ok.push(`Database name: ${path}`);

  if (!/retryWrites=true/.test(uri)) notes.push("Missing retryWrites=true. Not fatal, but Atlas adds it by default.");
  if (!/appName=/.test(uri)) notes.push("Tip: add &appName=CampusLostAndFound so the connection is easy to spot in Atlas metrics.");
}

function explain(err) {
  const m = String(err && err.message ? err.message : err);
  if (/bad auth|Authentication failed|SCRAM|auth failed/i.test(m)) {
    return [
      "The username or password is wrong (Atlas said 'bad auth').",
      "Fix: Atlas > Database Access > edit the user. Reset the password, then paste it into the string.",
      "Remember to URL-encode special characters in the password (@ : / ? # % [ ])."
    ];
  }
  if (/ENOTFOUND|getaddrinfo/i.test(m)) {
    return [
      "The hostname does not exist (DNS lookup failed).",
      "Fix: check the cluster name in the string. Atlas > Database > Connect > Drivers gives the exact host.",
      "A paused or deleted cluster also stops resolving, so check the cluster is not paused."
    ];
  }
  if (/querySrv|queryTxt/i.test(m)) {
    return [
      "The SRV DNS lookup for the cluster failed.",
      "Most often the cluster host is wrong, or the cluster is paused or deleted. Copy the host again from Atlas > Connect > Drivers.",
      "On some college, office or VPN networks SRV lookups are blocked. If the same string works on mobile data, that is the cause.",
      "Workaround: use the non-SRV form, mongodb://host1:27017,host2:27017,host3:27017/dbname?replicaSet=...&ssl=true, which Atlas also shows under Connect > Drivers (older driver version)."
    ];
  }
  if (/ECONNREFUSED/.test(m) && /127\.0\.0\.1|localhost|::1/.test(m)) {
    return [
      "Nothing is listening at that local address and port.",
      "Fix: start a local MongoDB (mongod), or use your Atlas mongodb+srv:// string instead."
    ];
  }
  if (/ETIMEDOUT|timed out|Server selection timed out|EHOSTUNREACH|ECONNREFUSED/i.test(m)) {
    return [
      "Could not reach the cluster. Either your IP is not allowed, or the cluster is paused.",
      "Fix: Atlas > Network Access > add your current IP, or 0.0.0.0/0 for a hosted service such as Render.",
      "If you are running on Render, the free tier has no fixed outbound IP, so 0.0.0.0/0 is the practical option."
    ];
  }
  if (/SSL|TLS|certificate|self.signed/i.test(m)) {
    return ["TLS handshake failed. Remove any &ssl=false / &tls=false options and let Atlas negotiate TLS itself."];
  }
  if (/Invalid scheme|must include host|Invalid connection string/i.test(m)) {
    return ["The string is not a valid MongoDB URI. Copy it again from Atlas > Connect > Drivers."];
  }
  return ["Unrecognised error. The full message is printed above; the most common causes are a wrong password, an IP not on the allowlist, or a paused cluster."];
}

async function main() {
  console.log("Checking connection string...\n");
  inspect(raw);

  if (problems.length) {
    problems.forEach(p => console.log(`  FAIL  ${p}`));
    if (notes.length) notes.forEach(n => console.log(`  note  ${n}`));
    console.log("\nFix the problems above before connecting.");
    process.exit(1);
  }
  ok.forEach(o => console.log(`  OK    ${o}`));
  notes.forEach(n => console.log(`  note  ${n}`));
  console.log("\nString looks well formed. Connecting (8 s timeout)...");

  const started = Date.now();
  try {
    await mongoose.connect(raw, { serverSelectionTimeoutMS: 8000 });
    const db = mongoose.connection.db;
    await db.admin().command({ ping: 1 });
    const ms = Date.now() - started;

    let version = "unknown";
    try {
      const info = await db.admin().command({ buildInfo: 1 });
      version = info.version;
    } catch { /* not permitted for this user, harmless */ }

    const collections = await db.listCollections().toArray();
    const counts = {};
    for (const c of collections.slice(0, 10)) {
      try { counts[c.name] = await db.collection(c.name).countDocuments(); } catch { counts[c.name] = "?"; }
    }

    console.log(`\n  OK    Connected in ${ms} ms`);
    console.log(`  OK    Server version ${version}`);
    console.log(`  OK    Database: ${mongoose.connection.name}`);
    if (collections.length === 0) {
      console.log("  note  No collections yet. That is normal for a fresh database: the app creates them on first write.");
    } else {
      console.log("  OK    Collections:");
      Object.entries(counts).forEach(([name, n]) => console.log(`          ${name}: ${n} documents`));
    }
    console.log("\nThe app will start with this string.");
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.log(`\n  FAIL  ${err.message}`);
    console.log("");
    explain(err).forEach(line => console.log(`        ${line}`));
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  }
}

main();
