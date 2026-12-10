/**
 * Scoped styles for the plugin-owned UI shell.
 * No Obsidian workspace, modal, body or note-root selectors are allowed here.
 */
import { UI_CSS_VARIABLES, UI_ROOT_CLASS } from "./tokens";

const ROOT = `.${UI_ROOT_CLASS}`;

function buildVariableRule(): string {
	const declarations = Object.entries(UI_CSS_VARIABLES)
		.map(([name, value]) => `${name}:${value};`)
		.join("");
	return `${ROOT}{${declarations}}`;
}

/** Build the fixed AMOLED UI stylesheet under the ESDS-owned root only. */
export function buildUiStylesheet(): string {
	return [
		buildVariableRule(),
		`${ROOT}{container-name:esds-ui;container-type:inline-size;color:var(--esds-ui-text);background:var(--esds-ui-bg);font-family:var(--esds-ui-font-family);font-size:var(--esds-ui-font-size-body);color-scheme:dark;}`,
		`${ROOT} *{box-sizing:border-box;}`,
		`${ROOT} .esds-ui-button{display:inline-flex;align-items:center;justify-content:center;gap:var(--esds-ui-space-2);min-width:var(--esds-ui-target-min);min-height:var(--esds-ui-target-min);padding:var(--esds-ui-space-2) var(--esds-ui-space-4);border:1px solid var(--esds-ui-outline-accessible);border-radius:var(--esds-ui-radius-medium);background:var(--esds-ui-surface-2);color:var(--esds-ui-text);font:inherit;cursor:pointer;}`,
		`${ROOT} .esds-ui-button:hover:not(:disabled){background:var(--esds-ui-surface-3);}`,
		`${ROOT} .esds-ui-button:disabled{border-color:var(--esds-ui-outline);color:var(--esds-ui-text-muted);cursor:not-allowed;opacity:var(--esds-ui-disabled-opacity);}`,
		`${ROOT} .esds-ui-button:focus-visible,${ROOT} .esds-ui-input:focus-visible,${ROOT} .esds-ui-focusable:focus-visible{outline:var(--esds-ui-focus-width) solid var(--esds-ui-focus);outline-offset:var(--esds-ui-focus-offset);}`,
		`${ROOT} .esds-ui-card{min-width:0;padding:var(--esds-ui-space-4);border:1px solid var(--esds-ui-outline);border-radius:var(--esds-ui-radius-card);background:var(--esds-ui-surface-1);color:var(--esds-ui-text);}`,
		`${ROOT} .esds-ui-card-title{margin:0 0 var(--esds-ui-space-2);font-size:var(--esds-ui-font-size-title);font-weight:600;}`,
		`${ROOT} .esds-ui-card-description,${ROOT} .esds-ui-field-description{margin:0;color:var(--esds-ui-text-secondary);}`,
		`${ROOT} .esds-ui-selected{border:2px solid var(--esds-ui-outline-accessible);background:var(--esds-ui-selected-surface);}`,
		`${ROOT} .esds-ui-field{display:grid;gap:var(--esds-ui-space-2);min-width:0;}`,
		`${ROOT} .esds-ui-label{color:var(--esds-ui-text);font-weight:500;}`,
		`${ROOT} .esds-ui-field-error{margin:0;padding-inline-start:var(--esds-ui-space-3);border-inline-start:2px solid var(--esds-ui-outline-accessible);font-weight:600;}`,
		`${ROOT} .esds-ui-input{display:block;width:100%;min-height:var(--esds-ui-target-min);padding:var(--esds-ui-space-2) var(--esds-ui-space-3);border:1px solid var(--esds-ui-outline-accessible);border-radius:var(--esds-ui-radius-medium);background:var(--esds-ui-surface-2);color:var(--esds-ui-text);font:inherit;}`,
		`${ROOT} .esds-ui-input::placeholder{color:var(--esds-ui-text-muted);opacity:1;}`,
		`${ROOT} .esds-ui-input[aria-invalid="true"]{border-width:2px;}`,
		`${ROOT} .esds-ui-checkbox{display:inline-flex;align-items:center;gap:var(--esds-ui-space-3);min-height:var(--esds-ui-target-min);cursor:pointer;}`,
		`${ROOT} .esds-ui-checkbox input{width:1.125rem;height:1.125rem;accent-color:var(--esds-ui-accent-violet);}`,
		`${ROOT} .esds-ui-message{padding:var(--esds-ui-space-3) var(--esds-ui-space-4);border:1px solid var(--esds-ui-outline-accessible);border-radius:var(--esds-ui-radius-medium);background:var(--esds-ui-surface-1);color:var(--esds-ui-text);}`,
		`${ROOT} .esds-ui-dialog{width:min(36rem,calc(100% - 2rem));max-width:calc(100% - 2rem);max-height:min(80vh,48rem);padding:0;border:1px solid var(--esds-ui-outline-accessible);border-radius:var(--esds-ui-radius-large);background:var(--esds-ui-surface-2);color:var(--esds-ui-text);}`,
		`${ROOT} .esds-ui-dialog::backdrop{background:rgba(0,0,0,0.72);}`,
		`${ROOT} .esds-ui-dialog-header{padding:var(--esds-ui-space-5) var(--esds-ui-space-5) var(--esds-ui-space-3);}`,
		`${ROOT} .esds-ui-dialog-title{margin:0;font-size:var(--esds-ui-font-size-title);font-weight:600;}`,
		`${ROOT} .esds-ui-dialog-description{margin:var(--esds-ui-space-2) 0 0;color:var(--esds-ui-text-secondary);}`,
		`${ROOT} .esds-ui-dialog-content{max-height:60vh;padding:var(--esds-ui-space-4) var(--esds-ui-space-5);overflow:auto;}`,
		`${ROOT} .esds-ui-dialog-footer{display:flex;justify-content:flex-end;gap:var(--esds-ui-space-3);padding:var(--esds-ui-space-3) var(--esds-ui-space-5) var(--esds-ui-space-5);}`,
		`${ROOT} .esds-ui-responsive-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--esds-ui-card-min-width)),1fr));gap:var(--esds-ui-space-4);}`,
		`${ROOT} .esds-catalog-items{min-width:0;}`
		`${ROOT} .esds-catalog-items[data-layout="grid"]{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--esds-ui-card-min-width)),1fr));align-items:stretch;gap:var(--esds-ui-space-4);}`
		`${ROOT} .esds-catalog-items[data-layout="list"]{display:flex;flex-direction:column;gap:var(--esds-ui-space-3);}`
		`${ROOT} .esds-catalog-items .esds-group-header{grid-column:1/-1;}`
		`${ROOT} .esds-catalog-items[data-density="large"] .esds-ui-card{min-height:12rem;padding:var(--esds-ui-space-6);}`
		`${ROOT} .esds-catalog-items[data-density="comfortable"] .esds-ui-card{min-height:8rem;padding:var(--esds-ui-space-4);}`
		`${ROOT} .esds-catalog-items[data-density="compact"] .esds-ui-card{min-height:5rem;padding:var(--esds-ui-space-2) var(--esds-ui-space-3);}`
		`${ROOT} .esds-bottom-nav{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-items:stretch;gap:var(--esds-ui-space-1);padding:var(--esds-ui-space-2);padding-bottom:calc(var(--esds-ui-space-2) + env(safe-area-inset-bottom,0px));border-top:1px solid var(--esds-ui-outline);background:var(--esds-ui-surface-1);}`
		`${ROOT} .esds-bottom-nav-item{display:flex;min-width:0;min-height:var(--esds-ui-target-min);align-items:center;justify-content:center;padding:var(--esds-ui-space-2) var(--esds-ui-space-1);border:1px solid transparent;border-radius:var(--esds-ui-radius-medium);background:transparent;color:var(--esds-ui-text-secondary);font:inherit;font-size:var(--esds-ui-font-size-metadata);text-align:center;overflow-wrap:anywhere;}`
		`${ROOT} .esds-bottom-nav-item.is-active{border-color:var(--esds-ui-outline-accessible);background:var(--esds-ui-selected-surface);color:var(--esds-ui-accent-cyan);font-weight:600;}`
		`${ROOT} .esds-bottom-nav-item:focus-visible{outline:var(--esds-ui-focus-width) solid var(--esds-ui-focus);outline-offset:var(--esds-ui-focus-offset);}`
		`${ROOT} .esds-ui-muted{color:var(--esds-ui-text-secondary);}`,
		`@container esds-ui (max-width:479px){${ROOT} .esds-ui-responsive-grid{grid-template-columns:minmax(0,1fr);}${ROOT} .esds-ui-dialog{position:fixed;inset:auto 0 0;width:100%;max-width:100%;max-height:85vh;margin:0;border-radius:var(--esds-ui-radius-large) var(--esds-ui-radius-large) 0 0;border-bottom:0;}${ROOT} .esds-ui-dialog-footer{padding-bottom:calc(var(--esds-ui-space-5) + env(safe-area-inset-bottom, 0px));}}`,
		`@container esds-ui (min-width:480px) and (max-width:899px){${ROOT} .esds-ui-responsive-grid{grid-template-columns:repeat(2,minmax(0,1fr));}}`,
		`@media (prefers-reduced-motion:reduce){${ROOT} *,${ROOT} *::before,${ROOT} *::after{scroll-behavior:auto!important;animation-duration:0.01ms!important;transition-duration:0.01ms!important;}}`,
		/* Neon / cyberpunk enhancements — glow borders, depth, accent states */
		`${ROOT} .esds-ui-card{box-shadow:0 0 0 1px rgba(0,240,255,0.08),0 8px 24px rgba(0,0,0,0.45);background:linear-gradient(145deg,var(--esds-ui-surface-1) 0%,var(--esds-ui-surface-2) 100%);}`,
		`${ROOT} .esds-ui-card:hover{border-color:var(--esds-ui-accent-cyan);box-shadow:0 0 12px rgba(0,240,255,0.25),0 8px 28px rgba(0,0,0,0.5);}`,
		`${ROOT} .esds-ui-selected{border-color:var(--esds-ui-accent-cyan);box-shadow:0 0 16px rgba(0,240,255,0.35);}`,
		`${ROOT} .esds-ui-button{border-color:var(--esds-ui-accent-blue);background:linear-gradient(180deg,var(--esds-ui-surface-3) 0%,var(--esds-ui-surface-2) 100%);transition:border-color var(--esds-ui-motion-fast),box-shadow var(--esds-ui-motion-fast);}`,
		`${ROOT} .esds-ui-button:hover:not(:disabled){border-color:var(--esds-ui-accent-cyan);box-shadow:0 0 10px rgba(0,240,255,0.3);background:var(--esds-ui-surface-3);}`,
		`${ROOT} .esds-ui-button:focus-visible{box-shadow:0 0 0 2px var(--esds-ui-bg),0 0 0 4px var(--esds-ui-focus);}`,
		`${ROOT} .esds-ui-icon-button{min-width:var(--esds-ui-target-min);min-height:var(--esds-ui-target-min);padding:var(--esds-ui-space-2);}`,
		`${ROOT} .esds-ui-input{border-color:var(--esds-ui-accent-blue);box-shadow:inset 0 0 0 1px rgba(61,143,217,0.15);}`,
		`${ROOT} .esds-ui-input:focus{border-color:var(--esds-ui-accent-cyan);box-shadow:0 0 8px rgba(0,240,255,0.25);}`,
		`${ROOT} .esds-ui-dialog{border-color:var(--esds-ui-accent-violet);box-shadow:0 0 24px rgba(178,75,255,0.2),0 16px 48px rgba(0,0,0,0.6);}`,
		`${ROOT} .esds-ui-message{border-color:var(--esds-ui-accent-cyan);}`,
		/* Gallery shell + Samsung-style bottom navigation */
		`${ROOT}.esds-gallery-shell,.esds-gallery-shell{display:flex;flex-direction:column;min-height:100%;height:100%;background:var(--esds-ui-bg);}`,
		`.esds-gallery-content{flex:1 1 auto;overflow:auto;padding:var(--esds-ui-space-3);padding-bottom:calc(4.5rem + env(safe-area-inset-bottom,0px));}`,
		`.esds-bottom-nav{position:sticky;bottom:0;z-index:20;display:flex;justify-content:space-around;align-items:stretch;gap:0;min-height:3.5rem;padding:0.25rem 0 calc(0.25rem + env(safe-area-inset-bottom,0px));border-top:1px solid var(--esds-ui-outline-accessible);background:linear-gradient(180deg,var(--esds-ui-surface-2) 0%,var(--esds-ui-surface-1) 100%);box-shadow:0 -4px 16px rgba(0,0,0,0.35);}`,
		`.esds-bottom-nav-item{flex:1 1 0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.125rem;min-height:3rem;min-width:0;padding:0.35rem 0.25rem;border:0;border-radius:0;background:transparent;color:var(--esds-ui-text-secondary);font:inherit;font-size:0.7rem;font-weight:500;line-height:1.15;cursor:pointer;}`,
		`.esds-bottom-nav-item.is-active{color:var(--esds-ui-accent-cyan);text-shadow:0 0 8px rgba(0,240,255,0.35);}`,
		`.esds-bottom-nav-item:focus-visible{outline:2px solid var(--esds-ui-focus);outline-offset:-2px;}`,
		/* Larger library card previews (~3x previous visual area) */
		`${ROOT} .esds-ui-card[data-esds-item-id]{min-height:12rem;}`,
		`${ROOT} .esds-ui-preview-surface{min-height:9rem;border-radius:var(--esds-ui-radius-medium);overflow:hidden;}`,
		`${ROOT} .esds-ui-preview-swatch{min-height:2.5rem;flex:1 1 20%;}`,
		`.esds-category-strip{display:flex;flex-wrap:nowrap;gap:0.4rem;overflow-x:auto;padding:0.35rem 0 0.6rem;-webkit-overflow-scrolling:touch;scrollbar-width:thin;}`,
		`.esds-category-strip-wrap{display:flex;align-items:center;gap:0.25rem;min-width:0;}`,
		`.esds-category-strip-wrap .esds-category-strip{flex:1 1 auto;min-width:0;}`,
		`.esds-strip-scroll-btn{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;min-height:var(--esds-ui-target-min);min-width:var(--esds-ui-target-min);padding:0;border:1px solid var(--esds-ui-outline-accessible);border-radius:999px;background:var(--esds-ui-surface-2);color:var(--esds-ui-text-secondary);font:inherit;font-size:1.1rem;line-height:1;cursor:pointer;}`,
		`.esds-strip-scroll-btn:disabled{opacity:0.35;cursor:default;border-color:var(--esds-ui-outline);}`,
		`.esds-strip-scroll-btn:not(:disabled):hover{border-color:var(--esds-ui-accent-cyan);color:var(--esds-ui-accent-cyan);}`,
		`.esds-empty-state{display:flex;flex-direction:column;align-items:center;gap:0.5rem;padding:2rem 1rem;margin:0.5rem 0;border:1px dashed var(--esds-ui-outline);border-radius:var(--esds-ui-radius-card);background:var(--esds-ui-surface-1);text-align:center;}`,
		`.esds-empty-illustration{display:flex;align-items:flex-end;gap:0.35rem;height:3.5rem;}`,
		`.esds-empty-swatch{display:block;width:1.75rem;border-radius:var(--esds-ui-radius-medium);}`,
		`.esds-empty-swatch-a{height:1.4rem;background:var(--esds-ui-surface-3);border:1px solid var(--esds-ui-outline);}`,
		`.esds-empty-swatch-b{height:2.4rem;background:linear-gradient(160deg,rgba(0,240,255,0.25),rgba(178,75,255,0.3));border:1px solid var(--esds-ui-outline);}`,
		`.esds-empty-swatch-c{height:1.9rem;background:var(--esds-ui-surface-3);border:1px solid var(--esds-ui-outline);}`,
		`.esds-empty-text{font-weight:600;color:var(--esds-ui-text);}`,
		`.esds-empty-hint{font-size:0.8125rem;color:var(--esds-ui-text-secondary);}`,
		`.esds-category-chip{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;min-height:var(--esds-ui-target-min);min-width:var(--esds-ui-target-min);padding:0.35rem 0.85rem;border:1px solid var(--esds-ui-outline-accessible);border-radius:999px;background:var(--esds-ui-surface-2);color:var(--esds-ui-text-secondary);font:inherit;font-size:0.8125rem;cursor:pointer;}`,
		`.esds-category-chip.is-active{border-color:var(--esds-ui-accent-cyan);color:var(--esds-ui-accent-cyan);box-shadow:0 0 8px rgba(0,240,255,0.25);}`,
		`${ROOT}[data-esds-density="compact"] .esds-category-chip{min-height:2.5rem;padding:0.25rem 0.65rem;font-size:0.75rem;}`,
		`${ROOT}[data-esds-density="large"] .esds-category-chip{min-height:3.25rem;padding:0.45rem 1rem;font-size:0.875rem;}`,
		`.esds-view-toolbar{display:flex;flex-wrap:wrap;align-items:flex-end;gap:0.4rem;padding:0.25rem 0 0.5rem;}`,
		`.esds-albums-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(9rem,1fr));gap:0.75rem;padding:0.5rem 0 1rem;}`,
		`.esds-album-card{display:flex;flex-direction:column;gap:0.35rem;min-height:11rem;padding:0.5rem;border:1px solid var(--esds-ui-outline);border-radius:var(--esds-ui-radius-card);background:linear-gradient(160deg,var(--esds-ui-surface-2),var(--esds-ui-surface-1));cursor:pointer;}`,
		`.esds-album-card:hover{border-color:var(--esds-ui-accent-cyan);box-shadow:0 0 12px rgba(0,240,255,0.2);}`,
		`.esds-album-cover{flex:1 1 auto;min-height:6.5rem;border-radius:var(--esds-ui-radius-medium);background:linear-gradient(135deg,rgba(0,240,255,0.15),rgba(178,75,255,0.2));display:flex;align-items:center;justify-content:center;color:var(--esds-ui-text-muted);font-size:1.25rem;}`,
		`.esds-album-cover.is-empty{background:var(--esds-ui-surface-3);}`,
		`.esds-album-title{font-weight:600;font-size:0.875rem;color:var(--esds-ui-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}`,
		`.esds-album-meta{font-size:0.75rem;color:var(--esds-ui-text-secondary);}`,
		`.esds-cover-canvas{display:grid;grid-template-columns:repeat(4,1fr);grid-template-rows:repeat(3,1fr);gap:2px;width:100%;height:100%;min-height:6rem;}`,
		`.esds-cover-cell{display:block;min-height:1.4rem;border-radius:2px;}`,
		`.esds-cover-swatches{display:grid;grid-template-columns:repeat(3,1fr);gap:2px;width:100%;height:100%;min-height:6rem;}`,
		`.esds-cover-swatch{display:block;min-height:1.8rem;border-radius:2px;}`,
		`.esds-category-strip{overflow-x:auto;flex-wrap:nowrap;max-width:100%;}`,
		`.esds-delete-disposition{display:flex;flex-direction:column;gap:0.35rem;width:100%;margin-top:0.35rem;padding:0.4rem;border:1px solid var(--esds-ui-accent-magenta);border-radius:var(--esds-ui-radius-medium);background:var(--esds-ui-surface-2);}`,
		`.esds-bulk-bar{display:flex;flex-wrap:wrap;gap:0.4rem;padding:0.5rem 0;position:sticky;top:0;z-index:5;background:var(--esds-ui-bg);}`,
		`.esds-group-header{margin:0.85rem 0 0.35rem;padding:0.25rem 0.15rem;font-size:0.8rem;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:var(--esds-ui-accent-cyan);border-bottom:1px solid var(--esds-ui-outline);}`,
		`.esds-album-actions{display:flex;flex-wrap:wrap;gap:0.25rem;margin-top:0.35rem;}`,
		`.esds-album-card[data-esds-pinned="true"]{border-color:var(--esds-ui-accent-violet);box-shadow:0 0 14px rgba(178,75,255,0.25);}`,
		`.esds-album-card[data-esds-hidden="true"]{opacity:0.55;}`,
		`${ROOT}[data-esds-density="large"] .esds-ui-card[data-esds-item-id]{min-height:16rem;}`,
		`${ROOT}[data-esds-density="compact"] .esds-ui-card[data-esds-item-id]{min-height:8rem;}`,
		`.esds-large-preview{width:100%;max-width:100%;min-height:14rem;margin:0.5rem 0 1rem;padding:1rem;border:1px solid var(--esds-ui-accent-violet);border-radius:var(--esds-ui-radius-large);background:linear-gradient(160deg,var(--esds-ui-surface-1),var(--esds-ui-surface-3));box-shadow:0 0 20px rgba(178,75,255,0.15);}`,
		`.esds-large-preview-sample{font-size:1rem;line-height:1.55;color:var(--esds-ui-text);}`,
		`.esds-bg-preview-host{background-color:var(--esds-bg-fallback);background-image:var(--esds-bg-images);background-blend-mode:var(--esds-bg-blend-modes,normal);background-size:cover;background-repeat:no-repeat;min-height:6rem;}`,
		`.esds-role-preview-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(4.5rem,1fr));gap:0.35rem;width:100%;}`,
		`.esds-role-preview-grid > span{padding:0.25rem 0.35rem;border-radius:4px;background:rgba(255,255,255,0.04);font-size:0.75rem;text-align:center;}`,
		`.esds-large-preview-sample .st-le{color:var(--esds-ui-accent-cyan);font-weight:600;}`,
		`.esds-large-preview-sample .st-fo{color:var(--esds-ui-accent-magenta);}`,
		`.esds-large-preview-sample .st-te{color:var(--esds-ui-accent-violet);font-weight:600;}`,
		`.esds-large-preview-sample .st-de{color:var(--esds-ui-text-secondary);}`,
		`.esds-large-preview-sample .st-ex{color:var(--esds-ui-accent-cyan);}`,
		`.esds-large-preview-sample .st-wa{color:#ffb428;}`,
		`.esds-large-preview-sample .st-qu{color:var(--esds-ui-accent-violet);}`,
		`.esds-large-preview-sample .st-su{color:var(--esds-ui-accent-blue);}`,
		`.esds-large-preview-background{min-height:12rem;display:flex;align-items:flex-end;padding:1rem;border-radius:var(--esds-ui-radius-medium);background:linear-gradient(145deg,rgba(0,240,255,0.2),rgba(178,75,255,0.35),rgba(5,5,16,0.9));}`,
		`${ROOT} .esds-ui-metadata-editor{display:grid;grid-template-columns:minmax(0,1fr);gap:0.65rem;margin-top:0.75rem;padding:0.85rem;border:1px solid var(--esds-ui-outline);border-radius:var(--esds-ui-radius-medium);background:var(--esds-ui-surface-2);}`,
		`${ROOT} .esds-ui-metadata-editor .esds-ui-field{width:100%;min-width:0;}`,
		`${ROOT} .esds-ui-metadata-editor input{width:100%;max-width:100%;}`,
	].join("");
}
