import { getPropertySnapshot } from "@/lib/property";
import type { PropertySnapshot } from "@/lib/types";

/**
 * PropertyLK is offline: its Fly API answers 503 and its dashboard backend is
 * suspended. Kept for source-health callers, but it never fetches.
 */
export async function fetchPropertySnapshot(): Promise<PropertySnapshot | null> {
  return null;
}

export async function getPropertyData(): Promise<PropertySnapshot> {
  return getPropertySnapshot();
}
