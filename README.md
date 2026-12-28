# Chat website

## Run on your computer
1. Install Node.js 18 or newer (nodejs.org).
2. In this folder: `npm install` then `npm start`
3. Open http://localhost:3000
4. To test, create a second account in a private/incognito window.

## Put it online
Use a host that runs Node.js and keeps files on a persistent disk (a VPS, or Render/Railway with a volume).
Start command: `npm start`. Set the environment variable `HTTPS=1` when served over https.
Accounts, messages and uploads are saved in the `data/` folder. Back it up.

## Limits of this starter
Messages are stored in one JSON file (fine for a small group), are not end-to-end encrypted,
logins reset when the server restarts, and there is no password reset, blocking or group chat.
