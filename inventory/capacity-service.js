export function normalizeCapacity(value) {
    if (value === null || value === undefined) return null;
    if (value.capacity === null || value.capacity === undefined ||
        value.activeCount === null || value.activeCount === undefined) {
        throw new Error("Pre-order capacity data is invalid.");
    }

    const capacity = Number(value.capacity);
    const activeCount = Number(value.activeCount);
    if (!Number.isSafeInteger(capacity) || capacity < 1 ||
        !Number.isSafeInteger(activeCount) || activeCount < 0) {
        throw new Error("Pre-order capacity data is invalid.");
    }

    return {
        capacity,
        activeCount,
        remaining: Math.max(0, capacity - activeCount),
        percentage: Math.min(100, activeCount / capacity * 100)
    };
}