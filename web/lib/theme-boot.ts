/** localStorage key for the colour theme choice ("light" or "dark"; absent means match the system). */
export const THEME_KEY = "theme";

/**
 * Runs in <head> (app/layout.tsx) before the body is painted: applies a saved Light or Dark choice, so a
 * page never flashes the other theme while it loads. Kept out of components/theme.tsx because a server
 * component cannot read a plain value exported from a "use client" module.
 */
export const THEME_BOOT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}`;
