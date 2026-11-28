import { expect, test } from "bun:test";
import { computeHistoryStats } from "./fm-history";

test("computeHistoryStats calculates streaks, 14-day delta, and record day", () => {
	const today = new Date(2026, 10, 28); // 2026-11-28
	const stats = computeHistoryStats(
		{
			"2026-11-05": 20,
			"2026-11-06": 25,
			"2026-11-07": 30,
			"2026-11-08": 15,
			"2026-11-26": 12,
			"2026-11-27": 40,
			"2026-11-28": 18,
		},
		today,
	);
	expect(stats.total).toBe(160);
	expect(stats.activeDays).toBe(7);
	expect(stats.streak).toBe(3);
	expect(stats.longest).toBe(4);
	expect(stats.record).toEqual(["2026-11-27", 40]);
	expect(stats.recent14).toBe(70);
	expect(stats.prev14).toBe(90);
	expect(stats.heatmap).toHaveLength(112);
});
