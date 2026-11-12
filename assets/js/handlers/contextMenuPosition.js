export function getContextMenuPosition({ clientX, clientY, menuWidth, menuHeight, viewportWidth, viewportHeight, zoom = 1, edgeGap = 8 }) {
    const scale = Number(zoom) > 0 ? Number(zoom) : 1;
    const x = clientX / scale;
    const y = clientY / scale;
    const width = viewportWidth / scale;
    const height = viewportHeight / scale;

    const place = (point, size, limit) => {
        if (point + size + edgeGap <= limit) return point;
        if (point - size >= edgeGap) return point - size;
        return Math.max(edgeGap, limit - size - edgeGap);
    };

    return {
        left: place(x, menuWidth, width),
        top: place(y, menuHeight, height),
    };
}

export function getContextMenuMaxHeight({ viewportHeight, zoom = 1, edgeGap = 8 }) {
    const scale = Number(zoom) > 0 ? Number(zoom) : 1;
    return Math.max(0, viewportHeight / scale - edgeGap * 2);
}

export function placeContextMenu(menu, clientX, clientY) {
    const zoom = getComputedStyle(document.body).zoom;
    menu.style.maxHeight = `${getContextMenuMaxHeight({ viewportHeight: window.innerHeight, zoom })}px`;

    const position = getContextMenuPosition({
        clientX,
        clientY,
        menuWidth: menu.offsetWidth,
        menuHeight: menu.offsetHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        zoom,
    });

    menu.style.left = `${position.left}px`;
    menu.style.top = `${position.top}px`;
}
