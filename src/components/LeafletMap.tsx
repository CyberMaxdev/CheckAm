import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster';
import 'leaflet.heat';

export interface MapMarkerPoint {
  id: string;
  lat: number;
  lng: number;
  label: string;
  sublabel?: string;
  severity?:
    | 'genuine'
    | 'suspicious'
    | 'fake'
    | 'recalled'
    | 'confirmed'
    | 'received'
    | 'investigating'
    | 'action_taken'
    | 'dismissed'
    | 'disputed'
    | 'trusted'
    | 'watch'
    | 'high_risk';
  count?: number;
}

interface LeafletMapProps {
  center?: [number, number];
  zoom?: number;
  markers?: MapMarkerPoint[];
  heatmapMode?: boolean;
  selectable?: boolean;
  selectedPosition?: { lat: number; lng: number } | null;
  onSelectPosition?: (pos: { lat: number; lng: number }) => void;
  className?: string;
  ariaLabel?: string;
}

function colorForSeverity(sev?: string): string {
  switch (sev) {
    case 'fake':
    case 'confirmed':
    case 'high_risk':
      return '#DC2626';
    case 'recalled':
      return '#7E22CE';
    case 'suspicious':
    case 'investigating':
    case 'received':
    case 'watch':
    case 'disputed':
      return '#D97706';
    case 'genuine':
    case 'action_taken':
    case 'trusted':
      return '#15803D';
    default:
      return '#042326';
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

type LeafletWithPlugins = typeof L & {
  markerClusterGroup?: (options?: Record<string, unknown>) => L.LayerGroup & {
    addLayer: (layer: L.Layer) => void;
  };
  heatLayer?: (
    latlngs: Array<[number, number, number]>,
    options?: Record<string, unknown>,
  ) => L.Layer;
};

export const LeafletMap: React.FC<LeafletMapProps> = ({
  center = [6.5244, 3.3792], // Lagos default
  zoom = 11,
  markers = [],
  heatmapMode = false,
  selectable = false,
  selectedPosition = null,
  onSelectPosition,
  className = 'h-[360px] w-full rounded-xl overflow-hidden border border-[#DCE3E0] dark:border-[#1B4246]',
  ariaLabel = 'Interactive OpenStreetMap view showing regional report clusters',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const selectMarkerRef = useRef<L.CircleMarker | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center,
      zoom,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    if (selectable && onSelectPosition) {
      map.on('click', (e: L.LeafletMouseEvent) => {
        onSelectPosition({ lat: e.latlng.lat, lng: e.latlng.lng });
      });
    }

    const timer = setTimeout(() => map.invalidateSize(), 120);

    return () => {
      clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      selectMarkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const rootLayer = layerGroupRef.current;
    if (!map || !rootLayer) return;

    rootLayer.clearLayers();
    if (markers.length === 0) return;

    const LExt = L as LeafletWithPlugins;
    const validMarkers = markers.filter(
      (m) => Number.isFinite(m.lat) && Number.isFinite(m.lng),
    );
    if (validMarkers.length === 0) return;

    const bounds: L.LatLngExpression[] = validMarkers.map((m) => [m.lat, m.lng]);

    if (heatmapMode) {
      // Lightweight leaflet.heat canvas density layer
      const maxCount = Math.max(1, ...validMarkers.map((m) => m.count ?? 1));
      const heatPoints: Array<[number, number, number]> = validMarkers.map((m) => [
        m.lat,
        m.lng,
        Math.min(1, Math.max(0.35, (m.count ?? 1) / maxCount)),
      ]);

      if (typeof LExt.heatLayer === 'function') {
        const heat = LExt.heatLayer(heatPoints, {
          radius: 34,
          blur: 24,
          maxZoom: 13,
          minOpacity: 0.35,
          gradient: {
            0.25: '#15803D',
            0.55: '#D97706',
            0.85: '#DC2626',
            1.0: '#7F1D1D',
          },
        });
        rootLayer.addLayer(heat);
      }

      // Subtle interactive hotspot dots on top so popups work in heatmap mode
      for (const m of validMarkers) {
        const col = colorForSeverity(m.severity);
        const dot = L.circleMarker([m.lat, m.lng], {
          radius: 6,
          color: '#FFFFFF',
          weight: 1.5,
          fillColor: col,
          fillOpacity: 0.78,
        }).bindPopup(
          `<div style="font-family:inherit;font-size:12px;line-height:1.4;"><strong>${escapeHtml(
            m.label,
          )}</strong>${
            m.sublabel
              ? `<br/><span style="color:#475569;">${escapeHtml(m.sublabel)}</span>`
              : ''
          }</div>`,
        );
        rootLayer.addLayer(dot);
      }
    } else if (typeof LExt.markerClusterGroup === 'function') {
      const clusterGroup = LExt.markerClusterGroup({
        showCoverageOnHover: false,
        maxClusterRadius: 48,
        spiderfyOnMaxZoom: true,
        iconCreateFunction: (cluster: { getChildCount: () => number }) => {
          const total = cluster.getChildCount();
          const size = total >= 20 ? 44 : total >= 10 ? 38 : 34;
          return L.divIcon({
            html: `<div class="checkam-cluster-icon" style="width:${size}px;height:${size}px;">${total}</div>`,
            className: '',
            iconSize: [size, size],
          });
        },
      });

      for (const m of validMarkers) {
        const col = colorForSeverity(m.severity);
        const count = m.count ?? 1;
        const radius = Math.min(18, 7 + Math.sqrt(count) * 3.5);
        const cm = L.circleMarker([m.lat, m.lng], {
          radius,
          color: '#FFFFFF',
          weight: 2,
          fillColor: col,
          fillOpacity: 0.92,
        }).bindPopup(
          `<div style="font-family:inherit;font-size:12px;line-height:1.4;"><strong>${escapeHtml(
            m.label,
          )}</strong>${
            m.sublabel
              ? `<br/><span style="color:#475569;">${escapeHtml(m.sublabel)}</span>`
              : ''
          }</div>`,
        );
        clusterGroup.addLayer(cm);
      }

      rootLayer.addLayer(clusterGroup);
    } else {
      for (const m of validMarkers) {
        const col = colorForSeverity(m.severity);
        const count = m.count ?? 1;
        const radius = Math.min(18, 7 + Math.sqrt(count) * 3.5);
        const cm = L.circleMarker([m.lat, m.lng], {
          radius,
          color: '#FFFFFF',
          weight: 2,
          fillColor: col,
          fillOpacity: 0.92,
        }).bindPopup(
          `<div style="font-family:inherit;font-size:12px;line-height:1.4;"><strong>${escapeHtml(
            m.label,
          )}</strong>${
            m.sublabel
              ? `<br/><span style="color:#475569;">${escapeHtml(m.sublabel)}</span>`
              : ''
          }</div>`,
        );
        rootLayer.addLayer(cm);
      }
    }

    if (bounds.length > 1) {
      map.fitBounds(L.latLngBounds(bounds).pad(0.22), { maxZoom: 13 });
    } else if (bounds.length === 1 && !selectable) {
      map.setView(bounds[0], Math.max(zoom, 12));
    }
  }, [markers, heatmapMode, selectable, zoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedPosition) return;
    if (selectMarkerRef.current) {
      selectMarkerRef.current.setLatLng([selectedPosition.lat, selectedPosition.lng]);
    } else {
      selectMarkerRef.current = L.circleMarker([selectedPosition.lat, selectedPosition.lng], {
        radius: 9,
        color: '#042326',
        weight: 3,
        fillColor: '#C6FF00',
        fillOpacity: 1,
      }).addTo(map);
    }
    map.panTo([selectedPosition.lat, selectedPosition.lng]);
  }, [selectedPosition]);

  return (
    <div
      ref={containerRef}
      className={className}
      role="region"
      aria-label={ariaLabel}
    />
  );
};
