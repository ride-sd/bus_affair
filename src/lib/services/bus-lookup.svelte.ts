import type { BusModel, FleetEntry } from '#lib/models/types.ts';

let fleet: FleetEntry[] = $state([]);

export function setFleetData(data: FleetEntry[]): void {
	fleet = data;
}

export function generateModelId(model: BusModel): string {
	return `${model.yearIntroduced}-${model.manufacturer}-${model.model}`
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/-+/g, '-')
		.replace(/^-|-$/g, '');
}

export function lookupBusModel(busNumber: number, agency?: string): BusModel | null {
	const entry = fleet.find(
		(e) => busNumber >= e.rangeStart && busNumber <= e.rangeEnd && (!agency || e.agency === agency)
	);
	if (!entry) return null;
	return { id: generateModelId(entry.model), ...entry.model };
}

export function lookupFleetEntry(busNumber: number, agency?: string): FleetEntry | null {
	return (
		fleet.find(
			(e) =>
				busNumber >= e.rangeStart && busNumber <= e.rangeEnd && (!agency || e.agency === agency)
		) ?? null
	);
}
