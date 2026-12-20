# Prompt for Antigravity: set up and extend the backend

Paste everything below into Antigravity with this project folder open.

---

You are working on an existing Internship Management System (Node.js 22.13+, Express 4, built-in `node:sqlite`, JWT, bcryptjs, multer). Do not rewrite it in another language or framework.

## Rules
- Read `README.md` first, then `server.js`, `config.js` and the folders it lists.
- Keep the layout: access in `engines/e1-access`, matching logic in `engines/e2-logic` (no Express or SQL there), data in `engines/e3-data`, routes in `engines/e4-web/routes`.
- Do not change existing API paths or responses unless I ask; `public/index.html` depends on them.
- Never open, print or commit `data/real-data.json`. Use only the demo data.
- Write plain, readable code with short comments where the reason is not obvious.
- Show me a plan before each step, run `npm test` after it, and stop for my approval. All tests must pass.

## Step 1: set up and run
1. Check `node -v` is 22.13 or newer, then run `npm install`.
2. Add `.env.example` with PORT, JWT_SECRET, DB_FILE, UPLOAD_DIR, ADMIN_EMAIL, ADMIN_PASSWORD, PASSOUT_YEAR. Load `.env` with `node --env-file-if-exists=.env server.js` and add `.env` to `.gitignore`.
3. Run `npm test`, then `npm start`, and confirm http://localhost:3000 loads.

## Step 2: fix security gaps
1. `GET /api/file/:n` lets any logged-in user download any upload if they know the name. Allow only the owner, their assigned guide, their department's HOD, and the coordinator.
2. Refuse to start in production if JWT_SECRET or the admin password is still the default.
3. Stop accepting the token from the `?t=` query string, updating the frontend links to match.
4. Add login lockout after 5 wrong passwords (5 minutes) and security headers.
Add a test for each.

## Step 3: tidy the data layer
Move SQL out of the route files into functions in `engines/e3-data`, one area at a time.

## Step 4: new backend features
Ask me which feature to add. For each one: table change in `schema.js`, query functions in E3, any rules in E2, then the route with role and ownership checks, then tests.
