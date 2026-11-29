/*
 * KandyHomes web analytics tracker
 * Captures real-estate specific events in the browser and sends them to the
 * Analytics Collector (/track), which streams them into ClickHouse.
 *
 * Events captured:
 *   page_view           - every page load (page, referrer, device)
 *   property_view       - listing clicked or details page opened (type, city, price band)
 *   filter_click        - property-type filter used on the Properties page
 *   schedule_visit_click- "Schedule a visit" button clicked (booking intent)
 *   enquiry_form        - contact/enquiry form started and submitted (funnel)
 *   contact_click       - visitor tries to reach an agent (phone, email, map)
 *   scroll_depth        - how far down a page the visitor read (25/50/75/100 %)
 *
 * Privacy: no names, emails, phone numbers or IP addresses are collected.
 * Visitor/session IDs are random values stored only in the browser.
 */
(function () {
  'use strict';
  var ENDPOINT = '/track';

  function randomId() {
    return (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  function stored(storage, key) {
    try {
      var v = storage.getItem(key);
      if (!v) { v = randomId(); storage.setItem(key, v); }
      return v;
    } catch (e) { return randomId(); }
  }
  var visitorId = stored(window.localStorage, 'kh_visitor_id');
  var sessionId = stored(window.sessionStorage, 'kh_session_id');
  var page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

  function send(eventType, data) {
    var evt = Object.assign({
      event_type: eventType,
      session_id: sessionId,
      visitor_id: visitorId,
      page: page,
      referrer: document.referrer || '',
      client_time: new Date().toISOString(),
      screen_width: window.innerWidth
    }, data || {});
    var body = JSON.stringify(evt);
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }));
      } else {
        fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true });
      }
    } catch (e) { /* analytics must never break the website */ }
  }

  function priceNumber(text) {
    var n = parseInt(String(text || '').replace(/[^0-9]/g, ''), 10);
    return isNaN(n) ? null : n;
  }
  function priceBand(lkr) {
    if (lkr == null) return 'Unknown';
    if (lkr < 50000000) return 'Under 50M';
    if (lkr < 100000000) return '50M-100M';
    if (lkr < 150000000) return '100M-150M';
    return 'Over 150M';
  }
  function cityOf(address) {
    var parts = String(address || '').split(',');
    var last = (parts[parts.length - 1] || '').trim();
    return last.replace(/\s+\d+$/, '').replace(/\s+Fort$/, '') || 'Unknown';
  }
  function normaliseType(t) {
    t = String(t || '').toLowerCase();
    if (t.indexOf('villa') >= 0) return 'Villa';
    if (t.indexOf('penthouse') >= 0) return 'Penthouse';
    if (t.indexOf('condo') >= 0) return 'Condo';
    if (t.indexOf('apart') >= 0) return 'Apartment';
    return 'Other';
  }
  function cardInfo(card) {
    var cat = card.querySelector('.category');
    var price = card.querySelector('h6');
    var addr = card.querySelector('h4');
    var lkr = priceNumber(price && price.textContent);
    return {
      property_id: parseInt(card.getAttribute('data-property-id'), 10) || null,
      property_type: normaliseType(cat && cat.textContent),
      location: cityOf(addr && addr.textContent),
      price_lkr: lkr,
      price_band: priceBand(lkr)
    };
  }

  // 1. Page view
  send('page_view');

  // 2. Listing clicks -> property_view (and schedule_visit_click for the button)
  document.querySelectorAll('[data-property-id]').forEach(function (card) {
    if (card.id === 'property-main') return;
    card.addEventListener('click', function (e) {
      var link = e.target.closest('a');
      if (!link) return;
      var info = cardInfo(card);
      if (link.closest('.main-button')) {
        send('schedule_visit_click', Object.assign({ source: 'listing_card' }, info));
      } else {
        send('property_view', Object.assign({ source: 'listing_click' }, info));
      }
    });
  });

  // 3. Property details page: read ?id=, load the property from the Property Service
  var main = document.getElementById('property-main');
  if (main) {
    var id = new URLSearchParams(location.search).get('id') || main.getAttribute('data-property-id');
    var trackDetails = function (info) { send('property_view', Object.assign({ source: 'details_page' }, info)); };
    fetch('/api/properties/' + encodeURIComponent(id))
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (p) {
        main.querySelector('.category').textContent = p.property_type;
        main.querySelector('h4').textContent = p.location;
        var lkr = Math.round(Number(p.price));
        trackDetails({ property_id: p.property_id, property_type: normaliseType(p.property_type), location: cityOf(p.location), price_lkr: lkr, price_band: priceBand(lkr) });
      })
      .catch(function () {
        main.setAttribute('data-property-id', id);
        trackDetails({ property_id: parseInt(id, 10) || null, property_type: normaliseType(main.querySelector('.category').textContent), location: cityOf(main.querySelector('h4').textContent) });
      });
  }

  // 4. Property-type filter (Properties page)
  document.querySelectorAll('[data-filter]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      send('filter_click', { filter_value: btn.textContent.trim() });
    });
  });

  // 5. "Schedule a visit" buttons outside listing cards (header, tabs)
  document.querySelectorAll('a').forEach(function (a) {
    if (/schedule a visit/i.test(a.textContent) && !a.closest('[data-property-id]')) {
      a.addEventListener('click', function () {
        send('schedule_visit_click', { source: a.closest('header') ? 'header' : 'info_tab' });
      });
    }
  });

  // 6. Enquiry form funnel: start -> submit
  var form = document.getElementById('contact-form');
  if (form) {
    var started = false;
    form.addEventListener('focusin', function () {
      if (!started) { started = true; send('enquiry_form', { form_step: 'start' }); }
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      send('enquiry_form', { form_step: 'submit' });
      var btn = document.getElementById('form-submit');
      if (btn) { btn.textContent = 'Thank you! An agent will contact you.'; btn.disabled = true; }
    });
  }

  // 7. Contact intent: phone / email / map
  document.querySelectorAll('.item.phone, .item.email').forEach(function (el) {
    el.addEventListener('click', function () {
      send('contact_click', { contact_channel: el.classList.contains('phone') ? 'phone' : 'email' });
    });
  });
  var map = document.getElementById('map');
  if (map) {
    var mapTracked = false;
    map.addEventListener('pointerenter', function () {
      if (!mapTracked) { mapTracked = true; send('contact_click', { contact_channel: 'map' }); }
    });
  }

  // 8. Scroll depth (25/50/75/100 %), once per level per page
  var reached = {};
  window.addEventListener('scroll', function () {
    var h = document.documentElement;
    var pct = (h.scrollTop + window.innerHeight) / h.scrollHeight * 100;
    [25, 50, 75, 100].forEach(function (lvl) {
      if (pct >= lvl - 1 && !reached[lvl]) { reached[lvl] = true; send('scroll_depth', { scroll_depth: lvl }); }
    });
  }, { passive: true });
})();
