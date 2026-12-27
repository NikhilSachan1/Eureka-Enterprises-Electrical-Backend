/**
 * Styles and the interactive script of the account statement export (PDF and interactive file).
 * They sit on top of the ledger document styles, so header, summary boxes, table and signature
 * look the same as the invoice-wise export.
 */

/** Order the voucher-type chips are shown in; any other type comes last. */
export const LEDGER_STATEMENT_TYPE_ORDER = [
  'Purchase',
  'Sales',
  'TDS journal',
  'Payment',
  'Receipt',
  'GST release',
  'GST receipt',
  'Refund receipt',
  'Loss journal',
];

export const LEDGER_STATEMENT_DOCUMENT_CSS = `
  /* Entries by voucher type */
  .st-band { display: flex; gap: 10px; align-items: stretch; margin: 10px 0 0; padding: 8px 10px; border: 1px solid #cfd6df; border-radius: 5px; page-break-inside: avoid; }
  .st-chips { flex: 1; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .st-chip { display: flex; flex-direction: column; min-width: 92px; padding: 4px 8px; border: 1px solid #e2e6ec; border-left: 3px solid var(--c); border-radius: 4px; }
  .st-chip-label { font-size: 7.6px; font-weight: bold; color: var(--c); text-transform: uppercase; letter-spacing: 0.3px; }
  .st-chip b { font-size: 13px; color: #111; line-height: 1.2; }
  .st-chip small { font-size: 8px; color: #475569; font-weight: 600; }
  .st-bill { --c: #0d9488; }
  .st-tds { --c: #4f46e5; }
  .st-payment { --c: #16a34a; }
  .st-gst { --c: #d97706; }

  /* Entry cells */
  .st-title { font-weight: 700; color: #111; }
  .st-po { display: inline-block; margin-top: 2px; padding: 0 5px; border-radius: 6px; background: #eef2f6; color: #334155; font-size: 7.4px; font-weight: 600; font-style: normal; }
  .st-break { margin-top: 3px; }
  .st-break div { display: flex; justify-content: space-between; gap: 6px; padding: 1px 0; color: #475569; }
  .st-break dt b { display: inline-block; width: 9px; color: #6b7280; }
  .st-break dd { white-space: nowrap; }
  .st-break .tot { border-top: 1px dashed #cbd5e1; font-weight: 700; color: #111; }
  .st-alloc { list-style: none; margin-top: 3px; }
  .st-alloc li { display: flex; justify-content: space-between; gap: 6px; padding: 1px 0; }
  .st-alloc li + li { border-top: 1px dashed #d1d5db; }
  .st-alloc .a { white-space: nowrap; font-weight: 600; color: #334155; }
  .st-ws + .st-ws { margin-top: 3px; padding-top: 3px; border-top: 1px dashed #d1d5db; }
  .st-badge { display: inline-block; padding: 2px 6px; border-radius: 10px; font-size: 7.4px; font-weight: 700; color: var(--c); background: #f8fafc; border: 1px solid var(--c); white-space: nowrap; }
  .st-bal { font-weight: 700; color: #111; }
  .st-side { font-size: 7.4px; }
  .st-side-dr { color: #b91c1c; }
  .st-side-cr { color: #15803d; }
  tr.st-edge td { background: #f1f5f9; font-weight: 700; color: #1f3a5f; padding: 6px 5px; }
  tr.st-edge .muted { font-weight: normal; margin-left: 4px; }
  .st-narrow { color: #b45309; }
`;

/**
 * Filters the entries by financial year, quarter, date (the period window), voucher type and a
 * search over voucher no., party, PO and bills. The period window moves the opening and closing
 * (balance before its first entry / after its last); voucher type and search only narrow the
 * entries listed. Debit / credit totals and the type chips follow the entries shown. Each entry's
 * running balance is the account's and never changes. Nothing is ever fetched.
 */
