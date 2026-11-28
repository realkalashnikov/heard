// Rounded, solid Apple-style transport, lyrics, and Sing marks.
export function TransportGlyph({
	name,
}: {
	name: "previous" | "play" | "pause" | "next" | "lyrics" | "sing";
}) {
	if (name === "lyrics") {
		return (
			<svg
				viewBox="0 0 24 24"
				width="1em"
				height="1em"
				fill="currentColor"
				aria-hidden="true"
			>
				<path d="M5.5 3.5h13A3.5 3.5 0 0 1 22 7v8a3.5 3.5 0 0 1-3.5 3.5H11l-4.2 3.1c-.6.45-1.45.02-1.45-.73V18.5H5.5A3.5 3.5 0 0 1 2 15V7a3.5 3.5 0 0 1 3.5-3.5Zm4.1 6.1c-1.1 0-1.9.82-1.9 1.9 0 1.03.74 1.82 1.72 1.88-.12.78-.54 1.4-1.22 1.84a.65.65 0 1 0 .7 1.1c1.45-.92 2.25-2.36 2.25-4.3 0-1.56-.68-2.42-1.55-2.42Zm5.2 0c-1.1 0-1.9.82-1.9 1.9 0 1.03.74 1.82 1.72 1.88-.12.78-.54 1.4-1.22 1.84a.65.65 0 1 0 .7 1.1c1.45-.92 2.25-2.36 2.25-4.3 0-1.56-.68-2.42-1.55-2.42Z" />
			</svg>
		);
	}
	if (name === "sing") {
		return (
			<svg
				viewBox="0 0 24 24"
				width="1em"
				height="1em"
				fill="currentColor"
				aria-hidden="true"
			>
				<path d="M16.6 4.2a3.3 3.3 0 0 1 3.2 5.4l-1.9 1.4-4.7-4.7 1.4-1.9c.55-.64 1.3-.95 2-.2Zm-4.5 3.3 4.4 4.4-7.8 6.4a2.1 2.1 0 0 1-2.8-.15l-.1-.1a2.1 2.1 0 0 1-.15-2.8l6.45-7.75ZM6.5 4.2l.55 1.45L8.5 6.2l-1.45.55-.55 1.45-.55-1.45L4.5 6.2l1.45-.55L6.5 4.2Zm11 10.6.45 1.15 1.15.45-1.15.45-.45 1.15-.45-1.15-1.15-.45 1.15-.45.45-1.15Z" />
			</svg>
		);
	}
	return (
		<svg
			viewBox="0 0 28 24"
			width="1em"
			height="1em"
			fill="currentColor"
			aria-hidden="true"
		>
			{name === "pause" ? (
				<>
					<rect x="6" y="1.5" width="5.8" height="21" rx="2" />
					<rect x="16.2" y="1.5" width="5.8" height="21" rx="2" />
				</>
			) : name === "play" ? (
				<path d="M6 3.1c0-1.6 1.5-2.4 2.9-1.6l15.3 9c1.2.7 1.2 2.3 0 3l-15.3 9C7.5 23.3 6 22.5 6 20.9Z" />
			) : (
				<path
					transform={
						name === "previous" ? "translate(28 0) scale(-1 1)" : undefined
					}
					d="M1 5c0-1.1 1-1.7 2-1.1l10.5 6.5V5c0-1.1 1-1.7 2-1.1l11.2 7c.8.5.8 1.7 0 2.2l-11.2 7c-1 .6-2 0-2-1.1v-5.4L3 20.1c-1 .6-2 0-2-1.1Z"
				/>
			)}
		</svg>
	);
}
