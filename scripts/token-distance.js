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

// (2026-12-20, Astra's Spell review 5 and batch 10: two tokens on different scenes or levels are never near — Infinity —, and height counts
// as PF2e 8.6.1 counts it: each creature's vertical span (its elevation up to its height, actor.dimensions.height, else its width); spans
// that overlap are 0 squares apart, else the gap between them plus one square; then the three axes together, PF2e's way (the smallest
// two-and-a-half-diagonal, the middle one-and-a-half, the rest straight).
const levelOf = (doc) => doc?.level?.id ?? doc?.level ?? doc?._source?.level ?? null;
const heightOf = (doc, gridDistance) => Number(doc?.actor?.dimensions?.height) || Math.max(1, Math.round(Number(doc?.width) || 1)) * gridDistance;
export function verticalSquares(a, b, gridDistance) {
    const bottomA = Number(a?.elevation) || 0, bottomB = Number(b?.elevation) || 0;
    if (bottomA === bottomB) return 0;
    const topA = bottomA + heightOf(a, gridDistance), topB = bottomB + heightOf(b, gridDistance);
    if (topB > bottomA && bottomB < topA) return 0;
    const gap = Math.max(bottomA - topB, bottomB - topA, 0);
    return Math.ceil(gap / gridDistance - 1e-9) + 1;
}
function axisSquares(start, size, otherStart, otherSize, gridSize) {
    const from = Math.round(start / gridSize), to = Math.round(otherStart / gridSize);
    const gap = Math.max(to - (from + size), from - (to + otherSize));
    return gap >= 0 ? gap + 1 : 0;
}
export function tokenDocumentDistance3d(a, b, { gridSize, gridDistance }) {
    if (a?.parent && b?.parent && a.parent.id !== b.parent.id) return Infinity;
    if (levelOf(a) && levelOf(b) && levelOf(a) !== levelOf(b)) return Infinity;
    const up = verticalSquares(a, b, gridDistance);
    if (!up) return footprintSquares(a, b, gridSize) * gridDistance;
    const squares = (size) => Math.max(1, Math.round(Number(size) || 1));
    const [low, mid, high] = [axisSquares(a.x, squares(a.width), b.x, squares(b.width), gridSize), axisSquares(a.y, squares(a.height), b.y, squares(b.height), gridSize), up].sort((x, y) => x - y);
    return Math.floor(low * 1.75 + (mid - low) * 1.5 + (high - mid)) * gridDistance;
}

/** Foundry wrapper: distance in feet between two tokens or token documents, on their own scene's grid. */
export function tokenDistance(a, b) {
    const docA = a?.document ?? a, docB = b?.document ?? b;
    const scene = docA?.parent ?? docB?.parent ?? canvas.scene;
    const gridSize = Number(scene?.grid?.size) || canvas.grid.size;
    const gridDistance = Number(scene?.grid?.distance) || canvas.dimensions.distance;
    return tokenDocumentDistance3d(docA, docB, { gridSize, gridDistance });
}