export const LEDGER_STATEMENT_INTERACTIVE_SCRIPT = `
(function () {
  var rows = Array.prototype.slice.call(document.querySelectorAll('tr[data-row]'));
  var page = document.querySelector('.page');
  var isVendor = page.getAttribute('data-side') === 'vendor';
  var fileOpening = parseFloat(page.getAttribute('data-opening')) || 0;
  var fileFrom = page.getAttribute('data-from') || '';
  var fileTo = page.getAttribute('data-to') || '';
  var nf = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var QUARTERS = { Q1: ['04-01', '06-30', 0], Q2: ['07-01', '09-30', 0], Q3: ['10-01', '12-31', 0], Q4: ['01-01', '03-31', 1] };

  function amt(v) { return nf.format(v); }
  function money(v) { return '\\u20B9' + nf.format(v); }
  function round(v) { return Math.round(v * 100) / 100; }
  function each(selector, fn) {
    var list = document.querySelectorAll(selector);
    for (var i = 0; i < list.length; i++) fn(list[i]);
  }
  function setText(key, text) { each('[data-k="' + key + '"]', function (e) { e.textContent = text; }); }
  function setHtml(key, html) { each('[data-k="' + key + '"]', function (e) { e.innerHTML = html; }); }
  function getText(key) { var e = document.querySelector('[data-k="' + key + '"]'); return e ? e.textContent : ''; }
  function attr(r, k) { return r.getAttribute('data-' + k) || ''; }
  function num(r, k) { return parseFloat(attr(r, k)) || 0; }
  function distinct(k) {
    var seen = {};
    rows.forEach(function (r) { var v = attr(r, k); if (v) seen[v] = true; });
    return Object.keys(seen).sort();
  }
  function fmt(d) {
    return new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  function later(a, b) { return !a ? b : !b ? a : (a > b ? a : b); }
  function earlier(a, b) { return !a ? b : !b ? a : (a < b ? a : b); }
  // Positive = still owed: Cr on a vendor (creditor), Dr on a contractor (debtor).
  function side(b) { return Math.abs(b) < 0.005 ? '' : ((b > 0) === isVendor ? 'Cr' : 'Dr'); }
  function balText(b) { var s = side(b); return money(Math.abs(b)) + (s ? ' ' + s : ''); }
  function balHtml(b) {
    var s = side(b);
    return amt(Math.abs(b)) + (s ? ' <b class="st-side st-side-' + s.toLowerCase() + '">' + s + '</b>' : '');
  }

  var fy = document.getElementById('f-fy');
  var qtr = document.getElementById('f-qtr');
  var type = document.getElementById('f-type');
  var text = document.getElementById('f-text');
  var from = document.getElementById('f-from');
  var to = document.getElementById('f-to');
  var empty = document.getElementById('ix-empty');
  var initial = { period: getText('s-period'), closeHint: getText('s-close-hint'), openHint: getText('s-open-hint') };

  function fill(select, values, label) {
    values.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v;
      o.textContent = label ? label(v) : v;
      select.appendChild(o);
    });
  }
  var years = distinct('fy');
  fill(fy, years, function (v) { return 'FY ' + v; });
  fill(qtr, ['Q1', 'Q2', 'Q3', 'Q4']);
  fill(type, distinct('type'));
  var dates = distinct('date');
  if (dates.length) {
    from.min = to.min = dates[0];
    from.max = to.max = dates[dates.length - 1];
  } else {
    from.disabled = to.disabled = true;
  }

  // A quarter is a quarter of one financial year, so it needs one picked (or only one in the file).
  function chosenYear() { return fy.value || (years.length === 1 ? years[0] : ''); }

  function periodWindow() {
    var start = fileFrom, end = fileTo;
    var year = chosenYear();
    if (fy.value) {
      var y = parseInt(fy.value.slice(0, 4), 10);
      start = later(start, y + '-04-01');
      end = earlier(end, (y + 1) + '-03-31');
    }
    if (qtr.value && year) {
      var q = QUARTERS[qtr.value], qy = parseInt(year.slice(0, 4), 10) + q[2];
      start = later(start, qy + '-' + q[0]);
      end = earlier(end, qy + '-' + q[1]);
    }
    return { start: later(start, from.value), end: earlier(end, to.value) };
  }

  function apply() {
    qtr.disabled = !chosenYear();
    if (qtr.disabled) qtr.value = '';
    var w = periodWindow();
    var needle = text.value.trim().toLowerCase();
    var narrowing = !!type.value || !!needle;
    var inWindow = [], before = null;
    var dr = 0, cr = 0, shown = 0, chips = {};

    rows.forEach(function (r) {
      var d = attr(r, 'date');
      var inPeriod = (!w.start || d >= w.start) && (!w.end || d <= w.end);
      if (!inPeriod && w.start && d < w.start) before = r;
      if (inPeriod) inWindow.push(r);
      var on = inPeriod &&
        (!type.value || attr(r, 'type') === type.value) &&
        (!needle || attr(r, 'text').indexOf(needle) >= 0);
      r.style.display = on ? '' : 'none';
      if (!on) return;
      shown++;
      var sno = r.querySelector('.sno');
      if (sno) sno.textContent = shown;
      dr += num(r, 'dr');
      cr += num(r, 'cr');
      var key = attr(r, 'tkey');
      var c = chips[key] || (chips[key] = { count: 0, total: 0 });
      c.count++;
      c.total += num(r, 'dr') + num(r, 'cr');
    });

    // Opening = balance before the window's first entry; closing = after its last.
    var opening, closing;
    if (inWindow.length) {
      opening = num(inWindow[0], 'prev');
      closing = num(inWindow[inWindow.length - 1], 'bal');
    } else {
      opening = closing = before ? num(before, 'bal') : fileOpening;
    }
    dr = round(dr);
    cr = round(cr);

    var periodChanged = w.start !== fileFrom || w.end !== fileTo;
    var openHint = w.start ? 'as on ' + fmt(w.start) : initial.openHint;
    var closeHint = w.end && periodChanged ? 'as on ' + fmt(w.end) : initial.closeHint;
    setText('s-period', periodChanged
      ? (w.start ? fmt(w.start) : 'From the beginning') + ' \\u2013 ' + (w.end ? fmt(w.end) : initial.period.split(' \\u2013 ').pop())
      : initial.period);
    setText('s-open', balText(opening));
    setText('s-open-hint', openHint);
    setText('s-dr', money(dr));
    setText('s-cr', money(cr));
    setText('s-close', balText(closing));
    setText('s-close-hint', closeHint);
    each('[data-k="s-narrow"]', function (e) { e.style.display = narrowing ? '' : 'none'; });

    setHtml('open-bal', balHtml(opening));
    setText('open-date', openHint);
    setHtml('close-bal', balHtml(closing));
    setText('close-date', closeHint);
    setText('t-label', 'Total \\u00B7 ' + shown + (shown === 1 ? ' entry' : ' entries'));
    setText('t-dr', amt(dr));
    setText('t-cr', amt(cr));

    setText('band-total', shown);
    each('[data-chip]', function (e) {
      var key = e.getAttribute('data-chip');
      var c = chips[key] || { count: 0, total: 0 };
      e.style.display = c.count ? '' : 'none';
      setText('type-count-' + key, c.count);
      setText('type-amt-' + key, money(round(c.total)));
    });

    if (empty) empty.style.display = shown ? 'none' : '';
    setText('ix-shown', 'Showing ' + shown + ' of ' + rows.length + ' entries');
  }

  [fy, qtr, type, from, to].forEach(function (e) { e.addEventListener('change', apply); });
  text.addEventListener('input', apply);
  document.getElementById('f-reset').addEventListener('click', function () {
    fy.value = qtr.value = type.value = text.value = from.value = to.value = '';
    apply();
  });
  document.getElementById('f-print').addEventListener('click', function () { window.print(); });
  apply();
})();
`;
