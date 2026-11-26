(function () {
  'use strict';

  const container = document.getElementById('ish-office-map');
  const config = window.ISH_SITE_CONFIG;
  if (!container || !config || !window.L) return;

  const business = config.business;
  const point = [business.coordinates.latitude, business.coordinates.longitude];
  const approximate = business.coordinates.verified !== true;
  const map = window.L.map(container, { scrollWheelZoom: false }).setView(point, approximate ? 15 : 16);
  window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);
  window.L.marker(point).addTo(map).bindPopup(
    '<strong>' + business.name + (approximate ? ' (approximate area)' : '') + '</strong><br>' + business.address +
    '<br><a href="tel:' + business.phoneLink + '">' + business.phoneDisplay + '</a>' +
    '<br><a href="mailto:' + business.email + '">' + business.email + '</a>'
  );
  map.once('click', function () {
    map.scrollWheelZoom.enable();
  });
}());
