// lib/agent/panelState.ts
// Pure state for the Ari Assistant panel: open/closed, desktop width (clamped
// and persisted), and whether page context is attached.

export const PANEL_MIN_WIDTH = 320;
export const PANEL_MAX_WIDTH = 720;
export const PANEL_DEFAULT_WIDTH = 420;
export const PANEL_WIDTH_KEY = 'ari-panel-width';

export type PanelState = {
	open: boolean;
	width: number;
	/** The user removed the page context (until the page changes). */
	contextCleared: boolean;
};

export type PanelAction =
	| { type: 'open' }
	| { type: 'close' }
	| { type: 'toggle' }
	| { type: 'resize'; width: number; viewport?: number }
	| { type: 'clear_context' }
	| { type: 'restore_context' }
	| { type: 'page_changed' };

/** Width within limits, and never more than 90% of the window. */
export function clampWidth(width: number, viewport = Infinity): number {
	const max = Math.min(PANEL_MAX_WIDTH, Math.floor(viewport * 0.9));
	if (!Number.isFinite(width)) return PANEL_DEFAULT_WIDTH;
	return Math.round(Math.max(PANEL_MIN_WIDTH, Math.min(max, width)));
}

export const initialPanelState = (storedWidth?: string | null): PanelState => ({
	open: false,
	width: clampWidth(storedWidth ? Number(storedWidth) : PANEL_DEFAULT_WIDTH),
	contextCleared: false,
});

export function panelReducer(state: PanelState, action: PanelAction): PanelState {
	switch (action.type) {
		case 'open':
			return { ...state, open: true };
		case 'close':
			return { ...state, open: false };
		case 'toggle':
			return { ...state, open: !state.open };
		case 'resize':
			return { ...state, width: clampWidth(action.width, action.viewport) };
		case 'clear_context':
			return { ...state, contextCleared: true };
		case 'restore_context':
		case 'page_changed':
			return { ...state, contextCleared: false };
		default:
			return state;
	}
}

/** Routes where the floating assistant is offered (signed-in app pages). */
export function assistantRoute(pathname: string): boolean {
	if (pathname === '/agent' || pathname.startsWith('/agent/')) return false;
	return /^\/(dashboard|scan|history|brand-awareness|pricing)(\/|$)/.test(pathname);
}
