/**
 * Telegram Vehicle Tracker — Vehicle tracking with Telegram live location + Google Sheets.
 *
 * Flow:
 *   Driver shares "Live Location" with the Telegram bot
 *     → Telegram sends every update (message / edited_message) to this
 *       Apps Script Web App (webhook, doPost)
 *     → the position is written to the "Locations" sheet and the
 *       "Vehicles" sheet keeps the latest position of each vehicle
 *     → doGet serves a live map of all vehicles.
 *
 * Secrets live in Script Properties (Project Settings ▸ Script properties):
 *   TELEGRAM_BOT_TOKEN   token from @BotFather
 *   WEBHOOK_SECRET       any random string, used to verify Telegram requests
 */

const SHEETS = { LOG: 'Locations', VEHICLES: 'Vehicles', DRIVERS: 'Drivers' };
const ONLINE_MINUTES = 5; // a vehicle is "online" if it reported within this window

/* =========================================================
 *  Webhook: Telegram → Apps Script
 * ========================================================= */

function doPost(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    // Telegram can't send custom headers to Apps Script, so the secret travels as ?key=
    if ((e.parameter && e.parameter.key) !== props.getProperty('WEBHOOK_SECRET')) {
      return json_({ ok: false });
    }

    const update = JSON.parse(e.postData.contents);
    // First share arrives as `message`, every live update afterwards as `edited_message`
    const msg = update.message || update.edited_message;
    if (!msg) return json_({ ok: true });

    if (msg.location) {
      handleLocation_(msg, !!update.edited_message);
    } else if (msg.text) {
      handleCommand_(msg);
    }
  } catch (err) {
    console.error(err);
  }
  // Always 200, otherwise Telegram keeps retrying the same update
  return json_({ ok: true });
}

function handleLocation_(msg, isLiveUpdate) {
  const loc = msg.location;
  const driver = getDriver_(msg.from.id);
  const vehicle = driver ? driver.plate : `TG-${msg.from.id}`;
  const name = driver ? driver.name : [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ');
  const time = new Date((msg.edit_date || msg.date) * 1000);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_(SHEETS.LOG).appendRow([
      time, vehicle, name, msg.from.id, loc.latitude, loc.longitude,
      loc.horizontal_accuracy || '', loc.heading || '', loc.live_period ? 'live' : 'single',
    ]);
    upsertVehicle_(vehicle, name, msg.from.id, loc, time);
  } finally {
    lock.releaseLock();
  }

  // Confirm only the first share, not every live update
  if (!isLiveUpdate) {
    const text = loc.live_period
      ? `✅ Live tracking started for ${vehicle}.`
      : `📍 Location received. Use "Share Live Location" for continuous tracking.`;
    sendMessage_(msg.chat.id, text);
  }
}

function handleCommand_(msg) {
  const [cmd, ...args] = msg.text.trim().split(/\s+/);
  switch (cmd.split('@')[0]) {
    case '/start':
      sendMessage_(msg.chat.id,
        '🚗 Welcome to the Vehicle Tracker bot.\n\n' +
        '1) Register your vehicle: /register PLATE Full Name\n' +
        '2) Tap 📎 ▸ Location ▸ "Share My Live Location"\n' +
        'Use /status to see the latest position of every vehicle.');
      break;
    case '/register': {
      if (args.length < 2) return sendMessage_(msg.chat.id, 'Usage: /register 34ABC123 John Smith');
      registerDriver_(msg.from.id, args[0].toUpperCase(), args.slice(1).join(' '));
      sendMessage_(msg.chat.id, `✅ ${args[0].toUpperCase()} registered. You can now share your live location.`);
      break;
    }
    case '/status':
      sendMessage_(msg.chat.id, statusText_());
      break;
  }
}

/* =========================================================
 *  Web App: live map
 * ========================================================= */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Map')
    .setTitle('Vehicle Tracker')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Called from Map.html via google.script.run */
function getVehicles() {
  const rows = sheet_(SHEETS.VEHICLES).getDataRange().getValues().slice(1);
  const now = Date.now();
  return rows.filter(r => r[0]).map(r => ({
    plate: r[0], driver: r[1], lat: r[3], lng: r[4],
    updated: new Date(r[5]).toISOString(),
    online: now - new Date(r[5]).getTime() < ONLINE_MINUTES * 60 * 1000,
  }));
}

