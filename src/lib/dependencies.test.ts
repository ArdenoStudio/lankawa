import assert from "node:assert/strict";
import {
  DEPENDENCY_ENV_DEFAULTS,
  createDependencyRegistry,
  probeDependencies,
} from "./dependencies";

// The registry reads the same six env vars the adapters read.
const OVERRIDES = {
  OCTANE_API_BASE: "https://octane.example.test",
  VEHICLE_SNAPSHOT_BASE: "https://vehicle.example.test/latest",
  PROPERTYLK_API_URL: "https://property.example.test",
  FOOD_API_BASE: "https://food.example.test/api/v1",
  LIFE_API_BASE: "https://life.example.test/api/v1",
  FLOOD_API_BASE: "https://flood.example.test",
} as const;

const overridden = createDependencyRegistry(OVERRIDES);
const byId = new Map(overridden.map((dependency) => [dependency.id, dependency]));

assert.equal(byId.get("octane_fuel")?.url, OVERRIDES.OCTANE_API_BASE);
assert.equal(
  byId.get("motormila_snapshot")?.url,
  OVERRIDES.VEHICLE_SNAPSHOT_BASE,
);
assert.equal(byId.get("propertylk_api")?.url, OVERRIDES.PROPERTYLK_API_URL);
assert.equal(byId.get("food_platform")?.url, OVERRIDES.FOOD_API_BASE);
assert.equal(byId.get("life_platform")?.url, OVERRIDES.LIFE_API_BASE);
assert.equal(byId.get("lk_flood_api")?.url, OVERRIDES.FLOOD_API_BASE);
assert.equal(overridden.length, 6);

const defaults = createDependencyRegistry({});
const defaultsById = new Map(
  defaults.map((dependency) => [dependency.id, dependency]),
);
assert.equal(defaults.length, 6);
assert.equal(new Set(defaults.map((dependency) => dependency.id)).size, 6);
assert.equal(
  defaultsById.get("octane_fuel")?.url,
  DEPENDENCY_ENV_DEFAULTS.OCTANE_API_BASE,
);
assert.equal(
  defaultsById.get("motormila_snapshot")?.url,
  DEPENDENCY_ENV_DEFAULTS.VEHICLE_SNAPSHOT_BASE,
);
assert.equal(
  defaultsById.get("propertylk_api")?.url,
  DEPENDENCY_ENV_DEFAULTS.PROPERTYLK_API_URL,
);
assert.equal(
  defaultsById.get("food_platform")?.url,
  DEPENDENCY_ENV_DEFAULTS.FOOD_API_BASE,
);
assert.equal(
  defaultsById.get("life_platform")?.url,
  DEPENDENCY_ENV_DEFAULTS.LIFE_API_BASE,
);
assert.equal(
  defaultsById.get("lk_flood_api")?.url,
  DEPENDENCY_ENV_DEFAULTS.FLOOD_API_BASE,
);

async function main(): Promise<void> {
  // Every result carries the documented shape, and reachable means below 500.
  const seen: string[] = [];
  const reachableFetch = (async (input: RequestInfo | URL) => {
    seen.push(String(input));
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  const live = await probeDependencies(defaults, reachableFetch, 50);
  assert.equal(live.length, 6);
  assert.deepEqual(Object.keys(live[0]!).sort(), [
    "error",
    "id",
    "latencyMs",
    "name",
    "ok",
    "status",
    "url",
  ]);
  assert.equal(live.every((dependency) => dependency.ok), true);
  assert.equal(live.every((dependency) => dependency.status === 200), true);
  assert.equal(live.every((dependency) => dependency.error === null), true);
  assert.equal(typeof live[0]!.latencyMs, "number");
  assert.equal(seen.length, 6);

  const notFoundFetch = (async () =>
    new Response("", { status: 404 })) as typeof fetch;
  const [notFound] = await probeDependencies([defaults[0]!], notFoundFetch, 50);
  assert.equal(notFound?.ok, true);
  assert.equal(notFound?.status, 404);

  const downFetch = (async () =>
    new Response("down", { status: 503 })) as typeof fetch;
  const [down] = await probeDependencies([defaults[0]!], downFetch, 50);
  assert.equal(down?.ok, false);
  assert.equal(down?.status, 503);
  assert.equal(down?.error, "HTTP 503");

  // A stalled upstream is reported as ok:false, never thrown.
  const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("The operation was aborted.", "AbortError"));
      });
    })) as typeof fetch;

  const [timedOut] = await probeDependencies([defaults[0]!], hangingFetch, 10);
  assert.equal(timedOut?.ok, false);
  assert.equal(timedOut?.status, null);
  assert.equal(timedOut?.error, "Timed out after 10ms");
  assert.equal(typeof timedOut?.latencyMs, "number");

  // Disabled and unset URLs are skipped, not reported as fake failures.
  const skipped = await probeDependencies(
    createDependencyRegistry({
      ...OVERRIDES,
      FOOD_API_BASE: "skip:food offline",
      LIFE_API_BASE: "",
      PROPERTYLK_API_URL: "internal://property",
    }),
    reachableFetch,
    50,
  );
  assert.deepEqual(
    skipped.map((dependency) => dependency.id),
    ["octane_fuel", "motormila_snapshot", "lk_flood_api"],
  );
}

main()
  .then(() => {
    console.log("dependencies walk test passed");
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
