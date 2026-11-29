# Campus Lost and Found Portal

A full-stack Web Technology project for Sai University. Students report lost belongings, post found items, and claim items that belong to them; an admin reviews claims.

## Technology
- Frontend: HTML5, CSS3, JavaScript (ES6+), single page, no build step
- Backend: Node.js + Express 4
- Database: MongoDB Atlas with Mongoose
- Auth: JWT bearer tokens, bcrypt password hashing
- Uploads: Multer (JPG / PNG / WEBP / GIF, max 3 MB)

## Project layout
```
backend/
  server.js            Express app, static hosting, error handling, startup
  config.js            Upload directory (UPLOAD_DIR env var)
  models/              User, Item, Claim schemas
  routes/              auth, items, claims, admin
  middleware/          auth (protect, adminOnly), asyncHandler
frontend/
  index.html, style.css, app.js
render.yaml            Render blueprint (one-click deploy)
smoke-test.js          HTTP smoke test with a stubbed database (no Mongo needed)
scripts/check-db.js    Validates and tests a MongoDB connection string
```

## Local setup
1. Install Node.js 18 or newer.
2. `npm install`
3. Copy `.env.example` to `.env` and fill in the values (see below).
4. `npm run dev` (nodemon) or `npm start`.
5. Open http://localhost:5000

## Environment variables
| Variable | Required | What it is |
| --- | --- | --- |
| `MONGO_URI` | yes | MongoDB Atlas connection string, including the database name, e.g. `mongodb+srv://user:pass@cluster0.xxxxx.mongodb.net/campus_lost_found?retryWrites=true&w=majority` |
| `JWT_SECRET` | yes | Long random string used to sign login tokens. Generate with `openssl rand -hex 32`. Changing it logs everyone out. |
| `ADMIN_EMAIL` | recommended | Email of the first admin account, created once on first boot |
| `ADMIN_PASSWORD` | recommended | Password for that admin account (min 8 characters). Change the default before real use. |
| `UPLOAD_DIR` | no | Where photos are stored. Default `backend/uploads`. On a host with a persistent disk, point it at the mount, e.g. `/var/data/uploads`. |
| `PORT` | no | Defaults to 5000; hosts such as Render set it automatically |
| `NODE_ENV` | no | `production` on the server |

The server refuses to start if `MONGO_URI` or `JWT_SECRET` is missing, so a bad deploy fails immediately with a clear log line instead of a half-working site.

## Checking the database connection string
Before deploying, test the string rather than guessing why the app will not start:

```bash
npm run check-db                                  # uses MONGO_URI from .env
npm run check-db -- "mongodb+srv://user:pass@cluster0.xxxxx.mongodb.net/campus_lost_found"
```

It checks the string for the usual mistakes (placeholder `<password>`, an unencoded `@` or `:` in the password, missing database name), then connects, pings the server, and prints the server version, database name and document counts per collection. Failures are translated into the fix: bad password, IP not allowlisted, wrong or paused cluster, blocked SRV lookup.

On Render, open the service's **Shell** tab and run `npm run check-db` to test the exact string the deployed app is using.

## Generating a JWT secret
Any long random string works; do not type one by hand and do not reuse a password.

```bash
openssl rand -hex 32        # 64 hex characters, recommended
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # same, no openssl needed
```

Paste the output as `JWT_SECRET`. Locally that means `.env`; on Render it is generated automatically by the blueprint, or set it by hand under *Environment*. Changing it later invalidates every existing login, so users simply log in again.

## Deploying to Render
The repo contains `render.yaml`, so the whole service (build command, start command, health check, env vars) is defined in code.

1. **MongoDB Atlas first.** In Atlas:
   - Create a free M0 cluster and a database user with read/write access.
   - *Network Access* → add IP `0.0.0.0/0`. Render's outbound IPs are not fixed on the free plan, so an IP allowlist of specific addresses will block the connection. (For a class project this is acceptable; for anything real, use a dedicated cluster and tighter rules.)
   - *Connect* → *Drivers* → copy the `mongodb+srv://...` string and replace `<password>`, and make sure a database name is in the path (`/campus_lost_found`).
2. **Push this repo to GitHub** (already done if you are reading it there).
3. **Render dashboard** → *New* → *Blueprint* → pick this repository → *Apply*. Render reads `render.yaml`.
   Manual alternative: *New* → *Web Service* → repo → Runtime Node → Build `npm ci` → Start `npm start` → Health check path `/api/health`.
4. **Fill the environment variables** when Render prompts: `MONGO_URI`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`. `JWT_SECRET` is generated automatically by the blueprint.
5. Wait for the deploy, then open `https://<service-name>.onrender.com`. Check `https://<service-name>.onrender.com/api/health` returns `{"status":"ok"}`.
6. Log in with the admin credentials from step 4, then change the password (register a fresh admin, or update the record in Atlas).

### Render notes that matter for this project
- **Free instances sleep** after ~15 minutes idle; the first request afterwards takes 30-60 s. Not a bug.
- **Uploaded photos are ephemeral** on the free plan: they live on the container disk and are wiped on every deploy or restart, leaving broken image links. For a demo, either upload a few images right before presenting, or attach a persistent disk (paid) and set `UPLOAD_DIR=/var/data/uploads` as shown in `render.yaml`. For a real deployment use an object store such as Cloudinary or S3.
- **Never commit `.env`.** `.gitignore` covers `.env` and `backend/uploads/`.
- Redeploys trigger automatically on every push to `main`.

## Testing
`npm run check-db` validates and live-tests the MongoDB connection string.

`npm run smoke` starts the app with a stubbed database and checks routing, validation, static files, JSON error handling and regex escaping. It needs no MongoDB.

## API routes
| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/health` | public |
| POST | `/api/auth/register` | public (rate limited) |
| POST | `/api/auth/login` | public (rate limited) |
| GET | `/api/auth/me` | logged in |
| GET | `/api/items` | public — supports `search`, `type`, `category`, `location`, `sort=oldest`, `page`, `limit` |
| GET | `/api/items/mine` | logged in — your reports, including returned ones |
| GET | `/api/items/:id` | public |
| POST | `/api/items` | logged in — multipart form data, field `image` optional |
| PUT | `/api/items/:id` | owner or admin (`status` is admin only) |
| DELETE | `/api/items/:id` | owner or admin — also deletes its claims and photo |
| POST | `/api/claims` | logged in |
| GET | `/api/claims/mine` | logged in |
| GET | `/api/claims` | admin |
| PATCH | `/api/claims/:id` | admin — `approved` or `rejected` |
| GET | `/api/admin/stats` | admin |
| GET | `/api/admin/items` | admin |

## Security behaviour
- Passwords hashed with bcrypt (cost 10); minimum 8 characters.
- Login and register limited to 20 attempts per IP per 15 minutes.
- Search and location input is escaped before it reaches a MongoDB regex.
- Only the owner or an admin can edit or delete a report; only an admin can change its status.
- Uploads are limited to 3 MB and to JPG, PNG, WEBP or GIF, and are stored under a random filename.

## Submission checklist
- [ ] At least 10 sample records
- [ ] 8 documented Postman tests
- [ ] One instructor-approved custom feature
- [ ] Deployment live on Render (see above)
- [ ] Screenshots
- [ ] University report
