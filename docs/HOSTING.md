# Hosting BucketQuest on Hostinger (bucketquest.com)

Status: plan. Items marked **[verify]** must be checked on your Hostinger account before launch.

## 1. What the app needs

| Need | Setting | Notes |
|---|---|---|
| Node.js 22.13 or newer | Hostinger Node.js app, Node version 22 | **[verify]** the version list in your hPanel |
| Start command | `npm start` | Runs `node server/index.js` |
| Port | `PORT` (Hostinger sets this) | The app already reads `PORT` |
| Database | `DB_PATH` pointing at a file in the app's folder, for example `/home/.../data/bucketquest.db` | **[verify]** the file survives redeploys and restarts. Hostinger's examples use MySQL |
| Photo uploads | `data/uploads` next to the database | Same persistence question as the database |
| Production mode | `NODE_ENV=production` | Turns off demo sign-in and demo checkout |
| HTTPS | Hostinger's SSL for bucketquest.com | Enable in hPanel |

## 2. Settings for launch

- `NODE_ENV=production`: sign-in is by username and password only. Demo checkout is off, so subscriptions and group passes cannot be bought until a real payment provider is connected. This is the main launch blocker.
- `AUTO_SIGN_IN=0`: explicit, in case `NODE_ENV` is missed.
- `OLLAMA_URL`: leave unset. Shared hosting cannot run Ollama, so AI ideas show "offline" unless you host Ollama on a separate machine and set its address here.
- `FREE_MEMBER_LIMIT`: no longer used; the subscription and group-pass rules replace it.

## 3. Steps

1. **Domain.** Check that bucketquest.com is available or already yours, then point its DNS to Hostinger, using the nameservers or DNS records hPanel shows. **[verify]** the domain is registered to the team, not to one person.
2. **App.** In hPanel, add a Node.js web app. Connect the GitHub repository `DillonSantana/bucket-quest`, branch `main`. Set the start command to `npm start`.
3. **Settings.** Add the environment variables from section 2.
4. **Data.** Run `npm run seed:demo` once on the server if you want the demo lists and friends live. Leave it out for a real launch.
5. **SSL.** Enable HTTPS for bucketquest.com in hPanel.
6. **Test.** Sign up, create a list, invite a second account, and check that a view-only account cannot edit.
7. **Backups.** Download `data/bucketquest.db` and `data/uploads` regularly. Hostinger's backup feature **[verify]** may cover this.

## 4. Risks to plan for

- **Idle shutdown:** the first visit after a quiet period is slow. Consider a free uptime monitor that pings the site every few minutes.
- **Database persistence:** if the file is lost on redeploy, every account and list is lost. Test this before any real user relies on it.
- **No AI on shared hosting:** the AI features stay offline on the live site.
- **No payments:** nothing can be bought until a payment provider is connected.
- **Login protection:** sign-in is throttled per username only. Add a per-address limit before launch.
