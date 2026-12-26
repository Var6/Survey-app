import type { DashboardMetrics } from "./metrics";

/**
 * Several communities' dashboards as one. Every survey and case belongs to
 * exactly one community, so counts add up without double counting (a household
 * lives in one community). Shares and averages are worked out again from the
 * summed counts.
 */
export function mergeDashboardMetrics(list: DashboardMetrics[]): DashboardMetrics {
  if (list.length === 1) return list[0];
  const [first] = list;

  const byMob = new Map<string, { id: string; name: string; value: number }>();
  for (const m of list) for (const r of m.byMobiliser) {
    const cur = byMob.get(r.id);
    byMob.set(r.id, cur ? { ...cur, value: cur.value + r.value } : { ...r });
  }
  const count = sum(list.map((m) => m.householdsSurveyed.count));
  const family = deepSum(list.map((m) => m.family));
  family.averageHouseholdSize = family.households
    ? Math.round((family.total / family.households) * 10) / 10
    : 0;

  return {
    settlement: {
      code: list.map((m) => m.settlement?.code).filter(Boolean).join(","),
      label: list.map((m) => m.settlement?.label).filter(Boolean).join(" + "),
    },
    householdsSurveyed: {
      count,
      target: first.householdsSurveyed.target,
      percent: first.householdsSurveyed.target ? Math.round((count / first.householdsSurveyed.target) * 100) : 0,
      incomplete: sum(list.map((m) => m.householdsSurveyed.incomplete)),
      allCommunities: first.householdsSurveyed.allCommunities,
    },
    mobilisers: byMob.size,
    householdsFollowup: sum(list.map((m) => m.householdsFollowup)),
    tiles: first.tiles.map((t, i) => ({ ...t, value: sum(list.map((m) => m.tiles[i]?.value || 0)) })),
    pwd: deepSum(list.map((m) => m.pwd)),
    directorIntervention: sum(list.map((m) => m.directorIntervention)),
    maternalUnclassified: sum(list.map((m) => m.maternalUnclassified)),
    needsByCategory: first.needsByCategory.map((n, i) => ({
      ...n,
      value: sum(list.map((m) => m.needsByCategory[i]?.value || 0)),
    })),
    bySettlement: list.flatMap((m) => m.bySettlement).sort((a, b) => b.value - a.value),
    byMobiliser: [...byMob.values()].sort((a, b) => b.value - a.value),
    family,
    birthCertificates: deepSum(list.map((m) => m.birthCertificates)),
  };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + (Number(b) || 0), 0);

/** Adds objects of the same shape number by number (nested objects too). */
function deepSum<T>(xs: T[]): T {
  const [head, ...rest] = xs;
  const out = structuredClone(head) as Record<string, unknown>;
  for (const x of rest) add(out, x as Record<string, unknown>);
  return out as T;
}
function add(into: Record<string, unknown>, from: Record<string, unknown>) {
  for (const [k, v] of Object.entries(from || {})) {
    if (typeof v === "number") into[k] = (Number(into[k]) || 0) + v;
    else if (v && typeof v === "object" && !Array.isArray(v)) {
      if (!into[k] || typeof into[k] !== "object") into[k] = {};
      add(into[k] as Record<string, unknown>, v as Record<string, unknown>);
    }
  }
}
