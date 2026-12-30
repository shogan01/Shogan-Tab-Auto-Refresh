// Puts the saved look on the page before anything is drawn. A look only changes colours and layout, never how the timer works.
const LOOKS = { blades: "Blades", split: "Split", fuse: "Fuse", steel: "Steel" };
function useLook(name) {
  document.documentElement.dataset.look = Object.hasOwn(LOOKS, name) ? name : "split";
}
useLook(localStorage.getItem("look"));
