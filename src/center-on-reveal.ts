import type { App, TFile } from 'obsidian';

const FILE_EXPLORER = 'file-explorer';
const FLASH_CLASS = 'is-flashing';
const FLASH_DURATION_MS = 750;
const MAX_FRAME_RETRIES = 10;

type FileExplorerView = {
	containerEl: HTMLElement;
	activeDom: { file: TFile; selfEl: HTMLElement } | null;
	setAutoReveal?: (value: boolean) => void;
	revealActiveFile?: () => void;
};

export interface CenterScroller {
	scrollTop: number;
	clientHeight: number;
	getBoundingClientRect(): { top: number };
}

export interface CenterRow {
	offsetHeight: number;
	getBoundingClientRect(): { top: number };
}

export interface FlashRow {
	readonly offsetWidth: number;
	addClass(cls: string): void;
	removeClass(cls: string): void;
}

export interface TimerApi {
	setTimeout(callback: () => void, delay: number): number;
	clearTimeout(handle: number): void;
}

export function centerRow(scroller: CenterScroller, row: CenterRow): void {
	const sRect = scroller.getBoundingClientRect();
	const rRect = row.getBoundingClientRect();
	scroller.scrollTop += rRect.top - sRect.top - (scroller.clientHeight - row.offsetHeight) / 2;
}

export class FlashController {
	private flashEl: FlashRow | null = null;
	private flashTimer: number | null = null;

	constructor(
		private timer: TimerApi,
		private durationMs = FLASH_DURATION_MS,
	) {}

	flash(row: FlashRow): void {
		if (this.flashTimer !== null) this.timer.clearTimeout(this.flashTimer);
		if (this.flashEl && this.flashEl !== row) this.flashEl.removeClass(FLASH_CLASS);
		if (this.flashEl === row) {
			row.removeClass(FLASH_CLASS);
			void row.offsetWidth;
		}

		row.addClass(FLASH_CLASS);
		this.flashEl = row;
		this.flashTimer = this.timer.setTimeout(() => {
			row.removeClass(FLASH_CLASS);
			if (this.flashEl === row) this.flashEl = null;
			this.flashTimer = null;
		}, this.durationMs);
	}

	clear(): void {
		if (this.flashTimer !== null) this.timer.clearTimeout(this.flashTimer);
		this.flashEl?.removeClass(FLASH_CLASS);
		this.flashEl = null;
		this.flashTimer = null;
	}
}

export class CenterOnRevealController {
	constructor(
		private app: App,
		private flashController = new FlashController(browserTimer()),
		private isExcluded: (filePath: string) => boolean = () => false,
	) {}

	private state: 'loading' | 'ready' | 'stopped' = 'loading';
	private requestId = 0;

	async start(): Promise<void> {
		const view = await this.getExplorerView();
		if (this.state === 'stopped') return;
		this.state = 'ready';
		if (view) {
			view.setAutoReveal?.(false);
			void this.app.workspace.requestSaveLayout();
		}
		this.revealSoon(this.app.workspace.getActiveFile());
	}

	revealSoon(file: TFile | null): void {
		const request = ++this.requestId;
		if (this.state !== 'ready' || !file || this.isExcluded(file.path)) {
			this.flashController.clear();
			return;
		}

		for (const leaf of this.app.workspace.getLeavesOfType(FILE_EXPLORER)) {
			const view = leaf.view as unknown as FileExplorerView;
			this.reveal(view, file, request);
		}
	}

	private reveal(view: FileExplorerView, file: TFile, request: number): void {
		let expanded = false;
		let frames = 0;
		const tick = () => {
			if (request !== this.requestId || this.app.workspace.getActiveFile() !== file) return;

			const item = view.activeDom;
			if (item?.file === file) {
				if (!expanded) {
					view.revealActiveFile?.();
					expanded = true;
				}
				const row = item.selfEl;
				const scroller = view.containerEl.querySelector<HTMLElement>('.nav-files-container');
				if (
					scroller?.clientHeight &&
					scroller.contains(row) &&
					row.dataset.path === file.path &&
					row.hasClass('is-active')
				) {
					centerRow(scroller, row);
					this.flashController.flash(row);
					return;
				}
			}
			if (++frames <= MAX_FRAME_RETRIES) window.requestAnimationFrame(tick);
		};
		// File Explorer may update its active row after our file-open listener runs.
		queueMicrotask(tick);
	}

	restore(): void {
		const ready = this.state === 'ready';
		this.state = 'stopped';
		this.requestId++;
		this.flashController.clear();
		if (!ready) return;

		const leaf = this.app.workspace.getLeavesOfType(FILE_EXPLORER)[0];
		const view = leaf?.view as unknown as FileExplorerView | undefined;
		view?.setAutoReveal?.(true);
		void this.app.workspace.requestSaveLayout();
	}

	private async getExplorerView(): Promise<FileExplorerView | null> {
		const leaf = this.app.workspace.getLeavesOfType(FILE_EXPLORER)[0];
		if (!leaf) return null;
		if (leaf.isDeferred) await leaf.loadIfDeferred();

		const view = leaf.view as unknown as FileExplorerView;
		if (typeof view.setAutoReveal !== 'function') {
			console.error(
				'[center-on-reveal] file-explorer view has no setAutoReveal(); internal API may have changed',
			);
			return null;
		}
		return view;
	}
}

function browserTimer(): TimerApi {
	return {
		setTimeout: (callback, delay) => window.setTimeout(callback, delay),
		clearTimeout: (handle) => window.clearTimeout(handle),
	};
}
