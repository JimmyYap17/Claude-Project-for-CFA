# Voice Wallet

A spending tracker for your iPhone where you **say** what you spent instead of filling in a form. Amounts are in SGD.

**App address:** https://jimmyyap17.github.io/Claude-Project-for-CFA/wallet/

## How it works

1. Open **Wallet** from your Home Screen and tap **Tap to speak**. The keyboard opens; tap its 🎤 and talk:
   > "Lunch 12.50, Grab 8, kopi siew dai 1.80, NTUC 63 yesterday"
2. Each expense appears as a draft with an amount, a note, a category and a date. Anything the app couldn't place is highlighted in yellow and marked **check**.
3. Tap **Confirm all**. That's the only tap needed when the drafts are right. **Undo** appears for 5 seconds afterwards.

To fix a draft, tap its category, amount, note or date before confirming. **When you change a category, the app learns that phrase**: correct "pasar malam" to Food once, and next time it goes to Food on its own. Everything it has learned is listed under **Settings → What it has learned**, where you can remove a rule.

### Things it understands

| You say | It records |
|---|---|
| "Lunch 12.50, Grab 8 and coffee 5.40" | three entries |
| "lunch 12 grab 8" (no commas) | two entries |
| "Spent 12 dollars on chicken rice at Maxwell" | S$12.00 · Chicken rice at Maxwell · Food |
| "kopi 1 dollar 80 cents", "haircut twenty dollars" | S$1.80, S$20.00 |
| "two coffees $9" | S$9.00 (the `$` marks the money) |
| "Shopee 1.2k", "rent 2,400" | S$1,200, S$2,400 |
| "yesterday", "on Sunday", "last Friday" | that date, for every item in the sentence |
| "Got paid salary 5,200", "refund 30" | income, not spending |

The parser runs entirely on your phone, with no AI service and no cost. It starts with a dictionary of Singapore places and words (hawker dishes, NTUC, Sheng Siong, Grab, Gojek, MRT, EZ-Link, Shopee, Singtel, HDB and more) and grows with what you teach it.

### Other ways it saves typing

- **One-tap chips:** anything you've logged at least twice in the last 90 days (same note and amount, like "Kopi S$1.80") becomes a chip above the drafts.
- **Recurring:** add rent, Netflix or your phone bill under **Settings → Recurring** with the day it's due. On that day it's added to your drafts, ready to confirm.
- **Monthly budget:** set it in Settings to see what's left at the top of the Add screen.

### Seeing where it goes

- **History:** every entry by day. Search it, or tap an entry to edit or delete it.
- **Insights:** a month's spending, daily average, income and savings, a breakdown by category, top spends, and the biggest change from the month before.
- **Export:** **Settings → Download CSV** gives a file for Numbers or Excel.

## Setup

### Try it straight away
Open the address in Safari, tap **Share → Add to Home Screen**, and start logging. Until Firebase is connected, entries are saved **on that iPhone only** (the header says "This device only").

### Turn on sync and backup (about 10 minutes, once)
This uses a **new Firebase project**, separate from the flashcards app.

1. Go to <https://console.firebase.google.com> → **Create a project**, named e.g. `voice-wallet`. Analytics isn't needed.
2. **Build → Authentication → Get started → Sign-in method → Email/Password → Enable → Save.**
3. **Build → Firestore Database → Create database**, choose the `asia-southeast1` (Singapore) location and **production mode**.
4. In Firestore's **Rules** tab, replace everything with the contents of [`firestore.rules`](firestore.rules) and **Publish**. These rules let each person read and write only their own wallet.
5. **Project settings (gear) → Your apps → `</>`**, register an app named `Wallet` (no Hosting needed) and copy the `firebaseConfig` values.
6. Open [`wallet/firebase-config.js`](firebase-config.js) on GitHub, tap the pencil, paste your values over the `PASTE…` placeholders and commit.

Reopen the app. It asks for a username and password; the first time, this creates your wallet. Use the same details on any other device. Entries you saved on the phone before sync was set up are offered for moving into your account the first time you sign in.

## Files

| File | Purpose |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app |
| `parser.js` | Turns what you say into amounts, notes, categories and dates |
| `firebase-config.js` | Your Firebase project settings |
| `firestore.rules` | Database security rules |
| `manifest.webmanifest`, `sw.js`, `icons/` | Home Screen install and offline use |
