import { jsonWithCache } from "@/lib/api-cache";
import { probeDependencies } from "@/lib/dependencies";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: Request) {
  const dependencies = await probeDependencies();

  return jsonWithCache(
    {
      generatedAt: new Date().toISOString(),
      ok: dependencies.every((dependency) => dependency.ok),
      dependencies,
    },
    { maxAge: 3600, staleWhileRevalidate: 3600, request },
  );
}
