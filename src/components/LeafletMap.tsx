import L from 'leaflet';
import { useEffect, useRef } from 'react';

export interface MapCircleItem {
  id: number | string;
  lat: number;
  lng: number;
  radiusMeters: number;
  label: string;
  sublabel?: string;
  color?: string;
  fillOpacity?: number;
}

export interface HeatPointItem {
  id: number | string;
  lat: number;
  lng: number;
  intensity: number; // 0..1 normalized
  radiusMeters: number;
  label: string;
  detail?: string;
}

interface LeafletMapProps {
  center: [number, number];
  zoom?: number;
  heightClass?: string;
  circles?: MapCircleItem[];
  heatPoints?: HeatPointItem[];
  routePath?: [number, number][];
  selectedStoreId?: number | string | null;
  userPin?: [number, number] | null;
  draggableUserPin?: boolean;
  onMapClick?: (lat: number, lng: number) => void;
  onUserPinDrag?: (lat: number, lng: number) => void;
  onSelectCircle?: (id: number | string) => void;
}

export function LeafletMap({
  center,
  zoom = 15,
  heightClass = 'h-80',
  circles = [],
  heatPoints = [],
  routePath = [],
  selectedStoreId = null,
  userPin = null,
  draggableUserPin = false,
  onMapClick,
  onUserPinDrag,
  onSelectCircle,
}: LeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const heatGroupRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);

  const onMapClickRef = useRef(onMapClick);
  const onUserPinDragRef = useRef(onUserPinDrag);
  const onSelectCircleRef = useRef(onSelectCircle);

  onMapClickRef.current = onMapClick;
  onUserPinDragRef.current = onUserPinDrag;
  onSelectCircleRef.current = onSelectCircle;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center,
      zoom,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    map.on('click', (event: L.LeafletMouseEvent) => {
      if (onMapClickRef.current) {
        onMapClickRef.current(
          Number(event.latlng.lat.toFixed(6)),
          Number(event.latlng.lng.toFixed(6))
        );
      }
    });

    heatGroupRef.current = L.layerGroup().addTo(map);
    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const timer = window.setTimeout(() => map.invalidateSize(), 150);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      heatGroupRef.current = null;
      layerGroupRef.current = null;
      routeLayerRef.current = null;
      userMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setView(center, zoom, { animate: true, duration: 0.3 });
  }, [center[0], center[1], zoom]);

  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    for (const item of circles) {
      const isSelected = selectedStoreId !== null && item.id === selectedStoreId;
      const stroke = item.color || (isSelected ? '#0f766e' : '#0d9488');

      const circle = L.circle([item.lat, item.lng], {
        radius: item.radiusMeters,
        color: stroke,
        weight: isSelected ? 2.5 : 1.5,
        fillColor: stroke,
        fillOpacity: isSelected ? 0.22 : (item.fillOpacity ?? 0.12),
      });

      const marker = L.circleMarker([item.lat, item.lng], {
        radius: isSelected ? 7 : 5,
        color: '#ffffff',
        weight: 2,
        fillColor: stroke,
        fillOpacity: 1,
      });

      const tooltipText = item.sublabel ? `${item.label} (${item.sublabel})` : item.label;
      marker.bindTooltip(tooltipText, {
        direction: 'top',
        offset: [0, -6],
      });

      circle.on('click', () => {
        if (onSelectCircleRef.current) onSelectCircleRef.current(item.id);
      });
      marker.on('click', () => {
        if (onSelectCircleRef.current) onSelectCircleRef.current(item.id);
      });

      circle.addTo(group);
      marker.addTo(group);
    }
  }, [circles, selectedStoreId]);

  useEffect(() => {
    const group = heatGroupRef.current;
    if (!group) return;
    group.clearLayers();

    for (const pt of heatPoints) {
      const clamped = Math.max(0.05, Math.min(1, pt.intensity));
      const color = clamped >= 0.72 ? '#dc2626' : clamped >= 0.4 ? '#d97706' : '#0f766e';
      const rings: Array<{ factor: number; opacity: number }> = [
        { factor: 1.0, opacity: 0.1 + clamped * 0.12 },
        { factor: 0.62, opacity: 0.14 + clamped * 0.16 },
        { factor: 0.3, opacity: 0.22 + clamped * 0.2 },
      ];
      for (const ring of rings) {
        L.circle([pt.lat, pt.lng], {
          radius: pt.radiusMeters * ring.factor,
          stroke: false,
          fillColor: color,
          fillOpacity: ring.opacity,
          interactive: false,
        }).addTo(group);
      }

      const dot = L.circleMarker([pt.lat, pt.lng], {
        radius: 6 + clamped * 6,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.95,
      });
      dot.bindTooltip(pt.detail ? `${pt.label} — ${pt.detail}` : pt.label, {
        direction: 'top',
        offset: [0, -6],
      });
      dot.addTo(group);
    }
  }, [heatPoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!userPin) {
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
      return;
    }

    const icon = L.divIcon({
      className: 'nearby-user-pin',
      html: `<div style="width:18px;height:18px;border-radius:9999px;background:#1d4ed8;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.35);"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });

    if (!userMarkerRef.current) {
      const marker = L.marker(userPin, {
        icon,
        draggable: draggableUserPin,
      }).addTo(map);
      marker.bindTooltip('موقع المستخدم الافتراضي', {
        direction: 'bottom',
        offset: [0, 8],
      });
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        if (onUserPinDragRef.current) {
          onUserPinDragRef.current(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
        }
      });
      userMarkerRef.current = marker;
    } else {
      userMarkerRef.current.setLatLng(userPin);
    }
  }, [userPin?.[0], userPin?.[1], draggableUserPin]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (routeLayerRef.current) {
      routeLayerRef.current.remove();
      routeLayerRef.current = null;
    }

    if (routePath.length >= 2) {
      routeLayerRef.current = L.polyline(routePath, {
        color: '#1d4ed8',
        weight: 3,
        opacity: 0.75,
        dashArray: '7, 7',
      }).addTo(map);
    }
  }, [routePath]);

  return (
    <div
      ref={containerRef}
      className={`${heightClass} w-full rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-100 dark:bg-slate-900`}
    />
  );
}
