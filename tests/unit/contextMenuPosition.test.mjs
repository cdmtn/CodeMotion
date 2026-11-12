import test from "node:test";
import assert from "node:assert/strict";
import { getContextMenuPosition, getContextMenuMaxHeight } from "../../assets/js/handlers/contextMenuPosition.js";

const viewport = { viewportWidth: 1000, viewportHeight: 800, menuWidth: 200, menuHeight: 120 };

test("maps client coordinates into the body zoom coordinate system", () => {
    assert.deepEqual(getContextMenuPosition({
        ...viewport,
        clientX: 500,
        clientY: 300,
        zoom: 2,
    }), { left: 250, top: 150 });
});

test("opens up and to the left when there is no room below or to the right", () => {
    assert.deepEqual(getContextMenuPosition({
        ...viewport,
        clientX: 990,
        clientY: 790,
        zoom: 2,
    }), { left: 295, top: 275 });
});

test("opens upward for a tall menu near the bottom", () => {
    assert.deepEqual(getContextMenuPosition({
        ...viewport,
        menuHeight: 500,
        clientX: 100,
        clientY: 700,
    }), { left: 100, top: 200 });
});

test("pins to the edge when the menu fits neither below nor above", () => {
    assert.deepEqual(getContextMenuPosition({
        ...viewport,
        menuHeight: 600,
        clientX: 100,
        clientY: 400,
    }), { left: 100, top: 192 });
});

test("falls back to normal scale for invalid zoom values", () => {
    assert.deepEqual(getContextMenuPosition({
        ...viewport,
        clientX: 500,
        clientY: 300,
        zoom: 0,
    }), { left: 500, top: 300 });
});

test("limits menu height to the viewport minus the edge gaps", () => {
    assert.equal(getContextMenuMaxHeight({ viewportHeight: 800 }), 784);
    assert.equal(getContextMenuMaxHeight({ viewportHeight: 800, zoom: 2 }), 384);
});
