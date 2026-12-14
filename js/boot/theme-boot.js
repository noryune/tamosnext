/* ============================================================
   THEME BOOT (Distribution-1) — js/boot/theme-boot.js
   ------------------------------------------------------------
   The pre-paint appearance script, moved out of index.html so the page carries
   no inline executable script (strict CSP: script-src 'self'). It is NOT an
   application module and is NOT in tools/module-order.js: it loads synchronously
   at the top of <body>, before any content paints.

   Owner GO 2026-12-01 (final usability 4.1 / 4.2): this file is the ONE browser-
   storage boundary of the SESSION package. Besides the LOCAL development
   appearance read (tam_settings_v1) it owns the UI-preference key tam_ui_prefs_v1,
   which can hold only two enumerated, non-sensitive values:
     theme:   'light' | 'dark'
     sidebar: 'expanded' | 'collapsed'
   Nothing else is ever read from or written to it: every name and value is checked
   against ALLOWED on the way in and on the way out. No credential, token, record,
   employee or authorization data can reach storage through it. Application modules
   never touch storage; they use the frozen window.TamUiPrefs API below, whose get()
   answers from memory (no storage read after boot).
   No saved theme means light (Owner 4.2).
   ============================================================ */
(function(){
  var KEY = 'tam_ui_prefs_v1';
  var ALLOWED = { theme: { light: 1, dark: 1 }, sidebar: { expanded: 1, collapsed: 1 } };
  var own = function(o, k){ return Object.prototype.hasOwnProperty.call(o, k); };
  var valid = function(name, value){ return typeof name === 'string' && own(ALLOWED, name) && typeof value === 'string' && own(ALLOWED[name], value); };
  var clean = function(o){
    var out = {};
    if(o && typeof o === 'object') for(var n in ALLOWED){ if(own(ALLOWED, n) && own(o, n) && valid(n, o[n])) out[n] = o[n]; }
    return out;
  };
  var prefs = {};
  try{ prefs = clean(JSON.parse(localStorage.getItem(KEY) || 'null')); }catch(e){ prefs = {}; }
  var eff = 'light';
  if(prefs.theme) eff = prefs.theme;
  else {
    try{
      /* LOCAL development keeps its own Settings appearance (light / dark / system). */
      var raw = localStorage.getItem('tam_settings_v1');
      var pref = null;
      if(raw){ var s = JSON.parse(raw); if(s && s.appearance) pref = s.appearance; }
      var sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      eff = pref==='dark' ? 'dark' : pref==='system' ? (sysDark ? 'dark' : 'light') : 'light';
    }catch(e){ eff = 'light'; }
  }
  document.documentElement.dataset.theme = eff;
  window.TamUiPrefs = Object.freeze({
    /* The remembered value, or null when none was chosen. */
    get: function(name){ return (typeof name === 'string' && own(ALLOWED, name) && own(prefs, name)) ? prefs[name] : null; },
    /* Remembers one allowed value; the theme applies at once. False: refused or not stored. */
    set: function(name, value){
      if(!valid(name, value)) return false;
      prefs[name] = value;
      if(name === 'theme') document.documentElement.dataset.theme = value;
      try{ localStorage.setItem(KEY, JSON.stringify(clean(prefs))); return true; }catch(e){ return false; }
    }
  });
})();
