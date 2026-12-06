# 🚗 Araç Takip — Vehicle Tracking with Telegram & Google Sheets

A serverless vehicle tracking system. Drivers share their **Telegram Live Location** with a bot; every position update is pushed to a **Google Apps Script Web App**, stored in **Google Sheets**, and shown on a **live map**.

No GPS hardware, no app to install, no server to pay for — every driver already has Telegram.

> Originally built and used in production to follow distribution vehicles in the field in real time.

## 🧭 How it works

```
 Driver's phone                 Telegram                Google Apps Script (Web App)          Google Sheets
┌──────────────┐  live      ┌──────────────┐ webhook  ┌────────────────────────────┐       ┌──────────────┐
│ Share Live   │ ─────────▶ │  Bot API     │ ───────▶ │ doPost()                   │ ────▶ │ Locations    │
│ Location     │  location  │ message /    │  (JSON)  │  • verify secret           │       │ Vehicles     │
└──────────────┘            │ edited_msg   │          │  • log + upsert vehicle    │       │ Drivers      │
                            └──────────────┘          │  • reply to driver         │       └──────────────┘
                                                      │ doGet() → Map.html (Leaflet│◀── dispatcher opens
                                                      │   live map, auto-refresh)  │     the web app URL
                                                      └────────────────────────────┘
```

When a user shares a live location, Telegram first sends a `message` with `location.live_period`, then keeps sending `edited_message` updates as the device moves. The web app handles both.

## ✨ Features

- 📍 **Real-time tracking** via Telegram live location (updates every few seconds while moving)
- 🗺 **Live map** (Leaflet + OpenStreetMap) with online/offline status, auto-refresh every 15 s
- 🛣 **Route history** — click a vehicle to draw its path for the last 6 hours
- 🧾 **Full log** of every position in the `Locations` sheet (accuracy, heading, time)
- 🪪 **Driver registration** — `/kayit 34ABC123 Ad Soyad` links a Telegram user to a plate
- 💬 **Bot commands** — `/start`, `/kayit`, `/durum` (status of all vehicles with Google Maps links)
- 🔒 **Secret-protected webhook** and credentials stored in Script Properties
- 🔐 `LockService` prevents write conflicts when many vehicles report at once

## 🚀 Setup

1. **Create the bot** — talk to [@BotFather](https://t.me/BotFather), `/newbot`, copy the token.
2. **Create a Google Sheet** → *Extensions ▸ Apps Script*, add `Code.gs` and an HTML file named `Map` with `Map.html`.
3. **Script properties** (*Project Settings ▸ Script properties*):

   | Property | Value |
   |---|---|
   | `TELEGRAM_BOT_TOKEN` | token from BotFather |
   | `WEBHOOK_SECRET` | any long random string |
   | `WEB_APP_URL` | filled in after step 5 |

4. Run **`setup()`** once — creates the `Locations`, `Vehicles` and `Drivers` sheets.
5. **Deploy ▸ New deployment ▸ Web app** — *Execute as: Me*, *Who has access: Anyone*. Copy the `/exec` URL into `WEB_APP_URL`.
6. Run **`setWebhook()`** — Telegram now posts updates to your web app. (`webhookInfo()` to check.)
7. Open the `/exec` URL in a browser → live map. 🎉

> After changing the code, update the **existing** deployment (Manage deployments ▸ Edit ▸ New version) so the webhook URL stays the same.

### Driver side
1. Open the bot, send `/kayit 34ABC123 Ahmet Yılmaz`
2. 📎 ▸ **Location** ▸ **Share My Live Location** (15 min / 1 h / 8 h)

## 🗂 Sheets

| Sheet | Contents |
|---|---|
| `Locations` | Time, Vehicle, Driver, Telegram ID, Lat, Lng, Accuracy, Heading, Type |
| `Vehicles` | One row per vehicle with its latest position + Google Maps link |
| `Drivers` | Telegram ID ↔ plate ↔ name |

## 🔒 Security notes

- Bot token and webhook secret are never in the code — only in Script Properties.
- Requests without the correct `?key=` secret are ignored.
- The map page exposes vehicle positions to anyone with the URL; for private use, deploy with *Who has access: Anyone with Google account* or restrict to your domain (the Telegram webhook itself needs *Anyone*, so use two separate deployments if needed).

## 🛠 Tech

Google Apps Script (V8) · Telegram Bot API (webhooks, live location) · Google Sheets · HtmlService · Leaflet · OpenStreetMap

## License
MIT © Kazım Sütoğlu
