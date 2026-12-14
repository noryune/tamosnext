'use strict';
/* ============================================================
   U1 — SESSION SHELL CHROME ORACLE (test-only) — tools/session-shell-chrome.js
   ------------------------------------------------------------
   The exact markup the AUTHENTICATED SESSION shell (js/ui/session-workspace-view.js,
   sessionShellHTML) must render around the workspace card, written out here from the
   U1 specification — not computed by the production code — so a harness can:

     parseSessionShell(html)  -> { role, active, disabled, content } when html is exactly
                                 one SESSION shell (a CEO or Employee navigation, one
                                 active route, all items enabled or all disabled) wrapping
                                 `content`; otherwise null.

   The runtime harnesses strip the chrome with it and keep every content assertion they
   had (no LOCAL navigation, no "Acting as", no other domain, no local data tool) on the
   card alone. Any other sidebar, item, label, attribute or order fails the parse.

   Used only by tools/verify-*-runtime.js. Never in module-order.js or the package.
   ============================================================ */

const fs = require('fs');
const path = require('path');

const constants = fs.readFileSync(path.join(__dirname, '..', 'js', 'core', 'constants.js'), 'utf8');
const pick = (name) => { const m = new RegExp('const ' + name + " = '([^']*)';").exec(constants); if(!m) throw new Error('constants.js: ' + name + ' not found'); return m[1]; };
const APP_NAME = pick('APP_NAME');
const APP_VERSION = pick('APP_VERSION');
const BRAND_MONOGRAM = pick('BRAND_MONOGRAM');

const APP_TAGLINE = pick('APP_TAGLINE');