/** Route of one vehicle for the last N hours */
function getRoute(plate, hours) {
  const since = Date.now() - (hours || 6) * 3600 * 1000;
  return sheet_(SHEETS.LOG).getDataRange().getValues().slice(1)
    .filter(r => r[1] === plate && new Date(r[0]).getTime() >= since)
    .map(r => [r[4], r[5]]);
}

/* =========================================================
 *  Setup (run once from the editor)
 * ========================================================= */

function setup() {
  const headers = {
    [SHEETS.LOG]: ['Time', 'Vehicle', 'Driver', 'Telegram ID', 'Lat', 'Lng', 'Accuracy (m)', 'Heading', 'Type'],
    [SHEETS.VEHICLES]: ['Vehicle', 'Driver', 'Telegram ID', 'Lat', 'Lng', 'Last Update', 'Google Maps'],
    [SHEETS.DRIVERS]: ['Telegram ID', 'Plate', 'Name', 'Registered At'],
  };
  Object.entries(headers).forEach(([name, h]) => {
    const s = sheet_(name);
    s.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
    s.setFrozenRows(1);
  });
}

/**
 * After deploying as Web App (Execute as: Me, Access: Anyone),
 * paste the /exec URL into Script Properties as WEB_APP_URL and run this.
 */
function setWebhook() {
  const p = PropertiesService.getScriptProperties();
  const url = `${p.getProperty('WEB_APP_URL')}?key=${encodeURIComponent(p.getProperty('WEBHOOK_SECRET'))}`;
  Logger.log(telegram_('setWebhook', { url, allowed_updates: ['message', 'edited_message'], drop_pending_updates: true }));
}

function deleteWebhook() { Logger.log(telegram_('deleteWebhook', {})); }
function webhookInfo()   { Logger.log(telegram_('getWebhookInfo', {})); }

/* =========================================================
 *  Helpers
 * ========================================================= */

function upsertVehicle_(vehicle, name, tgId, loc, time) {
  const s = sheet_(SHEETS.VEHICLES);
  const plates = s.getRange(1, 1, Math.max(s.getLastRow(), 1), 1).getValues().map(r => r[0]);
  const rowIdx = plates.indexOf(vehicle);
  const row = [vehicle, name, tgId, loc.latitude, loc.longitude, time,
    `https://maps.google.com/?q=${loc.latitude},${loc.longitude}`];
  if (rowIdx > 0) s.getRange(rowIdx + 1, 1, 1, row.length).setValues([row]);
  else s.appendRow(row);
}

function getDriver_(tgId) {
  const row = sheet_(SHEETS.DRIVERS).getDataRange().getValues().find(r => String(r[0]) === String(tgId));
  return row ? { plate: row[1], name: row[2] } : null;
}

function registerDriver_(tgId, plate, name) {
  const s = sheet_(SHEETS.DRIVERS);
  const data = s.getDataRange().getValues();
  const i = data.findIndex(r => String(r[0]) === String(tgId));
  const row = [tgId, plate, name, new Date()];
  if (i > 0) s.getRange(i + 1, 1, 1, 4).setValues([row]);
  else s.appendRow(row);
}

function statusText_() {
  const v = getVehicles();
  if (!v.length) return 'No vehicle has reported a location yet.';
  return v.map(x => `${x.online ? '🟢' : '⚪'} ${x.plate} — ${x.driver}\n` +
    `   ${Utilities.formatDate(new Date(x.updated), Session.getScriptTimeZone(), 'MMM d, HH:mm')}  ` +
    `https://maps.google.com/?q=${x.lat},${x.lng}`).join('\n');
}

function sendMessage_(chatId, text) {
  return telegram_('sendMessage', { chat_id: chatId, text, disable_web_page_preview: true });
}

function telegram_(method, payload) {
  const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_BOT_TOKEN');
  const res = UrlFetchApp.fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify(payload), muteHttpExceptions: true,
  });
  return JSON.parse(res.getContentText());
}

function sheet_(name) {
  const ss = SpreadsheetApp.getActive();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
