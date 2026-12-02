/* ============================================================
   Becoming Bergkamp · RSVP relay · Google Apps Script
   ------------------------------------------------------------
   Lives inside the Google Sheet that collects replies
   (Extensions · Apps Script). Receives each reply from the site's
   /api/rsvp function, writes it to the Sheet, and sends the emails.

   One-time setup (about ten minutes):
     1. Make a new Google Sheet. Name it whatever you like.
     2. Extensions · Apps Script. Delete the sample code, paste this file.
     3. Fill in SECRET and NOTIFY_TO below.
     4. Run the function `setup` once (choose it in the toolbar, press Run,
        approve the permissions). It builds the Guests, Replies and Summary tabs.
     5. Deploy · New deployment · type "Web app".
          Execute as: Me
          Who has access: Anyone
        Copy the web app URL (ends in /exec).
     6. In Vercel · your project · Settings · Environment Variables, add
          RSVP_WEBHOOK_URL = that URL
          RSVP_SECRET      = the same SECRET as below
        and redeploy the site.
     7. Optional: run `testReply` here to drop a sample row in and check
        that the two emails arrive. Delete the sample rows afterwards.

   If you ever edit this file again, you must Deploy · Manage deployments ·
   edit · New version, or the site keeps talking to the old copy.
   ============================================================ */

var SECRET = 'paste-a-long-random-string-here';          // same value as RSVP_SECRET in Vercel
var NOTIFY_TO = ['laurarestumm@gmail.com', 'william@example.com']; // who hears about every reply
var REPLY_TO = 'laurarestumm@gmail.com';                 // guest confirmations reply here
var SENDER_NAME = 'Laura & William';
var SITE = 'https://becoming-bergkamp.vercel.app';

// The master guest list ("Wedding Invites"). The RSVP page searches it so guests can
// find their name, and each reply marks the RSVP and # Attending columns there.
// Only names, households and an eight-or-under flag ever leave this script; never
// addresses or notes.
var RSVP_SHEET_ID = '1yN1A07SoUacIJovtF56KmIEKioI2MX6VP-nJ0-vo3aY';
var GUEST_LIST_ID = '1gWT-nBPu5Pft_EKS8pf_bdEGIOtYHDTHImxJC89j7OM';

var SHEET_GUESTS = 'Guests';
var SHEET_REPLIES = 'Replies';
var SHEET_SUMMARY = 'Summary';

var ATTEND_LABEL = {
  both: 'Ceremony & Reception',
  ceremony: 'Ceremony only',
  reception: 'Reception only',
  none: 'Regretfully unable'
};

var GUEST_HEADERS = [
  'Received', 'Reply ID', 'Party Email', 'Guest', 'Attending',
  'Ceremony', 'Reception', '8 or Under', 'Plates',
  'Dietary', 'Dietary Detail',
  'Songs', 'Note', 'Current'
];
var REPLY_HEADERS = [
  'Received', 'Reply ID', 'Party Email', 'Guests', 'Ceremony', 'Reception',
  '8 or Under', 'Plates', 'Dietary', 'Songs', 'Note', 'Current'
];

/* ---------- Web app entry points ---------- */

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action === 'guests') {
    if (p.secret !== SECRET) return json({ ok: false, error: 'forbidden' });
    try {
      return json({ ok: true, households: readGuestList() });
    } catch (err) {
      console.error('readGuestList failed: ' + err);
      return json({ ok: false, error: 'guest-list-unavailable' });
    }
  }
  return json({ ok: true, service: 'becoming-bergkamp-rsvp' });
}

function doPost(e) {
  var data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ ok: false, error: 'bad-json' });
  }
  if (!data || data.secret !== SECRET) {
    return json({ ok: false, error: 'forbidden' });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    ensureSheets(ss);
    var reply = normalize(data);
    supersedeEarlier(ss, reply.email);
    writeReply(ss, reply);
  } finally {
    lock.releaseLock();
  }

  // Mark the master guest list. A problem here should never lose the reply.
  try { reply.unlisted = updateGuestList(reply); } catch (err) { console.error('updateGuestList failed: ' + err); reply.unlisted = []; }

  // Emails go out after the Sheet is safe. A mail hiccup should not lose the row.
  try { notifyCouple(reply); } catch (err) { console.error('notifyCouple failed: ' + err); }
  try { confirmGuest(reply); } catch (err) { console.error('confirmGuest failed: ' + err); }

  return json({ ok: true, id: reply.id });
}

