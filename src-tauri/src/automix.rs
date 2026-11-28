use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

// 25 Hz (40 ms frames) 5-band envelopes + 12-note chroma. Audio never leaves the device.
const HZ: usize = 25;
const BINS: usize = 16;
const SQRT_2_OVER_PI: f32 = 0.797_884_6;
pub const MODEL_VERSION: &str = "automix-v3";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MixStyle {
    Clean,
    BassSwap,
    LowpassSweep,
    HighpassExit,
    EchoOut,
    ReverbWash,
    VinylBrake,
}

const STYLES: [MixStyle; 7] = [
    MixStyle::Clean,
    MixStyle::BassSwap,
    MixStyle::LowpassSweep,
    MixStyle::HighpassExit,
    MixStyle::EchoOut,
    MixStyle::ReverbWash,
    MixStyle::VinylBrake,
];

impl MixStyle {
    fn index(self) -> usize {
        match self {
            MixStyle::Clean => 0,
            MixStyle::BassSwap => 1,
            MixStyle::LowpassSweep => 2,
            MixStyle::HighpassExit => 3,
            MixStyle::EchoOut => 4,
            MixStyle::ReverbWash => 5,
            MixStyle::VinylBrake => 6,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TrackFeatures {
    pub rms: Vec<f32>,
    pub low: Vec<f32>,
    pub mid: Vec<f32>,
    pub high: Vec<f32>,
    pub onset: Vec<f32>,
    pub chroma: [f32; 12],
    pub bpm: f32,
    pub beat_conf: f32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ModelMeta {
    #[serde(default)]
    pub dataset: String,
    #[serde(default)]
    pub tracks: usize,
    #[serde(default)]
    pub train_candidates: usize,
    #[serde(default)]
    pub val_candidates: usize,
    #[serde(default)]
    pub val_loss: f64,
    #[serde(default)]
    pub val_top1_style: f64,
    #[serde(default)]
    pub val_top2_style: f64,
    #[serde(default)]
    pub val_cue_top2: f64,
    #[serde(default)]
    pub parity_sigmoid: Vec<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ModelWeights {
    pub conv1_w: Vec<Vec<Vec<f32>>>, // [24][10][3]
    pub conv1_b: Vec<f32>,           // [24]
    pub conv2_w: Vec<Vec<Vec<f32>>>, // [32][24][3]
    pub conv2_b: Vec<f32>,           // [32]
    pub fc1_w: Vec<Vec<f32>>,        // [64][76]
    pub fc1_b: Vec<f32>,             // [64]
    pub ln1_w: Vec<f32>,             // [64]
    pub ln1_b: Vec<f32>,             // [64]
    pub fc2_w: Vec<Vec<f32>>,        // [64][64]
    pub fc2_b: Vec<f32>,             // [64]
    pub head_w: Vec<Vec<f32>>,       // [9][64]
    pub head_b: Vec<f32>,            // [9]
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AutomixModel {
    pub version: String,
    #[serde(default)]
    pub styles: Vec<String>,
    #[serde(default)]
    pub meta: Option<ModelMeta>,
    pub weights: ModelWeights,
}

impl AutomixModel {
    pub fn is_valid(&self) -> bool {
        if self.version != MODEL_VERSION {
            return false;
        }
        let w = &self.weights;
        let finite1 = |v: &[f32]| v.iter().all(|x| x.is_finite());
        let finite2 = |m: &[Vec<f32>], cols: usize| {
            m.iter().all(|r| r.len() == cols && finite1(r))
        };
        let finite3 = |t: &[Vec<Vec<f32>>], d1: usize, d2: usize| {
            t.iter().all(|a| a.len() == d1 && finite2(a, d2))
        };
        w.conv1_w.len() == 24
            && finite3(&w.conv1_w, 10, 3)
            && w.conv1_b.len() == 24
            && finite1(&w.conv1_b)
            && w.conv2_w.len() == 32
            && finite3(&w.conv2_w, 24, 3)
            && w.conv2_b.len() == 32
            && finite1(&w.conv2_b)
            && w.fc1_w.len() == 64
            && finite2(&w.fc1_w, 76)
            && w.fc1_b.len() == 64
            && finite1(&w.fc1_b)
            && w.ln1_w.len() == 64
            && finite1(&w.ln1_w)
            && w.ln1_b.len() == 64
            && finite1(&w.ln1_b)
            && w.fc2_w.len() == 64
            && finite2(&w.fc2_w, 64)
            && w.fc2_b.len() == 64
            && finite1(&w.fc2_b)
            && w.head_w.len() == 9
            && finite2(&w.head_w, 64)
            && w.head_b.len() == 9
            && finite1(&w.head_b)
    }
}

static DEFAULT_MODEL: OnceLock<AutomixModel> = OnceLock::new();

pub fn default_model() -> &'static AutomixModel {
    DEFAULT_MODEL.get_or_init(|| {
        let raw = include_str!("../../packages/core/src/automix-v3-weights.json");
        let parsed: AutomixModel =
            serde_json::from_str(raw).expect("Bundled automix-v3-weights.json must be valid JSON");
        assert!(parsed.is_valid(), "Bundled automix-v3-weights.json failed shape validation");
        parsed
    })
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MixPlan {
    pub seconds: f32,
    pub cue_out: f32,
    pub cue_in: f32,
    pub style: MixStyle,
    pub bpm_a: f32,
    pub bpm_b: f32,
    pub beat_ms: f32,
    pub bpm_match: bool,
    pub confidence: f32,
    pub style_scores: [f32; 7],
    pub seq: Vec<Vec<f32>>,
    pub glob: Vec<f32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Vote {
    pub style: MixStyle,
    pub seq: Vec<Vec<f32>>,
    pub glob: Vec<f32>,
    pub rating: u8,
    #[serde(default)]
    pub bpm_match: bool,
    pub group: u64,
}

#[inline]
fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x.clamp(-20.0, 20.0)).exp())
}

#[inline]
fn gelu_tanh(x: f32) -> f32 {
    0.5 * x * (1.0 + (SQRT_2_OVER_PI * (x + 0.044_715 * x * x * x)).tanh())
}

fn resample_slice(arr: &[f32], start_f: usize, end_f: usize) -> [f32; BINS] {
    let mut out = [0.0_f32; BINS];
    if arr.is_empty() {
        return out;
    }
    let n = arr.len();
    let s = start_f.min(n - 1);
    let e = end_f.min(n).max(s + 1);
    let seg = &arr[s..e];
    if seg.len() == BINS {
        out.copy_from_slice(seg);
        return out;
    }
    if seg.len() == 1 {
        out.fill(seg[0]);
        return out;
    }
    let last = (seg.len() - 1) as f32;
    for (i, slot) in out.iter_mut().enumerate() {
        let pos = (i as f32) * last / ((BINS - 1) as f32);
        let lo = (pos.floor() as usize).min(seg.len() - 1);
        let hi = (lo + 1).min(seg.len() - 1);
        let frac = pos - (lo as f32);
        *slot = seg[lo] * (1.0 - frac) + seg[hi] * frac;
    }
    out
}

pub fn build_candidate_inputs(
    feat_a: &TrackFeatures,
    feat_b: &TrackFeatures,
    cue_out_end: f32,
    cue_in: f32,
    overlap: f32,
) -> ([[f32; BINS]; 10], [f32; 12]) {
    let na = feat_a.rms.len();
    let nb = feat_b.rms.len();
    let ov_f = ((overlap * HZ as f32).round() as usize).max(4);
    let co_f = (cue_out_end * HZ as f32).round().max(0.0) as usize;
    let ci_f = (cue_in * HZ as f32).round().max(0.0) as usize;

    let a_end = na.saturating_sub(co_f).max(ov_f).min(na);
    let a_start = a_end.saturating_sub(ov_f);
    let b_start = ci_f.min(nb.saturating_sub(ov_f));
    let b_end = (b_start + ov_f).min(nb);

    let seq_a = [
        resample_slice(&feat_a.rms, a_start, a_end),
        resample_slice(&feat_a.low, a_start, a_end),
        resample_slice(&feat_a.mid, a_start, a_end),
        resample_slice(&feat_a.high, a_start, a_end),
        resample_slice(&feat_a.onset, a_start, a_end),
    ];
    let seq_b = [
        resample_slice(&feat_b.rms, b_start, b_end),
        resample_slice(&feat_b.low, b_start, b_end),
        resample_slice(&feat_b.mid, b_start, b_end),
        resample_slice(&feat_b.high, b_start, b_end),
        resample_slice(&feat_b.onset, b_start, b_end),
    ];

    let seq = [
        seq_a[0], seq_a[1], seq_a[2], seq_a[3], seq_a[4], seq_b[0], seq_b[1], seq_b[2], seq_b[3],
        seq_b[4],
    ];

    let bpm_a = feat_a.bpm.clamp(65.0, 185.0);
    let bpm_b = feat_b.bpm.clamp(65.0, 185.0);
    let bpm_gap = ((bpm_a - bpm_b)
        .abs()
        .min((bpm_a - 2.0 * bpm_b).abs())
        .min((2.0 * bpm_a - bpm_b).abs())
        / bpm_a.max(bpm_b).max(1.0))
    .clamp(0.0, 1.0);

    let (mut o_dot, mut o_na, mut o_nb) = (0.0_f32, 0.0_f32, 0.0_f32);
    for i in 0..BINS {
        let a = seq_a[4][i];
        let b = seq_b[4][i];
        o_dot += a * b;
        o_na += a * a;
        o_nb += b * b;
    }
    let onset_align = (o_dot / (o_na.sqrt() * o_nb.sqrt() + 1e-6)).clamp(0.0, 1.0);

    let ca = feat_a.chroma;
    let cb = feat_b.chroma;
    let mut chroma_same = 0.0_f32;
    let mut dot7 = 0.0_f32;
    let mut dot5 = 0.0_f32;
    for i in 0..12 {
        chroma_same += ca[i] * cb[i];
        dot7 += ca[i] * cb[(i + 5) % 12];
        dot5 += ca[i] * cb[(i + 7) % 12];
    }
    let chroma_same = chroma_same.clamp(0.0, 1.0);
    let chroma_fifth = dot7.max(dot5).clamp(0.0, 1.0);

    let mut bass_clash = 0.0_f32;
    let mut mid_clash = 0.0_f32;
    let mut high_diff = 0.0_f32;
    for i in 0..BINS {
        bass_clash += seq_a[1][i] * seq_b[1][i];
        mid_clash += seq_a[2][i] * seq_b[2][i];
        high_diff += (seq_a[3][i] - seq_b[3][i]).abs();
    }
    let inv_b = 1.0 / (BINS as f32);
    bass_clash = (bass_clash * inv_b).clamp(0.0, 1.0);
    mid_clash = (mid_clash * inv_b).clamp(0.0, 1.0);
    high_diff = (high_diff * inv_b).clamp(0.0, 1.0);

    let start_rms: f32 = seq_a[0][0..4].iter().sum::<f32>() * 0.25;
    let end_rms: f32 = seq_a[0][12..16].iter().sum::<f32>() * 0.25;
    let tail_decay = (start_rms - end_rms).clamp(-1.0, 1.0) * 0.5 + 0.5;

    let glob = [
        (bpm_a / 180.0).clamp(0.0, 1.5),
        (bpm_b / 180.0).clamp(0.0, 1.5),
        bpm_gap,
        feat_a.beat_conf.min(feat_b.beat_conf).clamp(0.0, 1.0),
        onset_align,
        chroma_same,
        chroma_fifth,
        bass_clash,
        mid_clash,
        high_diff,
        tail_decay,
        (overlap / 12.0).clamp(0.0, 1.0),
    ];

    (seq, glob)
}

pub fn forward_embed(w: &ModelWeights, seq: &[[f32; BINS]; 10], glob: &[f32; 12]) -> [f32; 64] {
    // Conv1d(10 -> 24, k=3, pad=1) + GELU(tanh)
    let mut c1 = [[0.0_f32; BINS]; 24];
    for (oc, out_row) in c1.iter_mut().enumerate() {
        let bias = w.conv1_b[oc];
        let kernels = &w.conv1_w[oc];
        for (t, slot) in out_row.iter_mut().enumerate() {
            let mut sum = bias;
            for (ic, k) in kernels.iter().enumerate() {
                if t > 0 {
                    sum += k[0] * seq[ic][t - 1];
                }
                sum += k[1] * seq[ic][t];
                if t + 1 < BINS {
                    sum += k[2] * seq[ic][t + 1];
                }
            }
            *slot = gelu_tanh(sum);
        }
    }

    // Conv1d(24 -> 32, k=3, pad=1) + GELU(tanh) + avg/max global pool
    let mut h0 = [0.0_f32; 76];
    for oc in 0..32 {
        let bias = w.conv2_b[oc];
        let kernels = &w.conv2_w[oc];
        let mut avg_acc = 0.0_f32;
        let mut max_val = f32::NEG_INFINITY;
        for t in 0..BINS {
            let mut sum = bias;
            for (ic, k) in kernels.iter().enumerate() {
                if t > 0 {
                    sum += k[0] * c1[ic][t - 1];
                }
                sum += k[1] * c1[ic][t];
                if t + 1 < BINS {
                    sum += k[2] * c1[ic][t + 1];
                }
            }
            let act = gelu_tanh(sum);
            avg_acc += act;
            if act > max_val {
                max_val = act;
            }
        }
        h0[oc] = avg_acc / (BINS as f32);
        h0[32 + oc] = max_val;
    }
    h0[64..76].copy_from_slice(glob);

    // Linear(76 -> 64) + LayerNorm(64, eps=1e-5) + GELU(tanh)
    let mut z1 = [0.0_f32; 64];
    let mut mean = 0.0_f32;
    for (i, slot) in z1.iter_mut().enumerate() {
        let row = &w.fc1_w[i];
        let mut sum = w.fc1_b[i];
        for (a, b) in row.iter().zip(h0.iter()) {
            sum += a * b;
        }
        *slot = sum;
        mean += sum;
    }
    mean /= 64.0;
    let mut var = 0.0_f32;
    for x in z1 {
        let d = x - mean;
        var += d * d;
    }
    let inv_std = 1.0 / (var / 64.0 + 1e-5).sqrt();
    let mut h1 = [0.0_f32; 64];
    for (i, slot) in h1.iter_mut().enumerate() {
        let norm = (z1[i] - mean) * inv_std * w.ln1_w[i] + w.ln1_b[i];
        *slot = gelu_tanh(norm);
    }

    // Residual Linear(64 -> 64) + GELU(tanh)
    let mut h2 = [0.0_f32; 64];
    for (i, slot) in h2.iter_mut().enumerate() {
        let row = &w.fc2_w[i];
        let mut sum = w.fc2_b[i];
        for (a, b) in row.iter().zip(h1.iter()) {
            sum += a * b;
        }
        *slot = h1[i] + gelu_tanh(sum);
    }
    h2
}

pub fn forward_probs(w: &ModelWeights, seq: &[[f32; BINS]; 10], glob: &[f32; 12]) -> [f32; 9] {
    let h2 = forward_embed(w, seq, glob);
    let mut probs = [0.0_f32; 9];
    for (o, slot) in probs.iter_mut().enumerate() {
        let row = &w.head_w[o];
        let mut logit = w.head_b[o];
        for (a, b) in row.iter().zip(h2.iter()) {
            logit += a * b;
        }
        *slot = sigmoid(logit);
    }
    probs
}

const KS_MAJOR: [f32; 12] = [
    6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
];
const KS_MINOR: [f32; 12] = [
    6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
];
const FIFTHS_INDEX: [i32; 12] = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];

fn detect_camelot_key(chroma: &[f32; 12]) -> (i32, bool) {
    let mut best_corr = f32::NEG_INFINITY;
    let mut best_root = 0usize;
    let mut best_minor = false;
    for root in 0..12 {
        let mut maj = 0.0_f32;
        let mut min = 0.0_f32;
        for i in 0..12 {
            let c = chroma[(root + i) % 12];
            maj += c * KS_MAJOR[i];
            min += c * KS_MINOR[i];
        }
        if maj > best_corr {
            best_corr = maj;
            best_root = root;
            best_minor = false;
        }
        if min > best_corr {
            best_corr = min;
            best_root = root;
            best_minor = true;
        }
    }
    let major_equiv = if best_minor {
        (best_root + 3) % 12
    } else {
        best_root
    };
    (FIFTHS_INDEX[major_equiv], best_minor)
}

fn camelot_compatibility(chroma_a: &[f32; 12], chroma_b: &[f32; 12]) -> f32 {
    let (pos_a, min_a) = detect_camelot_key(chroma_a);
    let (pos_b, min_b) = detect_camelot_key(chroma_b);
    let raw_dist = (pos_a - pos_b).abs();
    let dist = raw_dist.min(12 - raw_dist);
    if dist == 0 {
        1.0
    } else if dist == 1 && min_a == min_b {
        0.92
    } else if dist == 1 {
        0.72
    } else if dist == 2 && min_a == min_b {
        0.52
    } else {
        0.18
    }
}

fn snap_cue_to_onset(
    onset: &[f32],
    base_sec: f32,
    from_tail: bool,
    beat_sec: f32,
    max_sec: f32,
) -> f32 {
    if onset.len() < HZ {
        return base_sec;
    }
    let half_beat_f = ((beat_sec * 0.45 * HZ as f32).round() as usize).max(2);
    let base_f = (base_sec * HZ as f32).round().max(0.0) as usize;
    let center_f = if from_tail {
        onset.len().saturating_sub(1 + base_f)
    } else {
        base_f.min(onset.len() - 1)
    };
    let lo = center_f.saturating_sub(half_beat_f);
    let hi = (center_f + half_beat_f).min(onset.len() - 1);
    let mut best_f = center_f;
    let mut best_val = onset[center_f];
    for (f, &v) in onset.iter().enumerate().take(hi + 1).skip(lo) {
        if v > best_val {
            best_val = v;
            best_f = f;
        }
    }
    let snapped = if from_tail {
        (onset.len() - 1 - best_f) as f32 / HZ as f32
    } else {
        best_f as f32 / HZ as f32
    };
    ((snapped * 20.0).round() / 20.0).clamp(0.0, max_sec)
}

pub fn plan(tail: &TrackFeatures, head: &TrackFeatures, model: Option<&AutomixModel>) -> MixPlan {
    let active: &AutomixModel = model
        .filter(|m| m.is_valid())
        .unwrap_or_else(|| default_model());

    let bpm_a = tail.bpm.clamp(65.0, 185.0);
    let bpm_b = head.bpm.clamp(65.0, 185.0);
    let beat_sec = (60.0 / bpm_a).clamp(0.32, 0.95);
    let harmonic_compat = camelot_compatibility(&tail.chroma, &head.chroma);

    const CUE_OUT_OPTS: [f32; 3] = [0.0, 2.0, 4.0];
    const CUE_IN_OPTS: [f32; 3] = [0.0, 1.5, 3.0];
    let overlap_opts: [f32; 4] = [
        ((beat_sec * 8.0 * 10.0).round() / 10.0).clamp(4.5, 9.0),
        ((beat_sec * 12.0 * 10.0).round() / 10.0).clamp(5.5, 9.5),
        ((beat_sec * 16.0 * 10.0).round() / 10.0).clamp(6.5, 10.0),
        7.0,
    ];

    let mut best_score = f32::NEG_INFINITY;
    let mut best_style = MixStyle::Clean;
    let mut best_cue_out = 0.0_f32;
    let mut best_cue_in = 0.0_f32;
    let mut best_overlap = 6.0_f32;
    let mut best_probs = [0.5_f32; 9];
    let mut best_seq = [[0.0_f32; BINS]; 10];
    let mut best_glob = [0.0_f32; 12];

    for &cue_out in &CUE_OUT_OPTS {
        for &cue_in in &CUE_IN_OPTS {
            for &overlap in &overlap_opts {
                let (seq, glob) = build_candidate_inputs(tail, head, cue_out, cue_in, overlap);
                let probs = forward_probs(&active.weights, &seq, &glob);
                let bpm_gap = glob[2];
                let onset_align = glob[4];
                let bass_clash = glob[7];
                let mid_clash = glob[8];

                let mut adjusted = [0.0_f32; 7];
                adjusted.copy_from_slice(&probs[..7]);
                if harmonic_compat >= 0.85 {
                    adjusted[0] += 0.07;
                    if bass_clash > 0.22 {
                        adjusted[1] += 0.10;
                    }
                } else if harmonic_compat <= 0.25 {
                    adjusted[0] -= 0.12;
                    adjusted[4] += 0.09;
                    adjusted[5] += 0.08;
                    adjusted[2] += 0.06;
                }
                if mid_clash > 0.36 {
                    adjusted[0] -= 0.10;
                    adjusted[1] -= 0.05;
                    adjusted[4] += 0.08;
                    adjusted[3] += 0.07;
                }
                if onset_align > 0.55 && bpm_gap <= 0.085 {
                    adjusted[1] += 0.07;
                }

                let mut top_idx = 0usize;
                let mut top_prob = adjusted[0];
                for (i, &p) in adjusted.iter().enumerate().skip(1) {
                    if p > top_prob {
                        top_prob = p;
                        top_idx = i;
                    }
                }
                let vocal_penalty = if mid_clash > 0.38 && overlap > 7.5 {
                    0.06
                } else {
                    0.0
                };
                let combined = 0.62 * top_prob.clamp(0.0, 1.0)
                    + 0.32 * probs[7]
                    + 0.06 * harmonic_compat
                    - vocal_penalty;
                if combined > best_score {
                    best_score = combined;
                    best_style = STYLES[top_idx];
                    best_cue_out = cue_out;
                    best_cue_in = cue_in;
                    best_overlap = overlap;
                    for i in 0..7 {
                        best_probs[i] = adjusted[i].clamp(0.0, 1.0);
                    }
                    best_probs[7] = probs[7];
                    best_probs[8] = probs[8];
                    best_seq = seq;
                    best_glob = glob;
                }
            }
        }
    }

    let locked_cue_out = if tail.beat_conf >= 0.22 {
        snap_cue_to_onset(&tail.onset, best_cue_out, true, beat_sec, 7.0)
    } else {
        best_cue_out
    };
    let locked_cue_in = if head.beat_conf >= 0.22 {
        snap_cue_to_onset(&head.onset, best_cue_in, false, beat_sec, 5.0)
    } else {
        best_cue_in
    };

    let bpm_gap = best_glob[2];
    let beat_ms = (60_000.0 / bpm_a).clamp(320.0, 950.0);
    let bpm_match = best_probs[8] >= 0.5 && bpm_gap <= 0.095;

    let mut style_scores = [0.0_f32; 7];
    style_scores.copy_from_slice(&best_probs[..7]);

    MixPlan {
        seconds: (best_overlap * 10.0).round() / 10.0,
        cue_out: locked_cue_out,
        cue_in: locked_cue_in,
        style: best_style,
        bpm_a,
        bpm_b,
        beat_ms,
        bpm_match,
        confidence: best_score.clamp(0.0, 1.0),
        style_scores,
        seq: best_seq.iter().map(|r| r.to_vec()).collect(),
        glob: best_glob.to_vec(),
    }
}

fn parse_vote_inputs(v: &Vote) -> Option<([[f32; BINS]; 10], [f32; 12])> {
    if v.seq.len() != 10 || v.glob.len() != 12 {
        return None;
    }
    let mut seq = [[0.0_f32; BINS]; 10];
    for (i, row) in v.seq.iter().enumerate() {
        if row.len() != BINS || !row.iter().all(|x| x.is_finite()) {
            return None;
        }
        seq[i].copy_from_slice(row);
    }
    let mut glob = [0.0_f32; 12];
    if !v.glob.iter().all(|x| x.is_finite()) {
        return None;
    }
    glob.copy_from_slice(&v.glob);
    Some((seq, glob))
}

fn head_bce(head_w: &[Vec<f32>], head_b: &[f32], samples: &[([f32; 64], usize, f32, f32)]) -> f32 {
    if samples.is_empty() {
        return 1.0;
    }
    let mut loss = 0.0_f32;
    for &(emb, style_idx, y_rating, y_bpm) in samples {
        for &(out_idx, target) in &[(style_idx, y_rating), (7, y_rating), (8, y_bpm)] {
            let mut logit = head_b[out_idx];
            for j in 0..64 {
                logit += head_w[out_idx][j] * emb[j];
            }
            let p = sigmoid(logit).clamp(1e-6, 1.0 - 1e-6);
            loss -= target * p.ln() + (1.0 - target) * (1.0 - p).ln();
        }
    }
    loss / (samples.len() as f32 * 3.0)
}

/// On-device head fine-tuning anchored to the Colab-trained Conv1D+ResMLP backbone.
/// Uses track-pair group holdout so local votes never overwrite the model unless validation improves.
pub fn train_head(rows: &[Vote], current: Option<&AutomixModel>) -> Option<AutomixModel> {
    let base: &AutomixModel = current
        .filter(|m| m.is_valid())
        .unwrap_or_else(|| default_model());

    let mut train = Vec::new();
    let mut val = Vec::new();
    let mut groups = std::collections::HashSet::new();

    for row in rows {
        let Some((seq, glob)) = parse_vote_inputs(row) else {
            continue;
        };
        groups.insert(row.group);
        let emb = forward_embed(&base.weights, &seq, &glob);
        let y_rating = if row.rating > 0 { 0.95_f32 } else { 0.05_f32 };
        let y_bpm = if row.bpm_match { 0.90_f32 } else { 0.15_f32 };
        let item = (emb, row.style.index(), y_rating, y_bpm);
        if row.group % 5 == 0 {
            val.push(item);
        } else {
            train.push(item);
        }
    }

    if groups.len() < 4 || train.len() < 8 || val.len() < 2 {
        return None;
    }

    let before = head_bce(&base.weights.head_w, &base.weights.head_b, &val);
    let mut cand_w = base.weights.head_w.clone();
    let mut cand_b = base.weights.head_b.clone();
    let lr = 0.045_f32;
    let anchor = 0.015_f32;

    for _ in 0..140 {
        let mut grad_w = [[0.0_f32; 64]; 9];
        let mut grad_b = [0.0_f32; 9];
        let inv_n = 1.0 / (train.len() as f32);

        for &(emb, style_idx, y_rating, y_bpm) in &train {
            for &(out_idx, target) in &[(style_idx, y_rating), (7, y_rating), (8, y_bpm)] {
                let mut logit = cand_b[out_idx];
                for j in 0..64 {
                    logit += cand_w[out_idx][j] * emb[j];
                }
                let diff = (sigmoid(logit) - target) * inv_n;
                grad_b[out_idx] += diff;
                for j in 0..64 {
                    grad_w[out_idx][j] += diff * emb[j];
                }
            }
        }

        for o in 0..9 {
            cand_b[o] -= lr * (grad_b[o] + anchor * (cand_b[o] - base.weights.head_b[o]));
            for j in 0..64 {
                cand_w[o][j] -=
                    lr * (grad_w[o][j] + anchor * (cand_w[o][j] - base.weights.head_w[o][j]));
            }
        }
    }

    let after = head_bce(&cand_w, &cand_b, &val);
    if after + 0.004 < before {
        let mut updated = base.clone();
        updated.weights.head_w = cand_w;
        updated.weights.head_b = cand_b;
        Some(updated)
    } else {
        None
    }
}

#[tauri::command]
pub fn mix_plan(
    tail: TrackFeatures,
    head: TrackFeatures,
    model: Option<AutomixModel>,
) -> MixPlan {
    plan(&tail, &head, model.as_ref())
}

#[tauri::command]
pub fn mix_train(rows: Vec<Vote>, current: Option<AutomixModel>) -> Option<AutomixModel> {
    train_head(&rows, current.as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic_track(bpm: f32, low: f32, high: f32, decay: bool) -> TrackFeatures {
        let n = 400;
        let mut rms = vec![0.5_f32; n];
        let mut lo = vec![low; n];
        let mid = vec![0.35_f32; n];
        let hi = vec![high; n];
        let mut onset = vec![0.05_f32; n];
        let period = ((60.0 / bpm) * HZ as f32).round().max(6.0) as usize;
        for i in 0..n {
            if decay {
                let f = 1.0 - (i as f32 / n as f32) * 0.85;
                rms[i] *= f;
                lo[i] *= f;
            }
            if i % period == 0 {
                onset[i] = 0.95;
            }
        }
        let mut chroma = [0.1_f32; 12];
        chroma[0] = 0.8;
        chroma[7] = 0.5;
        let norm: f32 = chroma.iter().map(|x| x * x).sum::<f32>().sqrt();
        for c in &mut chroma {
            *c /= norm;
        }
        TrackFeatures {
            rms,
            low: lo,
            mid,
            high: hi,
            onset,
            chroma,
            bpm,
            beat_conf: 0.62,
        }
    }

    #[test]
    fn parity_matches_colab_pytorch_vector() {
        let model = default_model();
        let meta = model
            .meta
            .as_ref()
            .expect("Bundled model must include parity metadata");
        assert_eq!(meta.parity_sigmoid.len(), 9);

        let mut seq = [[0.0_f32; BINS]; 10];
        for idx in 0..160 {
            let val = 0.05_f32 + (0.90_f32 * idx as f32) / 159.0;
            seq[idx / BINS][idx % BINS] = val;
        }
        let mut glob = [0.0_f32; 12];
        for (idx, slot) in glob.iter_mut().enumerate() {
            *slot = 0.1_f32 + (0.8_f32 * idx as f32) / 11.0;
        }

        let got = forward_probs(&model.weights, &seq, &glob);
        for (i, (&g, &exp)) in got.iter().zip(meta.parity_sigmoid.iter()).enumerate() {
            let diff = (g as f64 - exp).abs();
            assert!(
                diff < 1e-4,
                "parity mismatch at output {i}: rust={g:.6}, pytorch={exp:.6}, diff={diff:.6}"
            );
        }
    }

    #[test]
    fn plan_selects_valid_candidate_and_bounded_values() {
        let a = synthetic_track(124.0, 0.65, 0.25, false);
        let b = synthetic_track(126.0, 0.62, 0.30, false);
        let out = plan(&a, &b, None);
        assert!(out.seconds >= 2.5 && out.seconds <= 10.0);
        assert!(out.beat_ms >= 320.0 && out.beat_ms <= 950.0);
        assert!(out.confidence > 0.0 && out.confidence <= 1.0);
        assert_eq!(out.seq.len(), 10);
        assert_eq!(out.glob.len(), 12);
    }

    #[test]
    fn train_head_preserves_backbone_and_requires_holdout_gain() {
        let a = synthetic_track(122.0, 0.7, 0.2, false);
        let b = synthetic_track(122.0, 0.7, 0.2, false);
        let sample = plan(&a, &b, None);
        let votes: Vec<Vote> = (0..25)
            .map(|g| Vote {
                style: MixStyle::VinylBrake,
                seq: sample.seq.clone(),
                glob: sample.glob.clone(),
                rating: 1,
                bpm_match: false,
                group: g as u64,
            })
            .collect();
        let updated = train_head(&votes, None).expect("consistent votes should promote head");
        assert_eq!(updated.weights.conv1_w, default_model().weights.conv1_w);
        assert_ne!(updated.weights.head_w, default_model().weights.head_w);
    }
}
