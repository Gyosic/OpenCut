import { create } from "zustand";

export type DrawTool = "pen" | "highlighter" | "eraser";

/** Draw mode on the preview (T4.2). Widths are in canvas pixels. */
interface DrawingState {
	tool: DrawTool | null;
	color: string;
	widths: Record<DrawTool, number>;
	setTool: (tool: DrawTool | null) => void;
	setColor: (color: string) => void;
	setWidth: (width: number) => void;
}

export const useDrawingStore = create<DrawingState>((set) => ({
	tool: null,
	color: "#ff3b30",
	widths: { pen: 8, highlighter: 32, eraser: 24 },
	setTool: (tool) => set({ tool }),
	setColor: (color) => set({ color }),
	setWidth: (width) =>
		set((state) =>
			state.tool
				? {
						widths: {
							...state.widths,
							[state.tool]: Math.max(1, Math.min(200, width)),
						},
					}
				: state,
		),
}));