/* ---------- Shaping the reply ---------- */

function normalize(data) {
  var guests = (data.guests || []).map(function (g) {
    var attend = ATTEND_LABEL[g.attend] ? g.attend : 'none';
    var ceremony = attend === 'both' || attend === 'ceremony';
    var reception = attend === 'both' || attend === 'reception';
    var child = attend !== 'none' && g.child === true;
    var diet = null;
    if (g.diet && attend !== 'none' && (g.diet.kind || g.diet.detail)) {
      diet = {
        kind: g.diet.kind === 'allergy' ? 'Allergy' : 'Intolerance',
        detail: String(g.diet.detail || '').trim()
      };
    }
    return {
      name: String(g.name || '').trim(),
      listName: String(g.listName || '').trim(),
      attend: attend,
      label: ATTEND_LABEL[attend],
      ceremony: ceremony,
      reception: reception,
      child: child,
      diet: diet,
      plates: reception ? (child ? 0.5 : 1) : 0
    };
  }).filter(function (g) { return g.name; });

  var receptionCount = guests.filter(function (g) { return g.reception; }).length;

  return {
    id: String(data.id || ('R-' + Date.now().toString(36).toUpperCase())),
    received: data.receivedAt ? new Date(data.receivedAt) : new Date(),
    email: String(data.email || '').trim().toLowerCase(),
    guests: guests,
    ceremonyCount: guests.filter(function (g) { return g.ceremony; }).length,
    receptionCount: receptionCount,
    childCount: guests.filter(function (g) { return g.reception && g.child; }).length,
    plates: guests.reduce(function (n, g) { return n + g.plates; }, 0),
    dietary: guests.filter(function (g) { return g.diet; }).map(function (g) {
      return g.name + ': ' + g.diet.kind.toLowerCase() + (g.diet.detail ? ', ' + g.diet.detail : '');
    }).join(' · '),
    songs: (data.songs || []).map(function (s) { return String(s).trim(); }).filter(Boolean),
    note: String(data.note || '').trim()
  };
}

/* ---------- Sheet writes ---------- */

function ensureSheets(ss) {
  if (!ss.getSheetByName(SHEET_GUESTS) || !ss.getSheetByName(SHEET_REPLIES) || !ss.getSheetByName(SHEET_SUMMARY)) {
    setup();
  }
}

function supersedeEarlier(ss, email) {
  if (!email) return;
  [SHEET_GUESTS, SHEET_REPLIES].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    var last = sh.getLastRow();
    if (last < 2) return;
    var emailCol = 3;
    var currentCol = name === SHEET_GUESTS ? GUEST_HEADERS.length : REPLY_HEADERS.length;
    var emails = sh.getRange(2, emailCol, last - 1, 1).getValues();
    var current = sh.getRange(2, currentCol, last - 1, 1).getValues();
    var changed = false;
    for (var i = 0; i < emails.length; i++) {
      if (String(emails[i][0]).toLowerCase() === email && current[i][0] === 'Yes') {
        current[i][0] = 'No';
        changed = true;
      }
    }
    if (changed) sh.getRange(2, currentCol, last - 1, 1).setValues(current);
  });
}

function writeReply(ss, r) {
  var guests = ss.getSheetByName(SHEET_GUESTS);
  var songs = r.songs.join(' · ');
  var rows = r.guests.map(function (g, i) {
    return [
      r.received, r.id, r.email, g.name, g.label,
      g.ceremony ? 'Yes' : 'No',
      g.reception ? 'Yes' : 'No',
      g.child ? 'Yes' : 'No',
      g.plates,
      g.diet ? g.diet.kind : '',
      g.diet ? g.diet.detail : '',
      i === 0 ? songs : '',
      i === 0 ? r.note : '',
      'Yes'
    ];
  });
  if (rows.length) {
    guests.getRange(guests.getLastRow() + 1, 1, rows.length, GUEST_HEADERS.length).setValues(rows);
  }

  var replies = ss.getSheetByName(SHEET_REPLIES);
  replies.appendRow([
    r.received, r.id, r.email,
    r.guests.map(function (g) { return g.name; }).join(', '),
    r.ceremonyCount, r.receptionCount, r.childCount, r.plates,
    r.dietary, songs, r.note, 'Yes'
  ]);
}

