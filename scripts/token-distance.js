// Distance between two tokens from their documents, not their canvas objects:
// canvas placeables lag behind (or sit at 0,0 when the scene isn't rendered)
// while the documents already hold the new positions. PF2e counts squares
// between the nearest occupied squares and alternates diagonals (5-10-5).

/** Squares between two token footprints ({x, y, width, height}, width/height in grid squares). */
export function footprintSquares(a, b, gridSize) {
    const axis = (start, size, otherStart, otherSize) => {
        const from = Math.round(start / gridSize), to = Math.round(otherStart / gridSize);
        const gap = Math.max(to - (from + size), from - (to + otherSize));
        return gap >= 0 ? gap + 1 : 0;
    };
    // (A Tiny creature's half-square token is measured from the square it's in, as PF2e measures it — not as half a square: a familiar's
    // 10-foot emanation reaches the creature two squares away.)
    const squares = size => Math.max(1, Math.round(Number(size) || 1));
    const dx = axis(a.x, squares(a.width), b.x, squares(b.width));
    const dy = axis(a.y, squares(a.height), b.y, squares(b.height));
    return Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2);
}

export function tokenDocumentDistance(a, b, { gridSize, gridDistance }) {
    return footprintSquares(a, b, gridSize) * gridDistance;
}

// (2026-12-20, Astra's Spell review 5: two tokens on different scenes or levels are never near — Infinity —, and height counts: the
// vertical gap between their spaces (a creature as tall as it's wide) joins the flat squares the way PF2e counts a third dimension.)
const levelOf = (doc) => doc?.level?.id ?? doc?.level ?? doc?._source?.level ?? null;
export function verticalSquares(a, b, gridDistance) {
    const height = (doc) => Math.max(1, Math.round(Number(doc?.width) || 1)) * gridDistance;
    const low = (Number(a?.elevation) || 0) <= (Number(b?.elevation) || 0) ? a : b;
    const high = low === a ? b : a;
    const gap = Math.max(0, (Number(high?.elevation) || 0) - ((Number(low?.elevation) || 0) + height(low)));
    return gap > 0 ? Math.ceil(gap / gridDistance - 1e-9) : 0;
}
export function tokenDocumentDistance3d(a, b, { gridSize, gridDistance }) {
    if (a?.parent && b?.parent && a.parent.id !== b.parent.id) return Infinity;
    if (levelOf(a) && levelOf(b) && levelOf(a) !== levelOf(b)) return Infinity;
    const flat = footprintSquares(a, b, gridSize);
    const up = verticalSquares(a, b, gridDistance);
    return (Math.max(flat, up) + Math.floor(Math.min(flat, up) / 2)) * gridDistance;
}

/** Foundry wrapper: distance in feet between two tokens or token documents, on their own scene's grid. */
export function tokenDistance(a, b) {
    const docA = a?.document ?? a, docB = b?.document ?? b;
    const scene = docA?.parent ?? docB?.parent ?? canvas.scene;
    const gridSize = Number(scene?.grid?.size) || canvas.grid.size;
    const gridDistance = Number(scene?.grid?.distance) || canvas.dimensions.distance;
    return tokenDocumentDistance3d(docA, docB, { gridSize, gridDistance });
}
