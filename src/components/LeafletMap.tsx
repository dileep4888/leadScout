import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed, MapPin } from 'lucide-react';
import type { BusinessLead } from '../types/domain';
import { useTheme } from '../context/ThemeContext';
import { escapeHtml, safeHttpUrl, safeImageUrl } from '../lib/url';

interface LeafletMapProps {
  leads: BusinessLead[];
  onSelectLead?: (lead: BusinessLead) => void;
  heightClass?: string;
  cityHint?: string;
  emptyHint?: string;
}

interface NormalizedMappableLead {
  lead: BusinessLead;
  lat: number;
  lng: number;
}

const CITY_CENTERS: Record<string, [number, number]> = {
  jaipur: [26.9124, 75.7873],
  udaipur: [24.5854, 73.7125],
  jodhpur: [26.2389, 73.0243],
  kota: [25.2138, 75.8648],
  ajmer: [26.4499, 74.6399],
  bikaner: [28.0229, 73.3119],
  delhi: [28.6139, 77.209],
  'new delhi': [28.6139, 77.209],
  noida: [28.5355, 77.391],
  gurugram: [28.4595, 77.0266],
  gurgaon: [28.4595, 77.0266],
  mumbai: [19.076, 72.8777],
  pune: [18.5204, 73.8567],
  bengaluru: [12.9716, 77.5946],
  bangalore: [12.9716, 77.5946],
  hyderabad: [17.385, 78.4867],
  chennai: [13.0827, 80.2707],
  kolkata: [22.5726, 88.3639],
  ahmedabad: [23.0225, 72.5714],
  indore: [22.7196, 75.8577],
  chandigarh: [30.7333, 76.7794],
  surat: [21.1702, 72.8311],
  lucknow: [26.8467, 80.9462],
};

function resolveCityCenter(cityHint?: string): [number, number] {
  if (!cityHint) return [26.9124, 75.7873];
  const lower = cityHint.trim().toLowerCase();
  for (const [key, coords] of Object.entries(CITY_CENTERS)) {
    if (lower.includes(key)) return coords;
  }
  return [26.9124, 75.7873];
}