/* ---------- The master guest list ---------- */

// Rows like "Arlo's +1", "Elle's fiancé", "Pizonka child 1" or "Ginger's mom" stand
// in for someone whose name we do not know yet. The guest types it on the RSVP and
// the reply writes the real name back into the list.
function isPlaceholder(name) {
  return /('s\s*\+1|\+1$|'s fianc|'s mom$|'s dad$|'s guest$|\bchild(\s*\d+)?$)/i.test(String(name || '').trim());
}

function guestListSheet() {
  var book = SpreadsheetApp.openById(GUEST_LIST_ID);
  return book.getSheets()[0];
}

function headerIndex(headers) {
  var map = {};
  for (var i = 0; i < headers.length; i++) map[String(headers[i]).trim().toLowerCase()] = i;
  return {
    name: map['name'],
    mailing: map['mailing name'],
    notes: map['notes'],
    rsvp: map['rsvp'],
    attending: map['# attending']
  };
}

// Households in sheet order. A row with a Mailing Name starts a household; the rows
// under it (spouse, +1, kids) belong to it until the next Mailing Name.
function readGuestList() {
  var values = guestListSheet().getDataRange().getValues();
  if (values.length < 2) return [];
  var c = headerIndex(values[0]);
  var out = [];
  var current = null;
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var name = String(row[c.name] || '').trim();
    if (!name) continue;
    var mailing = c.mailing != null ? String(row[c.mailing] || '').trim() : '';
    var notes = c.notes != null ? String(row[c.notes] || '') : '';
    if (mailing || !current) {
      current = { label: mailing || name, members: [] };
      out.push(current);
    }
    var open = isPlaceholder(name);
    var shown = open ? '' : name.replace(/\s*\([^)]*\)\s*$/, '').trim();   // "Andrew (Rachel's)" shows as "Andrew"
    current.members.push({
      listName: name,
      name: shown,
      open: open,
      child: /^(child|son|daughter) of/i.test(notes.trim()) || /\bchild(\s*\d+)?$/i.test(name)
    });
  }
  return out;
}

// Marks RSVP and # Attending for each guest on the reply. Returns the names that
// could not be matched to a row, so the couple can add them by hand.
function updateGuestList(r) {
  var sheet = guestListSheet();
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return r.guests.map(function (g) { return g.name; });
  var c = headerIndex(values[0]);
  if (c.name == null || c.rsvp == null) return [];

  var index = {};
  for (var i = 1; i < values.length; i++) {
    var key = String(values[i][c.name] || '').trim().toLowerCase();
    if (key && !(key in index)) index[key] = i + 1;            // sheet row number
  }

  var unlisted = [];
  r.guests.forEach(function (g) {
    var row = (g.listName && index[g.listName.toLowerCase()]) || index[g.name.toLowerCase()];
    if (!row) { unlisted.push(g.name); return; }
    var coming = g.attend !== 'none';
    sheet.getRange(row, c.rsvp + 1).setValue(coming ? 'Attending' : 'Not Attending');
    if (c.attending != null) sheet.getRange(row, c.attending + 1).setValue(coming ? 1 : 0);
    if (g.listName && isPlaceholder(g.listName) && g.name && g.name.toLowerCase() !== g.listName.toLowerCase()) {
      sheet.getRange(row, c.name + 1).setValue(g.name);      // "Arlo's +1" becomes the real name
      index[g.name.toLowerCase()] = row;
    }
  });
  return unlisted;
}

/* ---------- Catch-up sync from the RSVP sheet ---------- */

// Reads every current reply on the Guests tab of this RSVP sheet and marks each
// person on the Wedding Invites list. Safe to run again: it only sets RSVP and
// # Attending. Covers replies that arrived before the live sync existed and any
// row added to the Guests tab by hand.
function syncAllReplies() {
  var ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(RSVP_SHEET_ID);
  var sh = ss.getSheetByName(SHEET_GUESTS);
  if (!sh || sh.getLastRow() < 2) return { replies: 0, unlisted: [] };
  var values = sh.getRange(2, 1, sh.getLastRow() - 1, GUEST_HEADERS.length).getValues();
  var byReply = {};
  var order = [];
  values.forEach(function (row) {
    var name = String(row[3] || '').trim();
    var current = String(row[13] || 'Yes').trim();
    if (!name || current === 'No') return;
    var id = String(row[1] || row[2] || name);
    if (!byReply[id]) { byReply[id] = { guests: [] }; order.push(id); }
    var label = String(row[4] || '');
    byReply[id].guests.push({ name: name, listName: '', attend: /unable|not/i.test(label) ? 'none' : 'both' });
  });
  var unlisted = [];
  order.forEach(function (id) { unlisted = unlisted.concat(updateGuestList(byReply[id])); });
  Logger.log('Synced ' + order.length + ' replies. Not on the guest list: ' + (unlisted.join(', ') || 'none'));
  return { replies: order.length, unlisted: unlisted };
}

