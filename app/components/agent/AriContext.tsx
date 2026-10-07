'use client';

// app/components/agent/AriContext.tsx
// Client-side state for the contextual Ari Assistant, shared by every page:
//   * page context: pages describe what is on screen (useAriPageContext);
//   * forms: pages register the forms Ari may propose values for
//     (useAriForm), through an adapter over the page's own React state;
//   * the panel: open/close/width, and "ask Ari about this" (useAskAri).
// Every hook is a no-op without the provider, so components stay usable in
// isolation. Nothing here is trusted by the server: identifiers are verified
// there, and form values are allowlisted before they are sent.

import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
} from 'react';
import { usePathname } from 'next/navigation';
import { allowlistFormValues, type ActionType, type FormTarget } from '@/lib/agent/actions';
import type { AriPageContext, AriPageContextInput, PageType } from '@/lib/agent/pageContext';
import {
	initialPanelState,
	panelReducer,
	PANEL_WIDTH_KEY,
	type PanelAction,
	type PanelState,
} from '@/lib/agent/panelState';

export type { AriPageContextInput, PageType };

export type FormAdapter = {
	getValues(): Record<string, string>;
	setValues(values: Record<string, string>): void;
	/** The form's own submit (e.g. "Score my rewrite"). Only ever called from a user's click. */
	submit?: () => void;
};

export type AskAriOptions = {
	prompt?: string;
	issueId?: string | null;
	scanId?: string | null;
	/** Shown in the context chip (display only; the server verifies the id). */
	issueTitle?: string | null;
};

type PendingAsk = { prompt: string; nonce: number } | null;

type AriState = {
	pageContext: AriPageContextInput | null;
	setPageContext: (token: number, ctx: AriPageContextInput | null) => void;
	selectedIssue: { scanId: string | null; issueId: string; title: string | null } | null;
	clearIssue: () => void;
	forms: ReadonlyMap<FormTarget, FormAdapter>;
	registerForm: (target: FormTarget, adapter: FormAdapter) => () => void;
	panel: PanelState;
	dispatch: (a: PanelAction) => void;
	ask: (opts?: AskAriOptions) => void;
	pendingAsk: PendingAsk;
	consumeAsk: () => void;
	/** The context to send with the next message (null when cleared). */
	buildContext: () => AriPageContext | null;
};

const Ctx = createContext<AriState | null>(null);

let tokens = 0;

