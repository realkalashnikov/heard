export type LyricWord = { start: number; end: number; text: string };

export type LyricLine = {
	time: number;
	text: string;
	translation?: string;
	secondaryTranslation?: string;
	romanization?: string;
	backing?: boolean;
	words?: LyricWord[];
};

export type LyricsResult = {
	provider: string;
	lines: LyricLine[];
	plain?: string;
	sourceLang?: string;
	writers?: string[];
	copyright?: string;
};

export type LyricPrefs = {
	enabled: boolean;
	translation: boolean;
	translationLang: string;
	secondaryTranslation: string;
	romanization: boolean;
	backingVocals: boolean;
	reducedMotion: boolean;
	leadTime: boolean;
	focusMode: boolean;
	repeatCount: boolean;
};

export const DEFAULT_LYRIC_PREFS: LyricPrefs = {
	enabled: true,
	translation: false,
	translationLang: "pt",
	secondaryTranslation: "",
	romanization: true,
	backingVocals: true,
	reducedMotion: false,
	leadTime: false,
	focusMode: false,
	repeatCount: true,
};

const NON_LATIN_RE =
	/[\u0370-\u03FF\u0400-\u052F\u0590-\u06FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/;
const CJK_KANJI_RE = /[\u3400-\u9FFF\u0590-\u06FF\u0900-\u097F\u0E00-\u0E7F]/;

export function hasNonLatinScript(text: string): boolean {
	return NON_LATIN_RE.test(text);
}

export function needsServerRomanization(text: string): boolean {
	return CJK_KANJI_RE.test(text);
}

export function isBackingVocalLine(text: string): boolean {
	const trimmed = text.trim();
	return (
		trimmed.length >= 3 &&
		((trimmed.startsWith("(") && trimmed.endsWith(")")) ||
			(trimmed.startsWith("[") && trimmed.endsWith("]")))
	);
}

// Algorithmic Revised Romanization of Korean Hangul (all 11,172 syllables)
const HANGUL_LEAD = [
	"g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj",
	"ch", "k", "t", "p", "h",
];
const HANGUL_VOWEL = [
	"a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe",
	"yo", "u", "wo", "we", "wi", "yu", "eu", "ui", "i",
];
const HANGUL_TAIL = [
	"", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m", "p", "l", "l", "l",
	"l", "m", "p", "p", "t", "t", "ng", "t", "t", "k", "t", "p", "t",
];

// Hepburn Kana table (Hiragana; Katakana normalized to Hiragana before lookup)
const KANA_DIGRAPHS: Record<string, string> = {
	きゃ: "kya", きゅ: "kyu", きょ: "kyo", しゃ: "sha", しゅ: "shu", しょ: "sho",
	ちゃ: "cha", ちゅ: "chu", ちょ: "cho", にゃ: "nya", にゅ: "nyu", にょ: "nyo",
	ひゃ: "hya", ひゅ: "hyu", ひょ: "hyo", みゃ: "mya", みゅ: "myu", みょ: "myo",
	りゃ: "rya", りゅ: "ryu", りょ: "ryo", ぎゃ: "gya", ぎゅ: "gyu", ぎょ: "gyo",
	じゃ: "ja", じゅ: "ju", じょ: "jo", びゃ: "bya", びゅ: "byu", びょ: "byo",
	ぴゃ: "pya", ぴゅ: "pyu", ぴょ: "pyo", ふぁ: "fa", ふぃ: "fi", ふぇ: "fe", ふぉ: "fo",
	てぃ: "ti", でぃ: "di", ゔぁ: "va", ゔぃ: "vi", ゔぇ: "ve", ゔぉ: "vo",
};

const KANA_MAP: Record<string, string> = {
	あ: "a", い: "i", う: "u", え: "e", お: "o",
	か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko",
	さ: "sa", し: "shi", す: "su", せ: "se", そ: "so",
	た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to",
	な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no",
	は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
	ま: "ma", み: "mi", む: "mu", め: "me", も: "mo",
	や: "ya", ゆ: "yu", よ: "yo",
	ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro",
	わ: "wa", ゐ: "wi", ゑ: "we", を: "o", ん: "n",
	が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go",
	ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo",
	だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do",
	ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo",
	ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po",
	ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o",
	ゃ: "ya", ゅ: "yu", ょ: "yo", ゔ: "vu",
};

const CYRILLIC_MAP: Record<string, string> = {
	а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z",
	и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
	с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh",
	щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
	і: "i", ї: "yi", є: "ye", ґ: "g",
};

const GREEK_MAP: Record<string, string> = {
	α: "a", β: "v", γ: "g", δ: "d", ε: "e", ζ: "z", η: "i", θ: "th", ι: "i",
	κ: "k", λ: "l", μ: "m", ν: "n", ξ: "x", ο: "o", π: "p", ρ: "r", σ: "s",
	ς: "s", τ: "t", υ: "y", φ: "f", χ: "ch", ψ: "ps", ω: "o",
	ά: "a", έ: "e", ή: "i", ί: "i", ό: "o", ύ: "y", ώ: "o",
};

function toHiragana(ch: string): string {
	const code = ch.charCodeAt(0);
	if (code >= 0x30a1 && code <= 0x30f6) {
		return String.fromCharCode(code - 0x60);
	}
	return ch;
}

/** Fast zero-dependency offline romanizer for Hangul, Hiragana/Katakana, Cyrillic, and Greek. */
export function romanizeOffline(text: string): string | undefined {
	if (!hasNonLatinScript(text)) return undefined;
	let out = "";
	let geminate = false;
	for (let i = 0; i < text.length; i++) {
		const raw = text[i];
		const code = raw.charCodeAt(0);
		// Hangul syllables
		if (code >= 0xac00 && code <= 0xd7a3) {
			const s = code - 0xac00;
			const lead = Math.floor(s / 588);
			const vowel = Math.floor((s % 588) / 28);
			const tail = s % 28;
			out += HANGUL_LEAD[lead] + HANGUL_VOWEL[vowel] + HANGUL_TAIL[tail];
			continue;
		}
		// Prolonged sound mark in Katakana
		if (raw === "ー") {
			const last = out.at(-1);
			if (last && "aeiou".includes(last)) out += last;
			continue;
		}
		const hira = toHiragana(raw);
		if (hira === "っ") {
			geminate = true;
			continue;
		}
		const nextHira = i + 1 < text.length ? toHiragana(text[i + 1]) : "";
		const pair = KANA_DIGRAPHS[hira + nextHira];
		if (pair) {
			out += (geminate ? pair[0] : "") + pair;
			geminate = false;
			i++;
			continue;
		}
		const single = KANA_MAP[hira];
		if (single) {
			out += (geminate ? single[0] : "") + single;
			geminate = false;
			continue;
		}
		geminate = false;
		const lower = raw.toLowerCase();
		const cyr = CYRILLIC_MAP[lower];
		if (cyr !== undefined) {
			out += raw !== lower && cyr ? cyr[0].toUpperCase() + cyr.slice(1) : cyr;
			continue;
		}
		const grk = GREEK_MAP[lower];
		if (grk !== undefined) {
			out += raw !== lower && grk ? grk[0].toUpperCase() + grk.slice(1) : grk;
			continue;
		}
		out += raw;
	}
	const cleaned = out.replace(/\s+/g, " ").trim();
	return cleaned && cleaned !== text.trim() ? cleaned : undefined;
}

/**
 * Estimate smooth word/syllable timing for line-synced lyrics when no native word-sync exists.
 * Weights each token by syllable/character length and punctuation pauses (< 0.2 ms per song).
 */
export function synthesizeWordTiming(lines: LyricLine[]): LyricLine[] {
	return lines.map((line, i) => {
		if (line.words?.length) return line;
		const nextTime = lines[i + 1]?.time ?? line.time + 4.2;
		const span = Math.max(0.45, Math.min(8.5, nextTime - line.time - 0.08));
		const text = line.text.trim();
		if (!text) return line;

		// Split Latin/space-separated words, or group CJK characters cleanly
		const hasSpaces = /\s/.test(text);
		const tokens = hasSpaces
			? text.split(/(\s+)/).filter((t) => t.length > 0)
			: Array.from(text);

		const merged: string[] = [];
		for (const tok of tokens) {
			if (/^\s+$/.test(tok) && merged.length > 0) {
				merged[merged.length - 1] += tok;
			} else {
				merged.push(tok);
			}
		}
		if (merged.length <= 1) {
			return {
				...line,
				words: [{ text, start: line.time, end: line.time + span }],
			};
		}

		const weights = merged.map((tok) => {
			const core = tok.trim();
			const vowels = (core.match(/[aeiouyáéíóúâêôãõàü]/gi) ?? []).length;
			const cjk = (core.match(/[\u3040-\u9FFF\uAC00-\uD7AF]/g) ?? []).length;
			const punct = /[,;:.!?…]$/.test(core) ? 1.35 : 0;
			return Math.max(0.8, vowels * 1.15 + cjk * 1.45 + core.length * 0.22 + punct);
		});
		const totalW = weights.reduce((a, b) => a + b, 0) || 1;
		let cursor = line.time;
		const words: LyricWord[] = merged.map((tok, idx) => {
			const dur = Math.max(0.05, (weights[idx] / totalW) * span);
			const start = cursor;
			cursor += dur;
			return { text: tok, start, end: cursor };
		});
		return { ...line, words };
	});
}

export function parseLrc(text: string): LyricLine[] {
	return text
		.split(/\r?\n/)
		.flatMap((row) => {
			const content = row.replace(/\[\d+:\d+(?:\.\d+)?\]/g, "").trim();
			return content
				? Array.from(row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g), (m) => ({
						time: Number(m[1]) * 60 + Number(m[2]),
						text: content,
						backing: isBackingVocalLine(content) || undefined,
					}))
				: [];
		})
		.sort((a, b) => a.time - b.time);
}

export function parseWriters(raw?: string): string[] {
	if (!raw) return [];
	const cleaned = raw
		.replace(/^writer(?:\(s\)|s)?\s*:\s*/i, "")
		.replace(/\s*\r?\n.*$/s, "")
		.trim();
	if (!cleaned) return [];
	const seen = new Set<string>();
	const out: string[] = [];
	for (const part of cleaned.split(/\s*[,;/]\s*|\s+&\s+/)) {
		const name = part.trim();
		if (!name || name.length > 80) continue;
		const key = name.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(name);
	}
	return out;
}

export function bestLyrics(results: (LyricsResult | null)[]) {
	const found = results.filter((r): r is LyricsResult => Boolean(r));
	const picked =
		found.find((r) => r.lines.some((line) => line.words?.length)) ??
		found.find((r) => r.lines.length) ??
		found.find((r) => r.plain) ??
		null;
	if (!picked) return null;
	const writers =
		picked.writers?.length
			? picked.writers
			: found.find((r) => r.writers?.length)?.writers;
	const copyright =
		picked.copyright || found.find((r) => r.copyright)?.copyright;
	return writers || copyright
		? { ...picked, ...(writers ? { writers } : {}), ...(copyright ? { copyright } : {}) }
		: picked;
}