// The navigation, per role, in order: [group label, [[route, button id, icon, label, more], ...]]. The
// Employee's Finance group is labelled "My work" (U1 correction 2). UI-INT-1 (Owner D-UI-1, 2026-11-13): the
// v2.11.0 wording and order — CEO Finance: Overview, Payroll, Transactions, More > Overtime; System: Activity
// Log. Was (Phase 1): Overtime, Payroll, Finance; Audit.
// UX-1 (Owner GO 2026-11-17): Home (the Dashboard group, labelled "Home") comes first for both roles and is
// the landing page; Overtime is a primary Finance item after Payroll (no "More").
// I4 (Owner GO 2026-11-18, ADR-016): a last Finance item — CEO "Finance Requests" after Transactions, Employee
// "My reimbursements" after My overtime — with the Finance group's Execution icon (U+26A1 U+FE0E). Was: absent.
const REQUESTS_IC = '⚡︎';
// UX-OPS-1 (Owner GO 2026-12-02): the CEO's Payments item after Finance Requests, with the Finance group's Cash Flow icon. Was: absent.
const PAYMENTS_IC = '∼';
// UX-OPS-1 final sidebar icons (Owner GO 2026-12-02): every SESSION item now carries an embedded 20px line SVG
// (stroke currentColor, aria-hidden, not focusable) instead of a glyph, one per route, written out here from
// the Owner's mapping (Home House, Employees UsersRound, Overview ChartNoAxesCombined, Payroll Wallet,
// Overtime Clock, Transactions ArrowLeftRight, Finance Requests FileText, Payments CreditCard, Activity Log
// ListChecks). Was: the glyphs ◆ ☺ ▣ ৳ ⏱ ≡ REQUESTS_IC PAYMENTS_IC ☰ (the two constants above are history).
const SVG = (paths) => '<svg class="nav-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + paths + '</svg>';
const IC = Object.freeze({
  home: SVG('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9"/><path d="M10 21v-6h4v6"/>'),
  main: SVG('<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4.13a4 4 0 0 1 0 7.75"/><path d="M22 21a7 7 0 0 0-4-6.32"/>'),
  finance: SVG('<path d="M6 20v-5"/><path d="M12 20v-8"/><path d="M18 20V9"/><path d="m4 9 5-4 4 3 7-5"/>'),
  payroll: SVG('<path d="M17 6V4a1 1 0 0 0-1.3-.95L4.5 6"/><rect x="3" y="6" width="18" height="14" rx="2"/><path d="M21 11h-4a2 2 0 0 0 0 4h4"/>'),
  overtime: SVG('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  transactions: SVG('<path d="M4 8h16"/><path d="m16 4 4 4-4 4"/><path d="M20 16H4"/><path d="m8 12-4 4 4 4"/>'),
  requests: SVG('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 9h1"/><path d="M9 13h6"/><path d="M9 17h6"/>'),
  payments: SVG('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/>'),
  audit: SVG('<path d="m3 6 2 2 3-3"/><path d="m3 13 2 2 3-3"/><path d="M12 6h9"/><path d="M12 13h9"/><path d="M12 20h9"/><path d="M4 20h4"/>')
});
const NAV = Object.freeze({
  ceo: [['Home', [['home', 'swSectionHome', IC.home, 'Home', false]]],
    ['People', [['main', 'swSectionMain', IC.main, 'Employees', false]]],
    ['Finance', [['finance', 'swSectionFinance', IC.finance, 'Overview', false], ['payroll', 'swSectionPayroll', IC.payroll, 'Payroll', false],
      ['overtime', 'swSectionOvertime', IC.overtime, 'Overtime', false], ['transactions', 'swSectionTransactions', IC.transactions, 'Transactions', false],
      ['requests', 'swSectionRequests', IC.requests, 'Finance Requests', false], ['payments', 'swSectionPayments', IC.payments, 'Payments', false]]],
    ['System', [['audit', 'swSectionAudit', IC.audit, 'Activity Log', false]]]],
  employee: [['Home', [['home', 'swSectionHome', IC.home, 'Home', false]]],
    ['People', [['main', 'swSectionMain', IC.main, 'My profile', false]]],
    ['My work', [['payroll', 'swSectionPayroll', IC.payroll, 'My payroll', false], ['overtime', 'swSectionOvertime', IC.overtime, 'My overtime', false],
      ['requests', 'swSectionRequests', IC.requests, 'My reimbursements', false]]]]
});
const ROUTES = Object.freeze({ ceo: ['home', 'main', 'finance', 'payroll', 'overtime', 'transactions', 'requests', 'payments', 'audit'], employee: ['home', 'main', 'payroll', 'overtime', 'requests'] });
const GROUP_IDS = Object.freeze({ 'Home': 'dashboard', 'People': 'people', 'Finance': 'finance', 'My work': 'finance', 'System': 'system' });

// The chrome in its first-paint state: rail expanded, every group expanded, "More" open; then the breadcrumb (Group / Page) opening <main>.
function chromeOf(role, active, disabled){
  const item = ([route, id, ic, text]) => '<button class="nav-item' + (route === active ? ' active' : '') + '" type="button" id="' + id + '"'
    + (route === active ? ' aria-current="page"' : '') + (disabled ? ' disabled' : '') + ' title="' + text + '"><span class="ic" aria-hidden="true">' + ic + '</span><span class="nav-label">' + text + '</span></button>';
  let crumb = '';
  const nav = NAV[role].map(([label, items]) => {
    const own = items.find((i) => i[0] === active);
    if(own) crumb = label === own[3]   // UX-1: one crumb when the group and the page share a name (Home)
      ? '<nav class="breadcrumb" aria-label="Breadcrumb"><ol class="crumb-list"><li class="crumb"><span class="crumb-text" aria-current="page">' + own[3] + '</span></li></ol></nav>'
      : '<nav class="breadcrumb" aria-label="Breadcrumb"><ol class="crumb-list"><li class="crumb"><span class="crumb-text">' + label + '</span></li>'
      + '<span class="crumb-sep" aria-hidden="true">/</span><li class="crumb"><span class="crumb-text" aria-current="page">' + own[3] + '</span></li></ol></nav>';
    const more = items.filter((i) => i[4]);
    const open = more.length > 0;   // "More" starts open in SESSION (UI-INT-1)
    const moreHTML = more.length ? '<button class="nav-item nav-more-head" type="button" id="swNavMore" aria-expanded="' + open + '" title="More"' + (disabled ? ' disabled' : '') + '>'
      + '<span class="ic" aria-hidden="true">⋯</span><span class="nav-label">More</span><span class="chev" aria-hidden="true">' + (open ? '▾' : '▸') + '</span></button>'
      + (open ? '<div class="nav-more-items">' + more.map(item).join('') + '</div>' : '') : '';
    return '<div class="nav-group"><button class="nav-group-head" type="button" id="swNavGroup-' + GROUP_IDS[label] + '" data-sw-group="' + GROUP_IDS[label] + '" aria-expanded="true">'
      + '<span>' + label + '</span><span class="chev" aria-hidden="true">▾</span></button><div class="nav-group-items">'
      + items.filter((i) => !i[4]).map(item).join('') + moreHTML + '</div></div>';
  }).join('');
  return '<a class="skip-link" href="#main" id="skipLink">Skip to main content</a>'
    + '<button class="nav-hamburger" id="navHamburger" type="button" aria-label="Open navigation" aria-controls="sidebar" aria-expanded="false"><span aria-hidden="true">☰</span></button>'
    + '<div class="sidebar-backdrop" id="sidebarBackdrop" hidden></div>'
    + '<div class="sidebar" id="sidebar"><div class="brand"><div class="brand-lockup">'
    + '<img class="brand-monogram" src="' + BRAND_MONOGRAM + '" alt="" aria-hidden="true" width="34" height="34" draggable="false">'
    + '<div class="mark">TAM&nbsp;<span class="os">OS</span></div></div>'
    + '<button class="sidebar-collapse-btn" id="sidebarCollapseBtn" type="button" aria-label="Collapse sidebar" aria-expanded="true" title="Collapse sidebar"><span aria-hidden="true">«</span></button></div>'
    + '<nav class="nav" aria-label="Primary navigation">' + nav + '</nav>'
    + '<div class="sidebar-foot">' + APP_NAME + ' v' + APP_VERSION + '<br>' + APP_TAGLINE + '<br>Data stored on the TAM OS server.</div></div>'
    + '<main class="main" id="main" tabindex="-1">' + crumb;
}

// Owner GO 2026-12-01 (final usability 4.3): the profile menu at the foot of the sidebar, right after
// .sidebar-foot — the signed-in account, Account security (WP-1), the Light / Dark theme and Sign out.
// Written out from the 4.3 specification. Its parts must agree: one name everywhere, the open state on
// the button, the chevron and the menu's `hidden`, exactly one theme pressed, the role tag (when shown)
// equal to the shell's role and never equal to the name.
const PROFILE_RE = new RegExp('^<div class="sidebar-profile" id="swProfile">'
  + '<button class="nav-item sidebar-profile-btn" type="button" id="swProfileBtn" aria-controls="swProfileMenu" aria-expanded="(true|false)" title="Account: ([^"<>]*)">'
  + '<span class="ic sidebar-avatar" aria-hidden="true">([^<]*)</span>'
  + '<span class="nav-label sidebar-profile-name">([^<]*)(?:<span class="sidebar-profile-role">(CEO|Employee)</span>)?</span>'
  + '<span class="chev" aria-hidden="true">(▾|▴)</span></button>'
  + '<div class="sidebar-profile-menu" id="swProfileMenu" role="group" aria-label="Account"( hidden)?>'
  + '<p class="sidebar-profile-who">Signed in as <strong>([^<]*)</strong>\\.</p>'
  + '(<button class="btn" id="authAccountBtn" type="button" aria-controls="authAcctPanel" aria-expanded="(?:true|false)"(?: disabled)?>Account security</button>)'
  + '<div class="sidebar-theme" role="group" aria-label="Theme"><span class="sidebar-theme-label" aria-hidden="true">Theme</span>'
  + '<button class="btn" type="button" id="swThemeLight" data-sw-theme="light" aria-pressed="(true|false)">Light</button>'
  + '<button class="btn" type="button" id="swThemeDark" data-sw-theme="dark" aria-pressed="(true|false)">Dark</button></div>'
  + '(<button class="btn" id="authSignOutBtn" type="button"(?: disabled)?(?: aria-busy="true")?>(?:Sign out|Signing out…)</button>)'
  + '</div></div>');
const FOOT_END = 'Data stored on the TAM OS server.</div>';

function parseProfile(html){
  const at = html.indexOf(FOOT_END);
  if(at < 0 || html.indexOf(FOOT_END, at + 1) !== -1) return null;
  const from = at + FOOT_END.length;
  const m = PROFILE_RE.exec(html.slice(from));
  if(!m) return null;
  const [all, expanded, title, initial, name, roleTag, chev, hidden, who, account, light, dark, signOut] = m;
  const open = expanded === 'true';
  const ok = title === name && who === name && initial === (name ? name.trim().charAt(0).toUpperCase() : '?')
    && (chev === '▾') === open && !hidden === open && (light === 'true') !== (dark === 'true') && roleTag !== name;
  if(!ok) return null;
  return { html: all, from: from, open: open, name: name, roleTag: roleTag || null, theme: dark === 'true' ? 'dark' : 'light', account: account, signOut: signOut };
}

function parseSessionShell(html){
  html = String(html);
  if(html.slice(-7) !== '</main>') return null;
  const profile = parseProfile(html);
  if(!profile) return null;
  const bare = html.slice(0, profile.from) + html.slice(profile.from + profile.html.length);
  for(const role of Object.keys(ROUTES)){
    if(profile.roleTag && profile.roleTag !== (role === 'ceo' ? 'CEO' : 'Employee')) continue;
    for(const active of ROUTES[role]){
      for(const disabled of [false, true]){
        const chrome = chromeOf(role, active, disabled);
        if(bare.indexOf(chrome) === 0) return { role: role, active: active, disabled: disabled, content: bare.slice(chrome.length, -7), profile: profile };
      }
    }
  }
  return null;
}

// The html with the SESSION shell chrome removed (unchanged when there is no exact shell).
function stripSessionShell(html){
  const s = parseSessionShell(html);
  return s ? s.content : String(html);
}

module.exports = { parseSessionShell, stripSessionShell, chromeOf, NAV, ROUTES };