export function AriAssistantProvider({ children }: { children: React.ReactNode }) {
	const pathname = usePathname() ?? '/';
	const [pageContext, setCtx] = useState<AriPageContextInput | null>(null);
	const ownerToken = useRef(0);
	const [selectedIssue, setSelectedIssue] = useState<AriState['selectedIssue']>(null);
	const formsRef = useRef(new Map<FormTarget, FormAdapter>());
	const [forms, setForms] = useState<ReadonlyMap<FormTarget, FormAdapter>>(new Map());
	const [panel, dispatch] = useReducer(panelReducer, undefined, () => initialPanelState(null));
	const [pendingAsk, setPendingAsk] = useState<PendingAsk>(null);

	// Width from the last visit.
	useEffect(() => {
		try {
			const w = window.localStorage.getItem(PANEL_WIDTH_KEY);
			if (w) dispatch({ type: 'resize', width: Number(w), viewport: window.innerWidth });
		} catch {
			// storage unavailable
		}
	}, []);
	useEffect(() => {
		try {
			window.localStorage.setItem(PANEL_WIDTH_KEY, String(panel.width));
		} catch {
			// storage unavailable
		}
	}, [panel.width]);

	// A new page brings its own context back, and drops the selected issue
	// (state adjusted during render, React's pattern for derived resets).
	const [lastPath, setLastPath] = useState(pathname);
	if (lastPath !== pathname) {
		setLastPath(pathname);
		dispatch({ type: 'page_changed' });
		setSelectedIssue(null);
	}

	const setPageContext = useCallback((token: number, ctx: AriPageContextInput | null) => {
		if (ctx) {
			ownerToken.current = token;
			setCtx(ctx);
		} else if (ownerToken.current === token) {
			setCtx(null);
		}
	}, []);

	const registerForm = useCallback((target: FormTarget, adapter: FormAdapter) => {
		formsRef.current.set(target, adapter);
		setForms(new Map(formsRef.current));
		return () => {
			if (formsRef.current.get(target) === adapter) {
				formsRef.current.delete(target);
				setForms(new Map(formsRef.current));
			}
		};
	}, []);

	const ask = useCallback((opts: AskAriOptions = {}) => {
		if (opts.issueId) {
			setSelectedIssue({ scanId: opts.scanId ?? null, issueId: opts.issueId, title: opts.issueTitle ?? null });
		}
		dispatch({ type: 'restore_context' });
		dispatch({ type: 'open' });
		if (opts.prompt?.trim()) setPendingAsk({ prompt: opts.prompt.trim(), nonce: Date.now() });
	}, []);

	const buildContext = useCallback((): AriPageContext | null => {
		if (panel.contextCleared) return null;
		const base: AriPageContextInput | null =
			pageContext ?? (selectedIssue ? { pageType: 'scan_report', scanId: selectedIssue.scanId } : null);
		if (!base) return null;
		const formId = base.formId ?? [...formsRef.current.keys()][0] ?? null;
		const adapter = formId ? formsRef.current.get(formId) : undefined;
		let formValues: Record<string, string> | null = null;
		if (formId && adapter) {
			try {
				formValues = allowlistFormValues(formId, adapter.getValues());
			} catch {
				formValues = null;
			}
		}
		const scanId = base.scanId ?? selectedIssue?.scanId ?? null;
		const actions = new Set<ActionType>(base.actions ?? []);
		actions.add('propose_scan');
		if (formsRef.current.size > 0) actions.add('populate_form');
		if (formsRef.current.has('website_rewrite')) actions.add('propose_rewrite_test');
		if (scanId) actions.add('navigate_report');
		return {
			route: pathname,
			pageType: base.pageType,
			websiteDomain: base.websiteDomain ?? null,
			scanId,
			selectedIssueId:
				selectedIssue && (!selectedIssue.scanId || selectedIssue.scanId === scanId) ? selectedIssue.issueId : null,
			formId: adapter ? formId : null,
			actions: [...actions],
			formValues,
		};
	}, [panel.contextCleared, pageContext, selectedIssue, pathname]);

	const value = useMemo<AriState>(
		() => ({
			pageContext,
			setPageContext,
			selectedIssue,
			clearIssue: () => setSelectedIssue(null),
			forms,
			registerForm,
			panel,
			dispatch,
			ask,
			pendingAsk,
			consumeAsk: () => setPendingAsk(null),
			buildContext,
		}),
		[pageContext, setPageContext, selectedIssue, forms, registerForm, panel, ask, pendingAsk, buildContext],
	);

	return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The assistant state (null outside the provider). */
export function useAriState(): AriState | null {
	return useContext(Ctx);
}

/**
 * Describe the current page to Ari. Updates when `ctx` changes and is
 * cleared when the page unmounts. Pass null for "nothing to describe".
 */
export function useAriPageContext(ctx: AriPageContextInput | null): void {
	const state = useContext(Ctx);
	const set = state?.setPageContext;
	const key = ctx ? JSON.stringify(ctx) : '';
	const token = useRef(0);
	if (token.current === 0) token.current = ++tokens;
	useEffect(() => {
		if (!set) return;
		const t = token.current;
		set(t, key ? (JSON.parse(key) as AriPageContextInput) : null);
		return () => set(t, null);
	}, [set, key]);
}

/** A component form of useAriPageContext, for server-rendered pages. */
export function AriPageContextSetter(props: AriPageContextInput) {
	useAriPageContext(props);
	return null;
}

/**
 * Register a form Ari may propose values for. The adapter reads and writes
 * the page's own state; it is always called with the latest adapter.
 */
export function useAriForm(target: FormTarget, adapter: FormAdapter): void {
	const state = useContext(Ctx);
	const register = state?.registerForm;
	const latest = useRef(adapter);
	useEffect(() => {
		latest.current = adapter;
	});
	const hasSubmit = Boolean(adapter.submit);
	useEffect(() => {
		if (!register) return;
		const proxy: FormAdapter = {
			getValues: () => latest.current.getValues(),
			setValues: (v) => latest.current.setValues(v),
			...(hasSubmit ? { submit: () => latest.current.submit?.() } : {}),
		};
		return register(target, proxy);
	}, [register, target, hasSubmit]);
}

/** Open the assistant, optionally about one issue and with a question. */
export function useAskAri(): { open: (opts?: AskAriOptions) => void; available: boolean } {
	const state = useContext(Ctx);
	const ask = state?.ask;
	return useMemo(() => ({ open: (opts?: AskAriOptions) => ask?.(opts), available: Boolean(ask) }), [ask]);
}
