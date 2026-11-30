const layerBehaviors = new Map([
  ["Momentary Layer", "hold"],
  ["Layer-Tap", "hold-tap"],
  ["Toggle Layer", "toggle"],
  ["To Layer", "switch"],
]);
const MAX_STEPS = 4;
const MAX_STATES = 128;

export async function findUnlockRoutes(layers, unlockLayers, keyCount, behaviors, readBinding, isCurrent) {
  const baseIndex = layers.findIndex(layer => layer.id === 0);
  const routes = new Map();
  if (baseIndex === -1 || !unlockLayers.length) return routes;

  const order = layers.slice(baseIndex).map(layer => layer.id).reverse();
  const available = new Set(order);
  const targets = unlockLayers.filter(layer => available.has(layer.id));
  const queue = [{ active: 1, held: [], steps: [] }];
  const visited = new Set(["1:"]);
  const isActive = (state, layer) => (state.active & (1 << layer)) !== 0;

  async function effectiveBinding(state, position) {
    for (const layer of order) {
      if (!isActive(state, layer) || !isCurrent()) continue;
      const binding = await readBinding(layer, position);
      const name = behaviors.get(binding.id)?.name;
      if (name !== "Transparent") return { layer, binding, name };
    }
    return {};
  }

  for (let index = 0; index < queue.length && isCurrent(); ++index) {
    const state = queue[index];
    for (const { id, positions } of targets) {
      if (!isActive(state, id) || routes.has(id)) continue;
      const reachable = new Set();
      for (const position of positions) {
        if (state.held.includes(position)) continue;
        // At the starting layer there is no higher active binding to mask the unlock key.
        if (!state.steps.length || (await effectiveBinding(state, position)).layer === id) {
          reachable.add(position);
        }
      }
      if (reachable.size) routes.set(id, { steps: state.steps, positions: reachable });
    }
    if (routes.size === targets.length) break;
    if (state.steps.length >= MAX_STEPS || queue.length >= MAX_STATES) continue;

    for (let position = 0; position < keyCount && isCurrent(); ++position) {
      if (state.held.includes(position)) continue;
      const { binding, name } = await effectiveBinding(state, position);
      const action = layerBehaviors.get(name);
      const target = binding?.parameters[0];
      if (!action || !available.has(target)) continue;
      const bit = 1 << target;
      const hold = action === "hold" || action === "hold-tap";
      const active = action === "switch" ? 1 | bit :
        action === "toggle" && target !== 0 ? state.active ^ bit : state.active | bit;
      if (active === state.active) continue;
      const held = hold ? [...state.held, position].sort((a, b) => a - b) : state.held;
      const key = `${active}:${held.join(",")}`;
      if (visited.has(key)) continue;
      visited.add(key);
      const step = { position, target, hold, tapUsage: action === "hold-tap" ? binding.parameters[1] : null };
      queue.push({ active, held, steps: [...state.steps, step] });
      if (queue.length >= MAX_STATES) break;
    }
  }
  return routes;
}
