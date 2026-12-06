import type { ComponentType, ReactNode, SVGProps } from "react";

type GlyphProps = SVGProps<SVGSVGElement> & {
	size?: number;
	weight?: "regular" | "bold" | "fill";
};
export type Icon = ComponentType<GlyphProps>;

// Heard's own vector paths. Optical weights and filled selections follow
// system symbol conventions without redistributing Apple's symbol assets.
function glyph(outline: ReactNode, solid?: ReactNode): Icon {
	return function Glyph({ size = "1em", weight = "regular", ...props }) {
		const filled = Boolean(solid && weight === "fill");
		return (
			<svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false"
				fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"}
				strokeWidth={weight === "bold" ? 2.4 : 1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
				{filled ? solid : outline}
			</svg>
		);
	};
}

const path = (d: string) => <path d={d} />;
const heart = path("M12 21 3.7 13C-1 8.4 4.8 1.3 10 4.9L12 6.5l2-1.6C19.2 1.3 25 8.4 20.3 13Z");
const house = path("M2.7 11 11 3.7a1.5 1.5 0 0 1 2 0L21.3 11h-2v8.5a1 1 0 0 1-1 1h-4.1v-6h-4.4v6H5.7a1 1 0 0 1-1-1V11Z");
const folder = path("M3 6.5a1.7 1.7 0 0 1 1.7-1.7h5l2.2 2.4h7.4A1.7 1.7 0 0 1 21 8.9v8.6a1.7 1.7 0 0 1-1.7 1.7H4.7A1.7 1.7 0 0 1 3 17.5Z");
const notes = path("M9 17.2V5.7l11-2.3v11.4M9 8.4l11-2.3M9 17.4c0 1.3-1.6 2.6-3.4 2.6-1.6 0-2.5-.6-2.5-1.7 0-1.4 1.5-2.6 3.4-2.6 1.5 0 2.5.6 2.5 1.7Zm11-2.6c0 1.4-1.6 2.6-3.4 2.6-1.6 0-2.5-.6-2.5-1.7 0-1.4 1.5-2.6 3.4-2.6 1.5 0 2.5.6 2.5 1.7Z");
const people = path("M8.5 11.2a3.1 3.1 0 1 0 0-6.2 3.1 3.1 0 0 0 0 6.2Zm7.3-.1a2.7 2.7 0 1 0 0-5.4M2.7 19.3v-1.1c0-2.6 2.3-4.4 5.8-4.4s5.8 1.8 5.8 4.4v1.1Zm13.7-5.4c3 .2 4.9 2 4.9 4.3v1.1h-4.7");
const play = path("M7 4.5a1.6 1.6 0 0 1 2.4-1.4l12 7.5a1.6 1.6 0 0 1 0 2.8l-12 7.5A1.6 1.6 0 0 1 7 19.5Z");
const star = path("m12 2.7 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9Z");
const volume = "M3 9h4l5-4v14l-5-4H3Z";
const speaker = path(volume);
const speakerSolid = <path fill="currentColor" d={volume} />;
const repeat = "M4 10V8a3 3 0 0 1 3-3h13m-3-3 3 3-3 3m3 6v2a3 3 0 0 1-3 3H4m3 3-3-3 3-3";

export const ArrowLeft = glyph(path("M20 12H4m6-6-6 6 6 6"));
export const ArrowRight = glyph(path("M4 12h16m-6-6 6 6-6 6"));
export const Books = glyph(path("M4 5h5v14H4zm5 0h5v14H9zm5.8 1.5 4-1.2 3.8 12.3-4 1.2Z"), path("M3.4 5h4.4v14H3.4zm5.6 0h4.4v14H9zm5.6 1.5 4.1-1.2 3.8 12.3-4.1 1.2Z"));
export const CaretLeft = glyph(path("m14.5 5.5-6.5 6.5 6.5 6.5"));
export const CaretRight = glyph(path("m9.5 5.5 6.5 6.5-6.5 6.5"));
export const Copy = glyph(<>{path("M16 7V4H4v12h3")}<rect x="8" y="8" width="12" height="12" rx="2" /></>);
export const Crown = glyph(path("m3.3 7 4.8 4L12 5l3.9 6 4.8-4-2 11.5H5.3Z"), path("m3.3 7 4.8 4L12 5l3.9 6 4.8-4-2 11.5H5.3Z"));
export const Disc = glyph(<><circle cx="12" cy="12" r="8.8" /><circle cx="12" cy="12" r="2" />{path("M6.6 11a5.6 5.6 0 0 1 4.4-4.4m6.4 6.4a5.6 5.6 0 0 1-4.4 4.4")}</>);
export const Conversation = glyph(path("M9.5 18.2 5 21v-3.5a4.2 4.2 0 0 1-2-3.6V8a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-7.5ZM7.5 10.9h.1m4.4 0h.1m4.4 0h.1"));
export const DotsThree = glyph(<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></g>);
export const DownloadSimple = glyph(path("M12 3v12m-4-4 4 4 4-4M4 15v5h16v-5"));
export const Faders = glyph(path("M5 4v5m0 4v7m7-16v10m0 4v2m7-16v2m0 4v10M2.5 9h5v4h-5zm7 5h5v4h-5zm7-8h5v4h-5z"));
export const FolderSimple = glyph(folder, folder);
export const GearSix = glyph(<>{path("M10 2.8h4l.6 2.7 2 .9 2.4-1.4 2.2 3.2-1.8 2.1v2.5l1.8 2.1-2.2 3.2-2.4-1.4-2 .9-.6 2.7h-4l-.6-2.7-2-.9L5 18.1 2.8 15l1.8-2.1v-2.5L2.8 8.3 5 5.1l2.4 1.4 2-.9Z")}<circle cx="12" cy="11.7" r="3" /></>);
export const Headphones = glyph(path("M4 13v-2a8 8 0 0 1 16 0v2M4 12h3.6v7H6a2 2 0 0 1-2-2Zm16 0h-3.6v7H18a2 2 0 0 0 2-2Z"));
export const Heart = glyph(heart, heart);
export const House = glyph(house, house);
export const ListBullets = glyph(path("M8 6h12M8 12h12M8 18h12M4 6h.1M4 12h.1M4 18h.1"));
export const MagnifyingGlass = glyph(<><circle cx="10.3" cy="10.3" r="6.3" />{path("m15 15 5 5")}</>);
export const Microphone = glyph(<><rect x="9" y="3" width="6" height="12" rx="3" />{path("M5.8 11v1a6.2 6.2 0 0 0 12.4 0v-1M12 18.2V22m-3 0h6")}</>);
export const Minus = glyph(path("M5 12h14"));
export const MusicNotes = glyph(notes);
export const Play = glyph(play, play);
export const Plus = glyph(path("M12 5v14M5 12h14"));
export const Playlist = glyph(path("M4 4.5h16M4 9h16M4 13.5h7M4 18h5m8 1V12l4-1m-4 8a2.5 1.6 0 1 1-2.5-1.6A2.5 1.6 0 0 1 17 19Z"));
export const Queue = glyph(path("M4 5h16M4 10h16M4 15h8m-8 5h8m6-6v6m-3-3h6"));
export const Quotes = glyph(path("M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm4 5v3m5-3v3"));
export const Repeat = glyph(path(repeat));
export const RepeatOnce = glyph(path(`${repeat} M11 11l1.5-1v5`));
export const Shuffle = glyph(path("M3 6h2c5.5 0 7.5 12 13 12h3m-3-3 3 3-3 3M3 18h2c1.6 0 2.6-1.1 3.7-2.6M14.5 8.6C15.6 7.1 16.6 6 18 6h3m-3-3 3 3-3 3"));
export const SidebarSimple = glyph(<><rect x="3" y="4.5" width="18" height="15" rx="3" />{path("M9 5v14")}</>);
export const SignOut = glyph(path("M11 4H4v16h7m5-13 5 5-5 5m5-5H9"));
export const Sparkle = glyph(path("M12 2.6a12 12 0 0 0 9.4 9.4 12 12 0 0 0-9.4 9.4A12 12 0 0 0 2.6 12 12 12 0 0 0 12 2.6Z"));
export const SpeakerHigh = glyph(<>{speakerSolid}{path("M15 8.8a4.4 4.4 0 0 1 0 6.4m2.7-9.1a8.2 8.2 0 0 1 0 11.8")}</>);
export const SpeakerLow = glyph(<>{speakerSolid}{path("M15 8.8a4.4 4.4 0 0 1 0 6.4")}</>);
export const SpeakerSlash = glyph(<>{speaker}{path("m3 3 18 18")}</>);
export const SpinnerGap = glyph(path("M12 3a9 9 0 1 1-9 9"));
export const Square = glyph(<rect x="5.5" y="5.5" width="13" height="13" rx="1.4" />);
export const Star = glyph(star, star);
export const Stop = glyph(<rect x="5" y="5" width="14" height="14" rx="3" />, <rect x="5" y="5" width="14" height="14" rx="3" />);
const thumb = path("M7.5 10.4 11 4.2c.6-1 2.2-.5 2.2.7v4.3h5.3c1.4 0 2.3 1.3 2 2.6l-1.4 6.4c-.2 1-1.1 1.7-2.2 1.7h-5.1l-4.3-1.7Zm0 0H3.5v8.8h4");
export const ThumbsUp = glyph(thumb);
export const ThumbsDown = glyph(<g transform="rotate(180 12 12)">{thumb}</g>);
export const Trash = glyph(path("M4 6h16M9 6V3h6v3M6 6l1 14h10l1-14m-8 4v6m4-6v6"));
export const Trophy = glyph(path("M7 4h10v7a5 5 0 0 1-10 0Zm0 2H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 4v4m-4 0h8"));
export const UploadSimple = glyph(path("M12 15V3m-4 4 4-4 4 4M4 15v5h16v-5"));
export const UsersThree = glyph(people, path("M8.5 11.2a3.1 3.1 0 1 0 0-6.2 3.1 3.1 0 0 0 0 6.2Zm7.3-.1a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4ZM2.7 19.3v-1.1c0-2.6 2.3-4.4 5.8-4.4s5.8 1.8 5.8 4.4v1.1Zm13.7-5.4c3 .2 4.9 2 4.9 4.3v1.1h-4.7Z"));
export const Waveform = glyph(path("M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4"));
export const X = glyph(path("m6 6 12 12M18 6 6 18"));
