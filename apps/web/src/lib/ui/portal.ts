// Déplace un élément sous <body> : les panneaux en position fixe échappent
// ainsi aux transformations des écrans (transitions) et passent au-dessus
// de la navigation.
export function portal(node: HTMLElement) {
  document.body.appendChild(node);
  return {
    destroy() {
      node.remove();
    },
  };
}