function parseCoordinate(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value.trim());
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function isValidLatLng(lat: number | null, lng: number | null): lat is number {
  if (lat === null || lng === null) return false;
  if (lat === 0 && lng === 0) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

const PRIMARY_TILE_URL = '/api/map/tiles/{z}/{x}/{y}.png';
const FALLBACK_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';

export function LeafletMap({
  leads,
  onSelectLead,
  heightClass = 'h-[460px]',
  cityHint,
  emptyHint,
}: LeafletMapProps) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.FeatureGroup | null>(null);
  const boundsRef = useRef<L.LatLngBounds | null>(null);
  const fallbackUsedRef = useRef(false);
  const onSelectLeadRef = useRef(onSelectLead);
  onSelectLeadRef.current = onSelectLead;

  const [tileNotice, setTileNotice] = useState<string | null>(null);

  const mappable = useMemo<NormalizedMappableLead[]>(() => {
    const items: NormalizedMappableLead[] = [];
    for (const lead of leads) {
      const lat = parseCoordinate(lead.latitude);
      const lng = parseCoordinate(lead.longitude);
      if (isValidLatLng(lat, lng) && lng !== null) {
        items.push({ lead, lat, lng });
      }
    }
    return items;
  }, [leads]);

  const mappableById = useMemo(() => {
    const map = new Map<string, BusinessLead>();
    for (const item of mappable) {
      map.set(item.lead.id, item.lead);
    }
    return map;
  }, [mappable]);

  const mappableByIdRef = useRef(mappableById);
  mappableByIdRef.current = mappableById;

  const mappableSignature = useMemo(
    () =>
      mappable
        .map(
          ({ lead, lat, lng }) =>
            `${lead.id}:${lat.toFixed(6)}:${lng.toFixed(6)}:${lead.opportunityScore}:${lead.isDemo ? 1 : 0}:${lead.photoUrl || ''}:${lead.website || ''}:${lead.publicPhone || ''}`
        )
        .join('|'),
    [mappable]
  );

  const fitMapToPins = useCallback(() => {
    const map = mapRef.current;
    const bounds = boundsRef.current;
    if (!map) return;
    map.invalidateSize({ animate: false });
    if (bounds && bounds.isValid()) {
      const sw = bounds.getSouthWest();
      const ne = bounds.getNorthEast();
      if (Math.abs(sw.lat - ne.lat) < 0.0002 && Math.abs(sw.lng - ne.lng) < 0.0002) {
        map.setView(bounds.getCenter(), 14, { animate: false });
      } else {
        map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14, animate: false });
      }
    }
  }, []);

  // Initialize Leaflet map once on stable container
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const initialCenter = resolveCityCenter(cityHint);
    const map = L.map(container, {
      center: initialCenter,
      zoom: 12,
      scrollWheelZoom: false,
      zoomControl: true,
    });

    const markersLayer = L.featureGroup().addTo(map);

    map.on('popupopen', (ev) => {
      const popupEl = ev.popup.getElement();
      if (!popupEl) return;
      const btn = popupEl.querySelector<HTMLButtonElement>('[data-select-lead-id]');
      if (btn) {
        btn.onclick = (clickEv) => {
          clickEv.preventDefault();
          clickEv.stopPropagation();
          const leadId = btn.getAttribute('data-select-lead-id') || '';
          const found = mappableByIdRef.current.get(leadId);
          if (found && onSelectLeadRef.current) {
            onSelectLeadRef.current(found);
          }
        };
      }
    });

    mapRef.current = map;
    markersLayerRef.current = markersLayer;

    const rafId = requestAnimationFrame(() => {
      map.invalidateSize({ animate: false });
    });
    const t1 = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 120);
    const t2 = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 380);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (mapRef.current) {
          mapRef.current.invalidateSize({ animate: false });
        }
      });
      resizeObserver.observe(container);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      resizeObserver?.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
      boundsRef.current = null;
    };
  }, []);

  // Attach reliable same-origin cached street tile layer + ArcGIS fallback
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    fallbackUsedRef.current = false;
    setTileNotice(null);

    let tileErrors = 0;
    const primaryLayer = L.tileLayer(PRIMARY_TILE_URL, {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    });

    primaryLayer.on('tileerror', () => {
      tileErrors += 1;
      if (tileErrors >= 3 && !fallbackUsedRef.current && mapRef.current) {
        fallbackUsedRef.current = true;
        if (tileLayerRef.current) {
          mapRef.current.removeLayer(tileLayerRef.current);
        }
        const fallbackLayer = L.tileLayer(FALLBACK_TILE_URL, {
          attribution: '&copy; Esri &amp; OpenStreetMap contributors',
          maxZoom: 19,
        });
        fallbackLayer.on('tileerror', () => {
          setTileNotice('Map tiles are slow or restricted by network policy. Pins remain interactive.');
        });
        fallbackLayer.addTo(mapRef.current);
        tileLayerRef.current = fallbackLayer;
      }
    });

    primaryLayer.addTo(map);
    tileLayerRef.current = primaryLayer;
    map.invalidateSize({ animate: false });
  }, [theme]);

  // Plot pins and fit bounds whenever mappable leads or city hint change
  useEffect(() => {
    const map = mapRef.current;
    const markersLayer = markersLayerRef.current;
    if (!map || !markersLayer) return;

    markersLayer.clearLayers();
    boundsRef.current = null;

    if (mappable.length === 0) {
      map.invalidateSize({ animate: false });
      map.setView(resolveCityCenter(cityHint), 12, { animate: false });
      return;
    }

    const bounds = L.latLngBounds([]);
    const hasSelectCallback = Boolean(onSelectLeadRef.current);

    for (const { lead, lat, lng } of mappable) {
      const latlng: [number, number] = [lat, lng];
      bounds.extend(latlng);

      const marker = L.circleMarker(latlng, {
        radius: 8,
        fillColor: lead.isDemo ? '#7C3AED' : '#2563EB',
        color: '#FFFFFF',
        weight: 2,
        opacity: 1,
        fillOpacity: 0.94,
      }).addTo(markersLayer);

      const safeName = escapeHtml(lead.businessName);
      const safeCat = escapeHtml(lead.category);
      const safeLoc = escapeHtml(lead.address || lead.location);
      const safePhoto = safeImageUrl(lead.photoUrl);
      const safeWeb = safeHttpUrl(lead.website, { allowBareDomain: true });
      const safeMapsUrl = safeHttpUrl(
        lead.sourceUrl || `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`
      );
      const safeId = escapeHtml(lead.id);

      marker.bindTooltip(`${safeName} (${lead.opportunityScore}/100)`, {
        direction: 'top',
        offset: [0, -8],
      });

      marker.bindPopup(
        `<div class="ch-map-popup" style="min-width:210px;max-width:255px;font-family:inherit">
          ${
            safePhoto
              ? `<img src="${escapeHtml(safePhoto)}" alt="${safeName}" style="width:100%;height:96px;object-fit:cover;border-radius:8px;margin-bottom:8px;display:block" onerror="this.style.display='none'" />`
              : ''
          }
          <div style="font-weight:700;font-size:13px;line-height:1.3;margin-bottom:3px">${safeName}</div>
          <div style="font-size:11px;opacity:0.8;margin-bottom:4px">${safeCat} · Score ${lead.opportunityScore}/100</div>
          <div style="font-size:11px;opacity:0.75;line-height:1.35;margin-bottom:8px">${safeLoc}</div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:6px;border-top:1px solid rgba(148,163,184,0.25)">
            ${
              safeMapsUrl
                ? `<a href="${escapeHtml(safeMapsUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:11px;font-weight:600;color:#2563EB;text-decoration:none">Open Map ↗</a>`
                : `<span>${safeWeb ? 'Has website' : 'No website'}</span>`
            }
            ${
              hasSelectCallback
                ? `<button type="button" data-select-lead-id="${safeId}" style="padding:4px 10px;border-radius:6px;background:#2563EB;color:#fff;font-size:11px;font-weight:600;border:none;cursor:pointer">Inspect Lead</button>`
                : ''
            }
          </div>
        </div>`,
        { maxWidth: 270 }
      );
    }

    boundsRef.current = bounds;

    const rafId = requestAnimationFrame(() => {
      fitMapToPins();
    });
    const timerId = window.setTimeout(() => {
      fitMapToPins();
    }, 160);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [mappableSignature, fitMapToPins, mappable, cityHint]);

  return (
    <div className="space-y-2.5">
      <div
        className={`relative ${heightClass} min-h-[420px] w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B1120] overflow-hidden`}
        style={{ minHeight: 420 }}
      >
        <div
          ref={containerRef}
          className={`w-full h-full ${theme === 'dark' ? 'ch-map-dark' : ''}`}
          style={{ width: '100%', height: '100%', minHeight: 420 }}
        />

        {mappable.length > 0 && (
          <div className="absolute top-3 right-3 z-[400] flex items-center gap-2">
            <button
              type="button"
              onClick={fitMapToPins}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700/90 bg-white/95 dark:bg-[#0F172A]/95 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium shadow-sm backdrop-blur-xs cursor-pointer"
              title="Fit all pins in view"
            >
              <LocateFixed className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              Fit Pins
            </button>
          </div>
        )}

        {mappable.length === 0 && (
          <div className="pointer-events-none absolute top-3 left-14 right-3 z-[400] flex justify-center sm:justify-start">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700/90 bg-white/95 dark:bg-[#0F172A]/95 text-slate-700 dark:text-slate-200 text-xs font-medium shadow-sm backdrop-blur-xs">
              <MapPin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>
                {emptyHint ||
                  'No matching pins in current filter — map stays interactive. Search Live Map or clear filters to plot pins.'}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <p className="tabular-nums">
          Showing {mappable.length} of {leads.length} businesses with verified GPS / OpenStreetMap coordinates.
          {tileNotice ? ` · ${tileNotice}` : ''}
        </p>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB] inline-block" />
            Live Lead
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#7C3AED] inline-block" />
            Sample Demo
          </span>
        </div>
      </div>
    </div>
  );
}
