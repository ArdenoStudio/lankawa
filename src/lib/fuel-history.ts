import fuelHistory from "@/data/fuel-history.json";

/**
 * Bundled CPC fuel-price history, rescued from the Octane API before it was
 * frozen at 2026-06-30.
 *
 * `src/data/fuel-history.json` was generated with a one-off Python script that
 * merged the five rescued history CSVs (`history-<fuel>.csv`) with the API's
 * `changes.json`, de-duplicated and sorted the rows, and kept only revisions
 * that have a previous price. Row counts are asserted in
 * `fuel-history.test.ts` so a bad regeneration fails the test suite.
 */

export interface FuelHistoryPoint {
  date: string;
  priceLkr: number;
}

export interface LatestKnownFuelPrice {
  fuel: string;
  priceLkr: number;
  recordedAt: string;
}

export interface FuelRevisionEvent {
  fuel: string;
  recordedAt: string;
  priceLkr: number;
  previousLkr: number;
}

interface BundledPoint {
  d: string;
  p: number;
}

interface BundledRevision {
  f: string;
  d: string;
  p: number;
  prev: number;
}

interface BundledFuelHistory {
  asOf: string;
  fuels: string[];
  series: Record<string, BundledPoint[]>;
  revisions: BundledRevision[];
}

const bundled = fuelHistory as BundledFuelHistory;

/** The date the bundled bundle ends on; live data must be strictly newer. */
export function getHistoryAsOf(): string {
  return bundled.asOf;
}

/** Ascending CPC price points for one fuel, or null when the fuel is unknown. */
export function getFuelHistorySeries(fuel: string): FuelHistoryPoint[] | null {
  const points = bundled.series[fuel];
  if (!points) {
    return null;
  }
  return points.map((point) => ({ date: point.d, priceLkr: point.p }));
}

/** Latest bundled price per fuel, keyed by fuel type. */
export function getLatestKnownPrices(): Record<string, LatestKnownFuelPrice> {
  const latest: Record<string, LatestKnownFuelPrice> = {};
  for (const fuel of bundled.fuels) {
    const points = bundled.series[fuel];
    const point = points?.[points.length - 1];
    if (point) {
      latest[fuel] = {
        fuel,
        priceLkr: point.p,
        recordedAt: point.d,
      };
    }
  }
  return latest;
}

/** CPC revision events, newest first. */
export function getRevisionEvents(limit = 40): FuelRevisionEvent[] {
  return bundled.revisions.slice(0, Math.max(0, limit)).map((revision) => ({
    fuel: revision.f,
    recordedAt: revision.d,
    priceLkr: revision.p,
    previousLkr: revision.prev,
  }));
}