// Run once: re-runs the catch-up sync every hour, so any reply that lands on the
// RSVP sheet some other way still marks the guest list.
function installSyncTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncAllReplies') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncAllReplies').timeBased().everyHours(1).create();
}

/* ---------- Emails ---------- */

function notifyCouple(r) {
  var names = r.guests.map(function (g) { return g.name; }).join(', ');
  var attending = r.guests.filter(function (g) { return g.attend !== 'none'; }).length;
  var subject = 'RSVP · ' + names + ' · ' + (attending ? attending + ' attending' : 'regrets');

  var lines = r.guests.map(function (g) {
    return '<tr><td style="padding:6px 12px 6px 0;">' + esc(g.name) + (g.child ? ' <em style="color:#777;">(8 or under)</em>' : '')
      + (g.diet ? '<br><em style="color:#8f2b2b;">' + esc(g.diet.kind) + (g.diet.detail ? ': ' + esc(g.diet.detail) : '') + '</em>' : '') + '</td>'
      + '<td style="padding:6px 0;color:#555;">' + g.label + '</td></tr>';
  }).join('');

  var html = wrap(
    '<p style="margin:0 0 18px;font-size:13px;letter-spacing:0.3em;text-transform:uppercase;color:#888;">New reply · ' + esc(r.id) + '</p>'
    + '<table style="border-collapse:collapse;font-size:16px;">' + lines + '</table>'
    + '<p style="margin:22px 0 4px;">Ceremony: <strong>' + r.ceremonyCount + '</strong> &nbsp;·&nbsp; Reception: <strong>' + r.receptionCount + '</strong>'
    + (r.childCount ? ' &nbsp;·&nbsp; Eight or under: <strong>' + r.childCount + '</strong>' : '')
    + ' &nbsp;·&nbsp; Plates: <strong>' + r.plates + '</strong></p>'
    + (r.dietary ? '<p style="margin:4px 0;color:#8f2b2b;">Dietary: ' + esc(r.dietary) + '</p>' : '')
    + (r.unlisted && r.unlisted.length ? '<p style="margin:14px 0 4px;color:#8f2b2b;">Not on the guest list yet: ' + esc(r.unlisted.join(', ')) + '. Add them to Wedding Invites by hand.</p>' : '')
    + (r.songs.length ? '<p style="margin:14px 0 4px;">Songs: ' + esc(r.songs.join(' · ')) + '</p>' : '')
    + (r.note ? '<p style="margin:14px 0 4px;padding:12px 16px;border-left:2px solid #b89149;background:#faf7f0;">' + esc(r.note).replace(/\n/g, '<br>') + '</p>' : '')
    + '<p style="margin:22px 0 0;color:#777;font-size:14px;">From ' + esc(r.email) + ' &nbsp;·&nbsp; <a href="' + SpreadsheetApp.getActiveSpreadsheet().getUrl() + '" style="color:#b89149;">Open the Sheet</a></p>'
  );

  MailApp.sendEmail({
    to: NOTIFY_TO.join(','),
    replyTo: r.email,
    subject: subject,
    htmlBody: html,
    name: 'Becoming Bergkamp RSVP'
  });
}

