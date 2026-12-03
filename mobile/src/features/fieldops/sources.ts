import type { LookupSource } from '../../engine/types';
import { humanize } from '../../lib/format';

export const vehicleSource: LookupSource = { path: '/vehicles', query: { status: 'active' }, label: (r) => [r?.registrationNumber, r?.capacity ? `(${r.capacity} seats)` : ''].filter(Boolean).join(' ') || 'Vehicle' };
export const routeSource: LookupSource = { path: '/transport-routes', query: { status: 'active' }, label: (r) => [r?.name, r?.direction ? `· ${humanize(r.direction)}` : ''].filter(Boolean).join(' ') || 'Route' };

