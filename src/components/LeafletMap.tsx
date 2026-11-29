import React, { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { BusinessLead } from '../types/domain';
import { escapeHtml, safeImageUrl } from '../lib/url';

interface LeafletMapProps {
  leads: BusinessLead[];
  onSelectLead?: (lead: BusinessLead) => void;
  heightClass?: string;
}

export function LeafletMap({ leads, onSelectLead, heightClass = 'h-[420px]' }: LeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const onSelectLeadRef = useRef(onSelectLead);
  onSelectLeadRef.current = onSelectLead;

  const mappable = useMemo(
    () =>
      leads.filter(
        (l) =>
          typeof l.latitude === 'number' &&
          typeof l.longitude === 'number' &&
          Number.isFinite(l.latitude) &&
          Number.isFinite(l.longitude)
      ),
    [leads]
  );

  const mappableSignature = useMemo(
    () =>
      mappable
        .map((l) => `${l.id}:${l.latitude}:${l.longitude}:${l.opportunityScore}:${l.isDemo ? 1 : 0}:${l.photoUrl || ''}`)
        .join('|'),
    [mappable]
  );

  useEffect(() => {
    const container = containerRef.current;

    if (!container || mappable.length === 0) {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      return;
    }

    if (!mapRef.current) {
      const initialCenter: [number, number] = [mappable[0].latitude!, mappable[0].longitude!];

      mapRef.current = L.map(container, {
        center: initialCenter,
        zoom: 12,
        scrollWheelZoom: false,
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(mapRef.current);
    }

    const map = mapRef.current;

    // Clear existing circleMarkers before plotting current leads
    map.eachLayer((layer) => {
      if (layer instanceof L.CircleMarker) {
        map.removeLayer(layer);
      }
    });

    const bounds = L.latLngBounds([]);
    mappable.forEach((lead) => {
      const latlng: [number, number] = [lead.latitude!, lead.longitude!];
      bounds.extend(latlng);
      const marker = L.circleMarker(latlng, {
        radius: 8,
        fillColor: lead.isDemo ? '#7C3AED' : '#2563EB',
        color: '#FFFFFF',
        weight: 2,
        opacity: 1,
        fillOpacity: 0.92,
      }).addTo(map);

      const safeName = escapeHtml(lead.businessName);
      const safeCat = escapeHtml(lead.category);
      const safeLoc = escapeHtml(lead.address || lead.location);
      const safePhoto = safeImageUrl(lead.photoUrl);

      marker.bindTooltip(`${safeName} (${lead.opportunityScore}/100)`, {
        direction: 'top',
        offset: [0, -8],
      });

      marker.bindPopup(
        `<div style="min-width:190px;max-width:240px;font-family:sans-serif">
          ${
            safePhoto
              ? `<img src="${escapeHtml(safePhoto)}" alt="${safeName}" style="width:100%;height:92px;object-fit:cover;border-radius:8px;margin-bottom:6px;display:block" onerror="this.style.display='none'" />`
              : ''
          }
          <div style="font-weight:700;font-size:13px;color:#0f172a;margin-bottom:2px">${safeName}</div>
          <div style="font-size:11px;color:#475569;margin-bottom:4px">${safeCat} · Score ${lead.opportunityScore}/100</div>
          <div style="font-size:11px;color:#64748b">${safeLoc}</div>
        </div>`
      );

      marker.on('click', () => {
        if (onSelectLeadRef.current) {
          onSelectLeadRef.current(lead);
        }
      });
    });

    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
    }

    const rafId = requestAnimationFrame(() => {
      map.invalidateSize();
    });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        map.invalidateSize();
      });
      resizeObserver.observe(container);
    }

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
    };
  }, [mappableSignature]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  if (mappable.length === 0) {
    return (
      <div className={`${heightClass} w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#10182B] flex flex-col items-center justify-center p-6 text-center`}>
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
          No businesses with verified coordinates in the current view
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
          ClientHunt AI never invents geographic coordinates. Run a discovery search with Scrapingdog Maps or OpenStreetMap to plot real business pins.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div
        ref={containerRef}
        className={`${heightClass} w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 overflow-hidden`}
      />
      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
        Showing {mappable.length} of {leads.length} businesses with verified OpenStreetMap / GPS coordinates.
      </p>
    </div>
  );
}
