// Common message dispatcher; each brain owns its tactical memory and reset logic.
function installBrainWorker() {
  'use strict';
  const brain = self.brain;
  if (!brain || typeof brain.decide !== 'function' || typeof brain.reset !== 'function') {
    throw Error('Brain 必須提供 self.brain = { decide, reset }');
  }
  self.onmessage = event => {
    const m = event.data;
    try {
      if (m.type === 'reset') { brain.reset(); return; }
      if (m.type !== 'decide') return;
      self.postMessage({id:m.id, wish:brain.decide(m.observation,m.dt)});
    } catch(e) { self.postMessage({id:m.id,error:String(e)}); }
  };
}
