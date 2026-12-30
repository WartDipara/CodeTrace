export const $ = (s) => document.getElementById(s);
export function el(tag, cls = '', text = '') {
  const a = document.createElement(tag);
  if (cls) a.className = cls;
  if (text) a.textContent = text;
  return a;
}
export const style = {
  interface: ['braces', '#50dfb5'],
  enum: ['list-ordered', '#ffba62'],
  enumValue: ['list-plus', '#ffd281'],
  signature: ['code', '#65dcb8'],
  workspace: ['network', '#55d9c3'],
  folder: ['folder', '#e7bd76'],
  file: ['file', '#96a6bc'],
  go: ['file-code', '#65ccdd'],
  proto: ['file-code', '#b3a4fa'],
  project: ['boxes', '#65d7bf'],
  scene: ['clapperboard', '#69cdb4'],
  sceneRoot: ['clapperboard', '#69cdb4'],
  prefab: ['box', '#7bbafc'],
  node: ['square-dashed', '#84bafa'],
  component: ['component', '#8abefa'],
  class: ['braces', '#84bafa'],
  struct: ['boxes', '#6dcde7'],
  script: ['file-code-2', '#85bdf9'],
  type: ['shapes', '#a4aeec'],
  field: ['variable', '#91cfcb'],
  method: ['square-function', '#c4a4fc'],
  function: ['square-function', '#b59ff9'],
  callback: ['corner-down-right', '#c1a1fb'],
  event: ['radio', '#f591b4'],
  asset: ['file', '#97a8bd'],
};
export function position(e, p) {
  e.style.left = p.x - p.w / 2 + 'px';
  e.style.top = p.y - p.h / 2 + 'px';
  e.style.width = p.w + 'px';
  e.style.height = p.h + 'px';
}
