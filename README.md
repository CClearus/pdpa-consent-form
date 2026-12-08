# PDPA consent form · แบบสอบถามการให้สิทธิและความยินยอม

Consent form for the interview research of our Elemental Hackathon project
(Passion Seed X The Next Decade). Node.js only, no packages: the database is Node's built-in SQLite.

- `/` : consent form (age range, occupation, consent boxes, drawn signature, name under the signature)
- `/data` : research team viewer, needs the password in `ADMIN_PASSWORD`

Privacy by design:
- Age and occupation are stored in a separate table from names and signatures, with nothing linking them.
- Everything is deleted automatically 30 days after it was recorded (checked every hour), or at once from `/data`.
- The database file (`consent.db`) is git-ignored and never leaves the server.

## Run locally

Node.js 22.13 or newer. Double-click `start.bat`, or:

```
ADMIN_PASSWORD=your-password node server.js
```

Open http://localhost:3000 (form) and http://localhost:3000/data (viewer).

## Deploy (any Node host: Render, Railway, Hostinger Node.js app, a VPS)

| Setting | Value |
|---|---|
| Start command | `npm start` |
| Node version | 22.13+ |
| `ADMIN_PASSWORD` | a long password, set as an environment variable (never in the code) |
| `DATA_DIR` | a folder on a **persistent disk**, e.g. `/var/data` |
| `PORT` | given by the host |

Without a persistent disk the host wipes `consent.db` on every redeploy or restart.
Use HTTPS (all of the hosts above give it): the form carries names and signatures.