function confirmGuest(r) {
  if (!r.email) return;
  var firsts = firstNames(r.guests);
  var attending = r.guests.filter(function (g) { return g.attend !== 'none'; }).length;

  var lines = r.guests.map(function (g) {
    return '<tr><td style="padding:6px 12px 6px 0;">' + esc(g.name) + (g.child ? ' <em style="color:#777;">(eight or under)</em>' : '')
      + (g.diet ? '<br><em style="color:#666;">' + esc(g.diet.kind.toLowerCase()) + (g.diet.detail ? ': ' + esc(g.diet.detail) : '') + '</em>' : '') + '</td>'
      + '<td style="padding:6px 0;color:#555;">' + g.label + '</td></tr>';
  }).join('');

  var whereLine = '';
  if (r.receptionCount) {
    whereLine = '<p style="margin:18px 0 0;">We will see you at Crestview Country Club. Cocktails are received at half past five.</p>';
  } else if (r.ceremonyCount) {
    whereLine = '<p style="margin:18px 0 0;">We will see you at Central Community Church at four o&rsquo;clock.</p>';
  }

  var html = wrap(
    '<p style="margin:0 0 18px;font-size:13px;letter-spacing:0.3em;text-transform:uppercase;color:#888;">The honor of a reply</p>'
    + '<p style="margin:0 0 18px;font-size:18px;">' + (attending ? 'Thank you, ' + esc(firsts) + '. We have your reply and we cannot wait to see you.' : 'Thank you, ' + esc(firsts) + '. We are sorry you cannot join us, and grateful you let us know.') + '</p>'
    + '<table style="border-collapse:collapse;font-size:16px;">' + lines + '</table>'
    + whereLine
    + (r.dietary ? '<p style="margin:18px 0 0;">We have noted the dietary needs you shared and will pass them to the kitchen at Crestview.</p>' : '')
    + (r.songs.length ? '<p style="margin:18px 0 0;">Noted for the playlist: ' + esc(r.songs.join(' · ')) + '</p>' : '')
    + '<p style="margin:18px 0 0;">Should you wish to find it, our registry is on <a href="https://registry.theknot.com/laura-restum-william-bergkamp-march-2027-ks/24165205" style="color:#b89149;">The Knot</a>.</p>'
    + '<p style="margin:22px 0 0;color:#666;font-size:14px;">Plans change? Reply again at <a href="' + SITE + '/rsvp" style="color:#b89149;">' + SITE.replace('https://', '') + '/rsvp</a> from this same email address and we will keep your latest. Replies close on the first of February.</p>'
    + '<p style="margin:22px 0 0;">With all our love,<br>Laura &amp; William</p>'
    + '<p style="margin:18px 0 0;color:#888;font-size:13px;">Saturday, the twentieth of March, two thousand twenty seven &nbsp;·&nbsp; Wichita, Kansas</p>'
  );

  MailApp.sendEmail({
    to: r.email,
    replyTo: REPLY_TO,
    subject: 'Your reply is received · Laura & William · 20 March 2027',
    htmlBody: html,
    name: SENDER_NAME
  });
}

function wrap(inner) {
  return '<div style="background:#f5f5f5;padding:32px 16px;font-family:Georgia,\'Times New Roman\',serif;color:#111;line-height:1.6;">'
    + '<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e0e0e0;padding:36px 32px;">'
    + '<p style="margin:0 0 26px;text-align:center;font-size:20px;letter-spacing:0.24em;color:#111;">LBR &middot; WJB</p>'
    + inner
    + '</div></div>';
}

