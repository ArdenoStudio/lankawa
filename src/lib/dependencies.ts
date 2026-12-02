/**
 * External service registry and liveness probe for the partner adapters.
 *
 * The platform depends on six upstreams that can die quietly. Each entry here
 * reads the same env var its adapter reads, with the same default, so a dead
 * upstream becomes visible at `/api/v1/dependencies` instead of an empty card.
 */

export const DEPENDENCY_ENV_DEFAULTS = {
  OCTANE_API_BASE: "https://octane-api.fly.dev",
  VEHICLE_SNAPSHOT_BASE:
    "https://pub-f15911ef9a914db9a44e1fd6b47dfe4e.r2.dev/snapshots/latest/manifest.json",
  PROPERTYLK_API_URL:
    "https://property-price-intelligence-an-ardeno-production.fly.dev",
  FOOD_API_BASE: "https://food-platform-backend.fly.dev/api/v1",
  LIFE_API_BASE: "https://life-platform-backend.fly.dev/api/v1",
  FLOOD_API_BASE: "https://lk-flood-api.vercel.app",
} as const;

export type DependencyEnvVar = keyof typeof DEPENDENCY_ENV_DEFAULTS;

export type DependencyId =
  | "octane_fuel"
  | "motormila_snapshot"
  | "propertylk_api"
  | "food_platform"
  | "life_platform"
  | "lk_flood_api";

export interface DependencyDefinition {
  id: DependencyId;
  name: string;
  /** Base URL from the adapter env var. `skip:` or a non-http value disables the probe. */
  url: string;
}

export interface DependencyProbe {
  id: DependencyId;
  name: string;
  url: string;
  /** True when the upstream answered below 500. Any HTTP answer proves it is alive. */
  ok: boolean;
  /** HTTP status, or null when the request never completed. */
  status: number | null;
  latencyMs: number;
  error: string | null;
}

export const PROBE_TIMEOUT_MS = 5_000;

type DependencyEnv = Record<string, string | undefined>;

function resolveUrl(env: DependencyEnv, key: DependencyEnvVar): string {
  return env[key] ?? DEPENDENCY_ENV_DEFAULTS[key];
}

/** Build the registry from the runtime environment, or from a supplied one in tests. */
export function createDependencyRegistry(
  env: DependencyEnv = process.env,
): DependencyDefinition[] {
  return [
    {
      id: "octane_fuel",
      name: "Octane fuel price API",
      url: resolveUrl(env, "OCTANE_API_BASE"),
    },
    {
      id: "motormila_snapshot",
      name: "Motormila vehicle snapshot",
      url: resolveUrl(env, "VEHICLE_SNAPSHOT_BASE"),
    },
    {
      id: "propertylk_api",
      name: "PropertyLK price intelligence API",
      url: resolveUrl(env, "PROPERTYLK_API_URL"),
    },
    {
      id: "food_platform",
      name: "Food Platform API",
      url: resolveUrl(env, "FOOD_API_BASE"),
    },
    {
      id: "life_platform",
      name: "Life Platform API",
      url: resolveUrl(env, "LIFE_API_BASE"),
    },
    {
      id: "lk_flood_api",
      name: "Sri Lanka Flood API",
      url: resolveUrl(env, "FLOOD_API_BASE"),
    },
  ];
}

function isProbeable(url: string): boolean {
  const trimmed = url.trim();
  return (
    trimmed.length > 0 &&
    !trimmed.startsWith("skip:") &&
    /^https?:\/\//i.test(trimmed)
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name;
  }
  return String(error);
}

async function probeDependency(
  dependency: DependencyDefinition,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<DependencyProbe> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(dependency.url, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    });

    return {
      id: dependency.id,
      name: dependency.name,
      url: dependency.url,
      ok: response.status < 500,
      status: response.status,
      latencyMs: Date.now() - startedAt,
      error: response.status < 500 ? null : `HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      id: dependency.id,
      name: dependency.name,
      url: dependency.url,
      ok: false,
      status: null,
      latencyMs: Date.now() - startedAt,
      error: controller.signal.aborted
        ? `Timed out after ${timeoutMs}ms`
        : errorMessage(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe every dependency concurrently. A dead upstream is data, not an
 * exception: this never throws, and skipped entries are left out entirely so
 * the result always carries the same per-dependency shape.
 */
export async function probeDependencies(
  registry: DependencyDefinition[] = createDependencyRegistry(),
  fetchImpl: typeof fetch = fetch,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<DependencyProbe[]> {
  const probeable = registry.filter((dependency) => isProbeable(dependency.url));
  return Promise.all(
    probeable.map((dependency) =>
      probeDependency(dependency, fetchImpl, timeoutMs),
    ),
  );
}
