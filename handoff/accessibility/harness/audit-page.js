window.__aud = async (sel) => {
  const out = []; const vis = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0;
  const tops = [...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]')].filter(vis);
  const root = sel ? document.querySelector(sel) : (tops.at(-1) || document.body);
  if (!root) return ['no root'];
  const norm = s => String(s).replace(/[0-9a-f]{8}-[0-9a-f-]{20,}/g, '#').replace(/_r_[0-9a-z]+_/g, '@').replace(/\s+/g, ' ');
  const who = e => norm((e.dataset?.testid ? '[' + e.dataset.testid + ']' : (() => { const p = e.closest('[data-testid]'); return '<' + e.tagName.toLowerCase() + (e.getAttribute('role') ? ' ' + e.getAttribute('role') : '') + ' .' + String(e.className?.baseVal ?? e.className).split(' ').slice(0, 2).join('.') + '> in [' + (p?.dataset.testid || '?') + ']'; })()));
  const SEL = 'button,input:not([type=hidden]),select,textarea,a[href],[role=button],[role=checkbox],[role=switch],[role=tab],[role=treeitem],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=slider],[role=combobox],[role=textbox],[role=spinbutton],[role=radio],[role=link],[tabindex]';
  const hidden = e => e.closest('[aria-hidden=true],[inert]');
  for (const e of root.querySelectorAll(SEL)) {
    if (!vis(e) || hidden(e)) continue; const r = e.getBoundingClientRect(); if (r.width <= 1) continue;
    const role = e.getAttribute('role'); const ti = e.getAttribute('tabindex');
    if (e.matches('[tabindex="-1"]') && !role && !/BUTTON|INPUT|SELECT|TEXTAREA/.test(e.tagName)) continue;
    const name = window.__name(e).trim();
    if (!name) { out.push('NONAME ' + who(e)); continue; }
    if (/INPUT|TEXTAREA/.test(e.tagName) && e.placeholder && name === e.placeholder && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby') && !e.labels?.length) out.push('PLACEHOLDER-NAME ' + who(e) + ' "' + name + '"');
    if (!role && ti !== null && +ti >= 0 && !/BUTTON|INPUT|SELECT|TEXTAREA|A/.test(e.tagName)) out.push('NOROLE ' + who(e) + ' "' + name.slice(0, 40) + '"');
    if (e.tagName === 'BUTTON' && e.innerText?.trim()) { const d = (e.getAttribute('aria-describedby') || '').split(/\s+/).map(i => { const t = i && document.getElementById(i); return t ? t.getAttribute('aria-label') || t.textContent : ''; }).join(' ') + ' ' + (e.title || '') + ' ' + (e.getAttribute('aria-description') || ''); const f = t => norm(t).toLowerCase().replace(/[^a-z0-9]+/g, ''); if (e.getAttribute('role') !== 'combobox' && f(e.innerText).length > 2 && !f(name + d).includes(f(e.innerText))) out.push('HIDDEN-VALUE ' + who(e) + ' shows "' + norm(e.innerText).slice(0, 40) + '" named "' + name.slice(0, 40) + '"'); }
    if (!/[a-z]{2}/i.test(name) && !/^[A-Z]$/.test(name) && !e.closest('[role=grid]')) out.push('ODDNAME ' + who(e) + ' "' + name + '"');
    const vt = e.innerText?.trim(); if (vt && /[a-z]{3}/i.test(vt) && vt.length < 40 && !norm(name).toLowerCase().includes(norm(vt).toLowerCase()) && e.getAttribute('aria-label')) out.push('LABEL-MISMATCH ' + who(e) + ' shows "' + norm(vt) + '" named "' + name.slice(0, 50) + '"');
  }
  for (const row of root.querySelectorAll('[data-property-row-id]')) {
    if (!vis(row)) continue; const cap = row.querySelector('[id$="-caption"]')?.textContent?.replace(/\s*\(.*\)$/, '').trim(); if (!cap) continue;
    for (const c of row.querySelectorAll('button,input:not([type=hidden]),textarea,[role=checkbox],[role=combobox],[role=slider]')) {
      if (!vis(c) || hidden(c) || c.getBoundingClientRect().width <= 1) continue; const n = window.__name(c);
      if (!n.toLowerCase().includes(cap.toLowerCase())) out.push('ROWNAME ' + norm(row.dataset.propertyRowId).replace(/^.*[:#-]/, '…') + ' "' + cap + '" ' + who(c).slice(0, 70) + ' named "' + norm(n).slice(0, 60) + '" kind ' + row.dataset.kind);
    }
  }
  const home = e => e.closest('[role=dialog],[role=alertdialog],[role=menu],[data-testid^="document-workspace-"]') || document.body;
  for (const a of ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-activedescendant', 'aria-owns', 'aria-details', 'aria-errormessage', 'list']) for (const e of root.querySelectorAll('[' + a + ']')) {
    if (!vis(e)) continue; for (const id of e.getAttribute(a).split(/\s+/).filter(Boolean)) { const t = document.getElementById(id);
      if (!t) { if (a === 'aria-controls' && e.getAttribute('aria-expanded') !== 'true') continue; out.push('REF-NOTHING ' + a + ' ' + who(e) + ' -> ' + norm(id)); }
      else if (document.querySelectorAll('[id=' + JSON.stringify(id) + ']').length > 1) out.push('REF-DUPID ' + a + ' ' + who(e) + ' -> ' + norm(id)); else if (home(t) !== home(e) && home(e) !== document.body && !/activedesc|controls/.test(a)) out.push('REF-OUTSIDE ' + a + ' ' + who(e) + ' -> ' + norm(id)); }
  }
  for (const e of root.querySelectorAll('[data-slot=tooltip-trigger],[title]')) { if (!vis(e) || hidden(e)) continue; const f = e.matches('button,input,select,textarea,a[href],[tabindex]:not([tabindex="-1"])') || e.querySelector('button,input,select,textarea,a[href],[tabindex]:not([tabindex="-1"])') || e.closest('button,[role=treeitem],[role=option],[role=menuitem],a[href],[role=tab],label'); if (!f) out.push('HOVER-ONLY ' + who(e) + ' ' + (e.title ? 'title "' + e.title.slice(0, 50) + '"' : 'tooltip on "' + norm(e.textContent).slice(0, 40) + '"')); }
  try { const res = await axe.run(root, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }, rules: { 'color-contrast': { enabled: false }, region: { enabled: false }, 'page-has-heading-one': { enabled: false }, 'landmark-one-main': { enabled: false }, 'meta-viewport': { enabled: false } }, resultTypes: ['violations'] });
    for (const v of res.violations) for (const n of v.nodes) { const e = document.querySelector(n.target[0]); out.push('AXE ' + v.id + ' ' + (e ? who(e) : norm(n.target[0])) + ' :: ' + norm(n.any.concat(n.all, n.none)[0]?.message || '').slice(0, 110)); } } catch (x) { out.push('AXEERR ' + x.message); }
  return [...new Set(out)];
};
