(() => {
  'use strict';
  const config = window.LINK_CONFIG || {};
  const $ = id => document.getElementById(id);
  const embedded = document.getElementById('static-link');
  const staticLink = embedded ? JSON.parse(embedded.textContent) : null;
  const code = staticLink ? `${staticLink.business}/${staticLink.code}` : null;
  const validCode = Boolean(staticLink);
  const ga = /^G-[A-Z0-9]+$/.test(config.gaMeasurementId || '');
  let consent = null;
  let started = false;
  try { consent = localStorage.getItem('analytics-consent'); } catch { /* Storage may be disabled. */ }
  function track(name) {
    if (consent === 'yes' && started) {
      window.gtag('event', name, { link_code: validCode ? code : 'home', transport_type: 'beacon' });
    }
  }
  function startAnalytics() {
    if (!ga || consent !== 'yes' || started) return;
    started = true;
    window[`ga-disable-${config.gaMeasurementId}`] = false;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    // Keep arbitrary query parameters, referrers and destination URLs out of GA.
    window.gtag('config', config.gaMeasurementId, {
      send_page_view: false, page_location: `${location.origin}${location.pathname}`,
      page_referrer: '', page_title: 'open.et link', allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${config.gaMeasurementId}`;
    document.head.append(script);
    track('page_view');
  }
  function choose(value) {
    consent = value;
    try { localStorage.setItem('analytics-consent', value); } catch { /* Session choice still works. */ }
    window[`ga-disable-${config.gaMeasurementId}`] = value !== 'yes';
    $('consent').hidden = true;
    startAnalytics();
  }
  if (ga) {
    $('privacy').hidden = false;
    $('consent').hidden = consent === 'yes' || consent === 'no';
    $('accept').onclick = () => choose('yes');
    $('decline').onclick = () => choose('no');
    $('privacy').onclick = () => { $('consent').hidden = false; };
    startAnalytics();
  }
  function httpUrl(value) {
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
    } catch { return null; }
  }
  $('sponsor-title').textContent = config.sponsorLabel || 'A space for discovery';
  $('sponsor-text').textContent = config.sponsorText || '';
  const sponsor = httpUrl(config.sponsorUrl);
  if (sponsor) {
    $('sponsor-link').href = sponsor.href;
    $('sponsor-link').hidden = false;
    $('sponsor-link').onclick = () => track('sponsor_click');
  }
  if (code === null) return;
  async function load() {
    $('link-title').textContent = 'Finding your destination…';
    $('description').textContent = '';
    try {
      if (!validCode) throw new Error('This short link is invalid.');
      const link = staticLink;
      const destination = httpUrl(link.url);
      if (!destination) throw new Error('This destination is invalid.');
      $('link-title').textContent = link.title || 'Your next stop is ready.';
      $('description').textContent = link.description || 'Check the destination below, then continue whenever you’re ready.';
      $('destination').textContent = destination.href;
      $('continue').href = destination.href;
      $('continue').hidden = false;
      $('continue').onclick = () => track('continue_click');
      track('link_ready');
    } catch (error) {
      $('link-title').textContent = 'We couldn’t open this link.';
      $('status').textContent = error.name === 'TimeoutError' || error.name === 'TypeError'
        ? 'Connection unavailable. Please refresh to try again.' : error.message;
    }
  }
  load();
})();
