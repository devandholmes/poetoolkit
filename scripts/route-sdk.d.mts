export * from './session.mjs';

export interface Route {
  schemaVersion: 1;
  id: string;
  version: string;
  name: string;
  requiresHostApi: 1;
  permissions: ['zone.read'];
  cards: {
    id: string;
    zone: string;
    title: string;
    items: { id: string; text: string }[];
  }[];
}
export const ROUTE_LIMIT: number;
export function decodeRoute(bytes: Uint8Array): Route;
export function matchingCards(route: Route, zone: string | null): Route['cards'];
