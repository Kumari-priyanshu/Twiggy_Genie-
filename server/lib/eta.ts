import { CITIES } from '../config.js';

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Computes delivery ETA = prep time + distance-based travel time (adjusted for city traffic).
 */
export function computeEta(params: {
  prepTimeMinutes: number;
  userLat: number;
  userLng: number;
  restLat: number;
  restLng: number;
  city: string;
}): { distanceKm: number; travelMinutes: number; etaMinutes: number } {
  const distanceKm = haversineKm(params.userLat, params.userLng, params.restLat, params.restLng);
  const traffic = CITIES[params.city]?.trafficFactor ?? 1.25;
  // ~22 km/h effective urban rider speed + 3 min pickup buffer
  const travelMinutes = Math.max(4, Math.round((distanceKm / 22) * 60 * traffic + 3));
  const etaMinutes = Math.round(params.prepTimeMinutes + travelMinutes);
  return { distanceKm, travelMinutes, etaMinutes };
}

export function computeDeliveryFee(distanceKm: number, subtotal: number): number {
  if (subtotal <= 0) return 0;
  if (subtotal >= 999) return 0;
  return Math.max(20, Math.min(79, Math.round(20 + distanceKm * 6)));
}

export function computeTaxes(subtotal: number): number {
  // Standard 5% GST for restaurant delivery in India
  return Math.round(subtotal * 0.05);
}

/**
 * Single source of truth for final payable order pricing (food subtotal + delivery fee + 5% GST).
 */
export function computeOrderPricing(params: { subtotal: number; distanceKm: number }): {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
} {
  const deliveryFee = computeDeliveryFee(params.distanceKm, params.subtotal);
  const taxes = computeTaxes(params.subtotal);
  return {
    subtotal: params.subtotal,
    deliveryFee,
    taxes,
    total: params.subtotal + deliveryFee + taxes,
  };
}
