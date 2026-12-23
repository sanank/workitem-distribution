// Collapsible left nav (WI#013).
//
//   window ≥ 900px  navCollapsed false → full nav (icon + label); toggle collapses and saves true
//                   navCollapsed true  → icon rail; toggle expands and saves false
//   window < 900px  any                → icon rail; toggle opens the full nav as an overlay (not saved)
//
// <html> carries the state: .nav-rail (the nav shows as the icon rail) and .nav-open
// (the overlay is open). index.html sets .nav-rail before first paint so the layout
// does not jump; setupNav() keeps both classes in step from then on.

import { getSettings, setSetting } from "./settings.js";
import { iconSvg } from "./icons.js";

export const NARROW_QUERY = "(max-width: 899px)";

const root = document.documentElement;
let narrow;

/** Fill each nav link's (and the toggle's) icon slot from lib/icons.js. */
function fillIcons(nav) {
  for (const a of nav.querySelectorAll("a[data-icon]")) {
    a.querySelector(".nav-icon").innerHTML = iconSvg(a.dataset.icon, { size: 18 });
  }
}

/** Apply the current setting and window width to the page. */
function apply() {
  const nav = document.getElementById("sidenav");
  const toggle = document.getElementById("nav-toggle");
  if (!nav || !toggle) return;
  const collapsed = !!getSettings().navCollapsed;
  const rail = narrow.matches || collapsed;
  if (!narrow.matches) root.classList.remove("nav-open");
  const open = root.classList.contains("nav-open");
  root.classList.toggle("nav-rail", rail);

  // Labels are visually hidden in the rail, so each link shows its label as a tooltip
  const labelsHidden = rail && !open;
  for (const a of nav.querySelectorAll("a[data-icon]")) {
    if (labelsHidden) a.title = a.querySelector(".nav-label").textContent;
    else a.removeAttribute("title");
  }

  const expanded = narrow.matches ? open : !collapsed;
  const action = narrow.matches ? (open ? "Close navigation" : "Open navigation") : collapsed ? "Expand navigation" : "Collapse navigation";
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.setAttribute("aria-label", action);
  toggle.title = `${action} ([)`;
  toggle.querySelector(".nav-label").textContent = expanded ? "Collapse" : "Expand";
  toggle.querySelector(".nav-icon").innerHTML = iconSvg(expanded ? "collapse" : "expand", { size: 18 });
}

/** Toggle the nav: collapse/expand (saved) on wide windows, the overlay on narrow ones. */
export function toggleNav() {
  if (narrow.matches) {
    root.classList.toggle("nav-open");
    apply();
    if (root.classList.contains("nav-open")) {
      // Focus the first link of the visible group (the project or the home links)
      const first = [...document.querySelectorAll("#sidenav a[data-icon]")].find((a) => a.offsetParent !== null);
      if (first) first.focus();
    }
  } else {
    setSetting("navCollapsed", !getSettings().navCollapsed); // the connect-settings event re-applies
  }
}

/** Close the narrow-window overlay. Returns true if it was open. */
export function closeNavOverlay() {
  if (!root.classList.contains("nav-open")) return false;
  root.classList.remove("nav-open");
  apply();
  return true;
}

export function setupNav() {
  const nav = document.getElementById("sidenav");
  const toggle = document.getElementById("nav-toggle");
  if (!nav || !toggle) return;
  narrow = window.matchMedia(NARROW_QUERY);
  fillIcons(nav);
  apply();
  // Turn the width transition on only after the first layout, so the initial state never animates
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("nav-animate")));

  toggle.addEventListener("click", toggleNav);
  narrow.addEventListener("change", apply);
  window.addEventListener("connect-settings", apply);

  // The overlay closes on a link click or a click outside it
  nav.addEventListener("click", (e) => {
    if (e.target.closest("a")) closeNavOverlay();
  });
  document.addEventListener("click", (e) => {
    if (root.classList.contains("nav-open") && !nav.contains(e.target)) closeNavOverlay();
  });
}
