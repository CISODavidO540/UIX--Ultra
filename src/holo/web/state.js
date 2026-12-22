// The overlay, the server and the agent all rebuild the design from the same event log with this one function.
export const PROPS = ['text', 'size', 'space', 'corners', 'color', 'background', 'hidden', 'order'];
export const UNDOABLE = ['agent', 'edit', 'draw', 'delete', 'tweak', 'pick'];

export function fold(log) {
  const gone = new Set(log.filter((e) => e.kind === 'undo').map((e) => e.of));
  const live = log.filter((e) => !gone.has(e.id));
  const blocks = new Map();
  let size = null, target = '';
  for (const e of live) {
    const b = blocks.get(e.block);
    if (e.kind === 'size') size = { w: e.w, h: e.h };
    if (e.target) target = e.target;
    if (e.kind === 'agent') {
      for (const id of e.remove || []) blocks.delete(id);
      for (const n of e.blocks || []) {
        const fresh = n.html != null || n.options; // new content: hand edits belonged to the old one
        blocks.set(n.id, { x: 80, y: 80, w: 480, h: 320, tweaks: [], pick: 0, ...blocks.get(n.id), ...n, ...(fresh ? { v: e.id, tweaks: [], pick: 0 } : {}), ...(n.html != null && !n.options ? { options: null } : {}) });
      }
    }
    if (e.kind === 'draw') blocks.set(`sketch${e.id}`, { id: `sketch${e.id}`, ...e.rect, label: e.label, tweaks: [], pick: 0 });
    if (!b) continue;
    if (e.kind === 'edit') blocks.set(e.block, { ...b, ...e.rect });
    if (e.kind === 'pick') blocks.set(e.block, { ...b, pick: e.option, tweaks: [] });
    if (e.kind === 'tweak') blocks.set(e.block, { ...b, tweaks: [...b.tweaks, { el: e.el, prop: e.prop, value: e.value }] });
    if (e.kind === 'delete') blocks.delete(e.block);
  }
  return { blocks, live, gone, size, target };
}

export const htmlOf = (b) => (b.options ? b.options[b.pick]?.html : b.html) ?? '';
