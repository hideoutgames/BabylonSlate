// Bundled into tools.js (see README.md): the accessible name and description the audit reads, and axe-core.
import { computeAccessibleDescription, computeAccessibleName } from "dom-accessibility-api";
import axe from "axe-core";
window.__name = computeAccessibleName;
window.__desc = computeAccessibleDescription;
window.axe = axe;
