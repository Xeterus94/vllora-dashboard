// The hub shares the portal's design tokens but not its components' styles: the
// two pages have separate entries, so the stylesheet is imported by the hub too
// (Vite emits one shared CSS bundle, referenced by both HTML files).
import '../index.css';
export const hubStylesLoaded = true;
