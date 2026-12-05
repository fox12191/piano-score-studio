const home = { x: 6, y: 12 };

export function floatingTools(workspace, toolbar, grip, changed) {
  let position = home;
  let drag;

  function clamp({ x, y }) {
    return {
      x: Math.min(Math.max(6, x), Math.max(6, workspace.clientWidth - toolbar.offsetWidth - 6)),
      y: Math.min(Math.max(6, y), Math.max(6, workspace.clientHeight - toolbar.offsetHeight - 6)),
    };
  }

  function render() {
    const { x, y } = clamp(position);
    toolbar.style.left = x + 'px';
    toolbar.style.top = y + 'px';
    if (!drag) workspace.toggleAttribute('data-toolbar-left', x <= 12);
  }

  function move(next) {
    position = clamp(next);
    render();
  }

  function reset() {
    move(home);
    changed(position);
  }

  grip.onpointerdown = (event) => {
    if (event.button !== 0 || drag) return;
    const { x, y } = clamp(position);
    drag = { id: event.pointerId, dx: event.clientX - x, dy: event.clientY - y };
    grip.setPointerCapture(event.pointerId);
    toolbar.classList.add('dragging');
  };
  grip.onpointermove = (event) => {
    if (drag?.id === event.pointerId) move({ x: event.clientX - drag.dx, y: event.clientY - drag.dy });
  };
  grip.onlostpointercapture = (event) => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    toolbar.classList.remove('dragging');
    render();
    changed(position);
  };
  grip.ondblclick = reset;
  grip.onkeydown = (event) => {
    const shifts = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = shifts[event.key];
    if (event.key !== 'Home' && !direction) return;
    event.preventDefault();
    if (!direction) return reset();
    const { x, y } = clamp(position);
    const step = event.shiftKey ? 32 : 8;
    move({ x: x + direction[0] * step, y: y + direction[1] * step });
    changed(position);
  };
  const observer = new ResizeObserver(render);
  observer.observe(workspace);
  observer.observe(toolbar);
  return (saved) => {
    position = Number.isFinite(saved?.x) && Number.isFinite(saved?.y) ? saved : home;
    render();
  };
}