function firstNames(guests) {
  var names = guests.map(function (g) { return g.name.split(/\s+/)[0]; }).filter(Boolean);
  if (!names.length) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return names[0] + ' & ' + names[1];
  return names.slice(0, -1).join(', ') + ' & ' + names[names.length - 1];
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- One-time setup and a test ---------- */

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var guests = ss.getSheetByName(SHEET_GUESTS) || ss.insertSheet(SHEET_GUESTS);
  if (guests.getLastRow() === 0) {
    guests.appendRow(GUEST_HEADERS);
    styleHeader(guests, GUEST_HEADERS.length);
    guests.setColumnWidth(1, 150);
    guests.setColumnWidth(4, 200);
    guests.setColumnWidth(5, 170);
    guests.setColumnWidth(11, 200);
    guests.setColumnWidth(12, 220);
    guests.setColumnWidth(13, 260);
    guests.getRange('A2:A').setNumberFormat('mmm d, yyyy h:mm am/pm');
  }

  var replies = ss.getSheetByName(SHEET_REPLIES) || ss.insertSheet(SHEET_REPLIES);
  if (replies.getLastRow() === 0) {
    replies.appendRow(REPLY_HEADERS);
    styleHeader(replies, REPLY_HEADERS.length);
    replies.setColumnWidth(1, 150);
    replies.setColumnWidth(4, 260);
    replies.setColumnWidth(9, 240);
    replies.setColumnWidth(10, 220);
    replies.setColumnWidth(11, 260);
    replies.getRange('A2:A').setNumberFormat('mmm d, yyyy h:mm am/pm');
  }

  var summary = ss.getSheetByName(SHEET_SUMMARY) || ss.insertSheet(SHEET_SUMMARY);
  if (summary.getLastRow() === 0) {
    var rows = [
      ['Becoming Bergkamp · RSVP Summary', ''],
      ['Counts only the current reply from each household.', ''],
      ['', ''],
      ['Households replied', '=COUNTIF(Replies!L:L,"Yes")'],
      ['Guests replied', '=COUNTIF(Guests!N:N,"Yes")'],
      ['Attending the ceremony', '=COUNTIFS(Guests!F:F,"Yes",Guests!N:N,"Yes")'],
      ['Attending the reception', '=COUNTIFS(Guests!G:G,"Yes",Guests!N:N,"Yes")'],
      ['Reception guests 8 or under', '=COUNTIFS(Guests!G:G,"Yes",Guests!H:H,"Yes",Guests!N:N,"Yes")'],
      ['Catering plates (8 and under at half)', '=SUMIFS(Guests!I:I,Guests!N:N,"Yes")'],
      ['Guests with an allergy', '=COUNTIFS(Guests!J:J,"Allergy",Guests!G:G,"Yes",Guests!N:N,"Yes")'],
      ['Guests with an intolerance', '=COUNTIFS(Guests!J:J,"Intolerance",Guests!G:G,"Yes",Guests!N:N,"Yes")'],
      ['Regrets', '=COUNTIFS(Guests!E:E,"Regretfully unable",Guests!N:N,"Yes")'],
      ['', ''],
      ['Songs suggested', '=COUNTIFS(Guests!L:L,"<>",Guests!N:N,"Yes")'],
      ['Last reply received', '=IF(COUNTA(Replies!A:A)>1,MAX(Replies!A:A),"")']
    ];
    summary.getRange(1, 1, rows.length, 2).setValues(rows);
    summary.getRange('A1').setFontSize(14).setFontWeight('bold');
    summary.getRange('A2').setFontStyle('italic').setFontColor('#666666');
    summary.getRange('B4:B14').setHorizontalAlignment('right').setFontWeight('bold');
    summary.getRange('B15').setNumberFormat('mmm d, yyyy h:mm am/pm').setHorizontalAlignment('right');
    summary.setColumnWidth(1, 300);
    summary.setColumnWidth(2, 140);
  }

  ss.setActiveSheet(summary);
  ss.moveActiveSheet(1);
}

function styleHeader(sheet, cols) {
  var h = sheet.getRange(1, 1, 1, cols);
  h.setFontWeight('bold').setBackground('#111111').setFontColor('#ffffff');
  sheet.setFrozenRows(1);
}

// Clears every reply and rebuilds the three tabs from scratch. Run once after
// testing, before the invitations go out. It also removes the blank Sheet1.
function resetForLaunch() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  // A spreadsheet must always keep one sheet, so park a temporary one first.
  var temp = ss.insertSheet('_reset');
  [SHEET_GUESTS, SHEET_REPLIES, SHEET_SUMMARY].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh) ss.deleteSheet(sh);
  });
  SpreadsheetApp.flush();
  Utilities.sleep(1500);            // let the deletes settle before rebuilding
  setup();
  ss.deleteSheet(temp);
  var blank = ss.getSheetByName('Sheet1');
  if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);
}

// Drops a sample reply in and sends both emails, so you can check the plumbing
// without touching the website. Delete the sample rows afterwards.
function testReply() {
  var fake = {
    postData: {
      contents: JSON.stringify({
        secret: SECRET,
        id: 'R-TEST01',
        receivedAt: new Date().toISOString(),
        email: NOTIFY_TO[0],
        guests: [
          { name: 'Test Guest', attend: 'both', child: false },
          { name: 'Test Partner', attend: 'reception', child: false },
          { name: 'Test Little One', attend: 'both', child: true, diet: { kind: 'allergy', detail: 'tree nuts' } }
        ],
        songs: ['September, Earth Wind & Fire'],
        note: 'This is a test reply from the Apps Script editor.'
      })
    }
  };
  var out = doPost(fake);
  Logger.log(out.getContent());
}
