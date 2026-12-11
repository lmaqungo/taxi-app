// Places in the Johannesburg CBD used by the e2e tests: inside both the CI road fixture
// (data/fixtures/jhb-cbd.osm.pbf) and the Gauteng import.
import type { LngLat } from '@taxi/shared';

/** The browse fixture (e2e/setup.ts): two routes far enough apart to tap one at a time. */
export const BROWSE = {
  /** Albertina Sisulu Road, one-way eastbound: east of the stretch the drawing tests use. */
  A_FROM: [28.0475, -26.20405] as LngLat,
  A_VIA: [28.0483, -26.20395] as LngLat,
  A_TO: [28.0505, -26.20365] as LngLat,
  /** Route A up close. */
  A_VIEW: { center: [28.049, -26.2039] as LngLat, zoom: 16 },
  /** The M2 motorway, eastbound. */
  B_FROM: [28.02137, -26.213183] as LngLat,
  B_TO: [28.026869, -26.2124] as LngLat,
  /** A view with both routes in it, on a phone too. */
  BOTH: { center: [28.0337, -26.2088] as LngLat, zoom: 13 },
};
