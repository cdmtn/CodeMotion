const scales = new WeakMap();
let bound = false;

function activeImage() {
    return document.querySelector(".code-inner__wrapper .code.active-pane .code-image-view img");
}

function isTypingTarget(target) {
    return !!target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const img = activeImage();
    if (!img) return;
    if (isTypingTarget(e.target) && !img.closest(".code").contains(e.target)) return;

    let scale = scales.get(img) ?? 1;

    if (e.key === "+" || e.key === "=") {
        scale = Math.min(scale * 1.25, 10);
    } else if (e.key === "-" || e.key === "_") {
        scale = Math.max(scale * 0.8, 0.1);
    } else if (e.key === "0") {
        scale = 1;
    } else {
        return;
    }

    e.preventDefault();
    scales.set(img, scale);
    img.style.transform = `scale(${scale})`;
}

export function bindImageZoomHandlers() {
    if (bound) return;
    bound = true;
    window.addEventListener("keydown", onKeyDown);
}
