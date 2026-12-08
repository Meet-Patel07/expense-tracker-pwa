# 💰 LifeExpense Tracker PWA

A fast, lightweight, offline-first **Expense, Wallet, Goal & Udhar Tracker Progressive Web App (PWA)** built with **HTML5, CSS3, and Vanilla JavaScript**, with optional **Firebase Google Sign-In & Firestore Cloud Sync**.

---

## 🌐 Live Demo

Try the live application:

👉 **LifeExpense Tracker PWA**  
Live Demo: https://lifeexpense-tracker.netlify.app/

---

## ✨ Features

### ⚡ Daily Speed & Habit Loop
- **1-Line Magic Quick Bar & Voice Input:** Type `"swiggy 240 upi"`, `"chai 20 cash"`, or paste a **Bank/UPI SMS** (`"Paid Rs. 240.00 to Swiggy via UPI"`) to auto-extract amount, category, wallet, and note.
- **Custom Quick-Log Shortcuts:** 1-tap daily presets (`☕ Chai`, `🛺 Auto`, `🍽️ Lunch`, `🛒 Groceries`, `↻ Repeat Last`) + customizable shortcuts (`⚙️ Edit`) with anti-double-tap guard.
- **Daily Pulse & Streaks:** Live `Today's Spend`, `Safe / day` allowance, `🔥 Daily Streak`, `No-Spend Day` toggle, and smart month-over-month insights.
- **Fast Entry Modal:** Auto-focused amount with `+20/+50/+100/+500` chips, inline math (`120+45`), **💱 Multi-Currency FX Converter**, smart note auto-category, **⚠️ Duplicate & 3x Overspend Guard**, **🍕 Split Bill with Friends**, **✨ Multi-line Bill / SMS / UPI QR Scan** + Camera capture, and **📎 IndexedDB Receipt Photo Storage**.

### 💼 Wallets, Plan & Interactive Reports
- **Custom Wallets & Credit Cards:** Default (`📱 UPI`, `💵 Cash`, `💳 Card`) + unlimited custom Bank/UPI/Cash accounts & **💳 Credit Cards with Utilization Bar & Due-Date Countdown**.
- **Plan Tab (`🎯 Budgets` · `💎 Goals` · `🤝 Udhar` · `🔁 Subs`):** Monthly & per-category budgets with **Budget Rollover**, Savings Goals, Udhar ledger (**📲 WhatsApp Remind** + Wallet Settlement), **✈️ Shared Trip/Flat Split Rooms** (Simplified Debts + Share Invite Link + Firestore `/groups`), and **🔁 Subscriptions & Bills Hub** (`Pay Now`, `Pause/Resume`).
- **Interactive Reports:** **💯 Financial Health Score (0–100)** with **End-of-Month Spend Forecast**, **📈 Month-over-Month (MoM) % Diff**, **📅 Yearly Overview**, Spend Heatmap Calendar, Daily Spending chart with **Daily Budget Pace Line**, tap-to-inspect breakdowns, and **🏷️ Trip & Event `#tags`**.
- **Activity Power Tools:** Swipe left to delete / swipe right to repeat today, multi-select bulk delete, clickable `#tag` pills & filter banner, collapsible advanced filters.

### 🔒 Cloud Sync, Themes, Privacy & Imports/Exports
- **Optional Google Sign-In & Firestore Sync:** Start instantly offline as Guest or sign in with Google (`auth-config.js`) for cross-device Firestore sync (including Shared Group Rooms).
- **Themes, Biometrics & Full i18n:** **🌓 Auto / ☀️ Light / 🌙 Dark / 🖤 Pure Black AMOLED** modes + **5 Accent Colors**, header **👁️ Privacy Blur**, **4-Digit App PIN Lock** + **🧬 Biometric/Passkey (WebAuthn) Unlock** + **Auto-Lock**, and 100% **English / Hinglish / ગુજરાતી** localization.
- **Imports, Exports & Offline PWA:** **PWA Home Screen Shortcuts**, Smart **📥 CSV Import**, statement-grade **PDF Export**, **CSV Export**, **JSON Backup/Restore WITH Receipt Photos**, WhatsApp Summary Share, and Network-First Service Worker (`sw.js`).

---

## 🛠️ Tech Stack

- **HTML5 / CSS3 / Vanilla JavaScript**
- **Web Storage API (`localStorage`) + Web Crypto API**
- **Firebase Auth & Cloud Firestore** *(subcollection-based Cloud DB with offline persistence + `firestore.rules`)*
- **jsPDF** *(PDF statement export)*
- **Service Worker + Web App Manifest**

---

## 🔥 Firebase Firestore Cloud Database Setup

1. Open [Firebase Console](https://console.firebase.google.com/) and select your project (`expense-tracker-pwa-91a3f`).
2. Go to **Build → Firestore Database → Create database** (Production mode, region `asia-south1`).
3. Open **Firestore → Rules**, paste the contents of `firestore.rules`, and click **Publish**.
4. Data is stored under `/users/{uid}` with subcollections:
   - `categories`
   - `transactions`
   - `goals`
   - `udhar`

---

## 📂 Project Structure

```text
expense-tracker-pwa/
├── icons/
│   ├── expenses-favicon.png
│   ├── icon-192.png
│   ├── icon-512.png
│   └── icon-maskable-512.png
├── index.html
├── styles.css
├── app.js
├── auth-config.js
├── firestore.rules
├── sw.js
├── manifest.webmanifest
└── README.md
```
